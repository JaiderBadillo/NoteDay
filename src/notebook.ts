export interface Db {
  execute(sql: string, args?: unknown[]): Promise<unknown>;
  select<T>(sql: string, args?: unknown[]): Promise<T>;
}

export interface Folder {
  id: string;
  name: string;
  parent_id: string | null;
  deleted_at: string | null;
}

export interface Note {
  id: string;
  title: string;
  body: string;
  folder_id: string | null;
  trashed_at: string | null;
}

export type Table = "folders" | "notes";

/** `rev` is the server revision this row is based on; 0 means never uploaded. */
export type Row = Record<string, unknown> & { id: string; rev: number; created_at: string };
type Local = Row & { dirty: number; base: string | null };

export interface Remote {
  /** Id and revision of every row, to download only what changed. */
  index(table: Table): Promise<{ id: string; rev: number }[]>;
  rows(table: Table, ids: string[]): Promise<Row[]>;
  /** Writes only if the server is still at `row.rev`; false means someone else changed it. */
  push(table: Table, row: Row): Promise<boolean>;
  upload(path: string, dataUrl: string): Promise<void>;
  download(path: string): Promise<string>;
}

export const FIELDS = {
  folders: ["name", "parent_id", "deleted_at"],
  notes: ["title", "body", "folder_id", "trashed_at"],
} as const;

const CONTENT = ["title", "body"];

type Fields = Record<string, unknown>;

const pick = (table: Table, row: Fields): Fields => Object.fromEntries(FIELDS[table].map((f) => [f, row[f] ?? null]));

/** Three-way merge. `conflict` means both sides changed the text and the local one needs its own copy. */
export function merge(table: Table, local: Fields, incoming: Fields, base: Fields | null) {
  const merged: Fields = {};
  const changed = (side: Fields, f: string) => !base || side[f] !== base[f];
  let conflict = false;
  for (const f of FIELDS[table]) {
    if (local[f] === incoming[f] || !changed(local, f)) merged[f] = incoming[f];
    else if (CONTENT.includes(f) && changed(incoming, f)) conflict = true;
    // A name or a place changed on both sides: the last one to sync wins.
    else merged[f] = local[f];
  }
  if (conflict) for (const f of CONTENT) merged[f] = incoming[f];
  if (table === "notes") {
    // One device deleted a note while another was writing in it: keep it out of the trash.
    const edited = (side: Fields) => CONTENT.some((f) => changed(side, f));
    const trashed = (side: Fields) => side.trashed_at && !base?.trashed_at;
    if ((trashed(local) && !trashed(incoming) && edited(incoming)) || (trashed(incoming) && !trashed(local) && edited(local) && !conflict))
      merged.trashed_at = null;
  }
  return { merged, conflict };
}

/** One user's folders and notes in SQLite. */
export class Notebook {
  /** The note on screen. `generation` grows when a server version replaces its text. */
  openId: string | undefined;
  generation = 0;
  #queue: Promise<unknown> = Promise.resolve();
  private db: Db;
  readonly uid: string;
  private onReplaced: (note: Note) => void;

  constructor(db: Db, uid: string, onReplaced: (note: Note) => void) {
    this.db = db;
    this.uid = uid;
    this.onReplaced = onReplaced;
  }

  /** Runs local writes one at a time: the SQL plugin has no transactions across calls. */
  #lock<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task);
    this.#queue = run.catch(() => {});
    return run;
  }

  #rows<T = Local>(table: Table, where = "1", args: unknown[] = []): Promise<T[]> {
    return this.db.select<T[]>(`SELECT * FROM ${table} WHERE user_id = $1 AND ${where}`, [this.uid, ...args]);
  }

  folders(): Promise<Folder[]> {
    return this.#rows<Folder>("folders", "deleted_at IS NULL");
  }

  /** Every note, the trash included. */
  notes(): Promise<Note[]> {
    return this.#rows<Note>("notes");
  }

  async #insert(table: Table, fields: Fields, extra: Fields = {}): Promise<string> {
    const row: Fields = {
      user_id: this.uid, id: crypto.randomUUID(), ...pick(table, fields), rev: 0, created_at: new Date().toISOString(), dirty: 1, ...extra,
    };
    const names = Object.keys(row);
    await this.db.execute(
      `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")})`,
      Object.values(row),
    );
    return row.id as string;
  }

  async #update(table: Table, id: string, fields: Fields): Promise<void> {
    const names = Object.keys(fields);
    await this.db.execute(
      `UPDATE ${table} SET ${names.map((n, i) => `${n} = $${i + 3}`).join(", ")} WHERE user_id = $1 AND id = $2`,
      [this.uid, id, ...Object.values(fields)],
    );
  }

  addFolder(name: string, parentId: string | null): Promise<string> {
    return this.#lock(() => this.#insert("folders", { name, parent_id: parentId }));
  }

  editFolder(id: string, fields: Partial<Pick<Folder, "name" | "parent_id">>): Promise<void> {
    return this.#lock(() => this.#update("folders", id, { ...fields, dirty: 1 }));
  }

  /** Deletes the folders and moves their notes to the trash. */
  deleteFolders(ids: string[]): Promise<void> {
    return this.#lock(async () => {
      const now = new Date().toISOString();
      const list = ids.map((_, i) => `$${i + 3}`).join(", ");
      // Notes first: stopping halfway must not leave them out of both the tree and the trash.
      await this.db.execute(
        `UPDATE notes SET trashed_at = $2, dirty = 1 WHERE user_id = $1 AND trashed_at IS NULL AND folder_id IN (${list})`,
        [this.uid, now, ...ids],
      );
      await this.db.execute(
        `UPDATE folders SET deleted_at = $2, dirty = 1 WHERE user_id = $1 AND id IN (${list})`,
        [this.uid, now, ...ids],
      );
    });
  }

  addNote(folderId: string | null): Promise<string> {
    return this.#lock(() => this.#insert("notes", { title: "", body: "", folder_id: folderId }, { conflict_of: null }));
  }

  moveNote(id: string, folderId: string | null): Promise<void> {
    return this.#lock(() => this.#update("notes", id, { folder_id: folderId, dirty: 1 }));
  }

  trashNote(id: string): Promise<void> {
    return this.#lock(() => this.#update("notes", id, { trashed_at: new Date().toISOString(), dirty: 1 }));
  }

  restoreNote(id: string): Promise<void> {
    return this.#lock(() => this.#update("notes", id, { trashed_at: null, dirty: 1 }));
  }

  saveNote(id: string, title: string, body: string, generation: number): Promise<void> {
    return this.#lock(async () => {
      // Typed over text that a server version has since replaced: keep both.
      if (id === this.openId && generation !== this.generation) {
        const [note] = await this.#rows<Local>("notes", "id = $2", [id]);
        return this.#keepCopy({ ...note, title, body });
      }
      await this.#update("notes", id, { title, body, dirty: 1 });
    });
  }

  async #keepCopy(note: Local): Promise<void> {
    const day = new Date().toLocaleDateString("es", { day: "numeric", month: "short" });
    await this.#insert(
      "notes",
      { ...note, title: `${note.title || "Sin título"} (otra versión, ${day})`, trashed_at: null },
      { conflict_of: note.id },
    );
  }

  /** Stores a compressed image and returns how a note refers to it. */
  async addImage(dataUrl: string): Promise<string> {
    const name = `${crypto.randomUUID()}.jpg`;
    await this.#cacheImage(`${this.uid}/${name}`, dataUrl, 0);
    return `images/${name}`;
  }

  async image(src: string, remote?: Remote): Promise<string | undefined> {
    const path = `${this.uid}/${src.slice("images/".length)}`;
    const [row] = await this.db.select<{ data_url: string }[]>("SELECT data_url FROM images WHERE path = $1", [path]);
    if (row || !remote) return row?.data_url;
    const dataUrl = await remote.download(path);
    await this.#cacheImage(path, dataUrl, 1);
    return dataUrl;
  }

  #cacheImage(path: string, dataUrl: string, uploaded: number) {
    return this.db.execute(
      "INSERT INTO images (path, user_id, data_url, uploaded) VALUES ($1, $2, $3, $4) ON CONFLICT (path) DO NOTHING",
      [path, this.uid, dataUrl, uploaded],
    );
  }

  /** Callers must not run two syncs at once. */
  async sync(remote: Remote): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
      for (const table of ["folders", "notes"] as const) await this.#pull(remote, table);

      // Images first, so another device never sees a note whose image is missing.
      const pending = await this.db.select<{ path: string; data_url: string }[]>(
        "SELECT path, data_url FROM images WHERE user_id = $1 AND uploaded = 0",
        [this.uid],
      );
      for (const { path, data_url } of pending) {
        await remote.upload(path, data_url);
        await this.db.execute("UPDATE images SET uploaded = 1 WHERE path = $1", [path]);
      }

      let conflict = false;
      for (const table of ["folders", "notes"] as const) {
        for (const row of await this.#rows(table, "dirty = 1")) {
          if (await remote.push(table, row)) await this.#lock(() => this.#pushed(table, row));
          else conflict = true;
        }
      }
      if (!conflict) return;
    }
    throw new Error("Las notas cambiaron varias veces durante la sincronización");
  }

  async #pull(remote: Remote, table: Table): Promise<void> {
    const local = await this.db.select<{ id: string; rev: number }[]>(`SELECT id, rev FROM ${table} WHERE user_id = $1`, [this.uid]);
    const known = new Map(local.map((row) => [row.id, row.rev]));
    const news = (await remote.index(table)).filter(({ id, rev }) => rev > (known.get(id) ?? 0)).map(({ id }) => id);
    for (let i = 0; i < news.length; i += 50) {
      const rows = await remote.rows(table, news.slice(i, i + 50));
      await this.#lock(async () => {
        for (const row of rows) await this.#apply(table, row);
      });
    }
  }

  async #pushed(table: Table, sent: Local): Promise<void> {
    const [now] = await this.#rows(table, "id = $2", [sent.id]);
    // Stays dirty if the user kept editing during the upload.
    const dirty = FIELDS[table].some((f) => now[f] !== sent[f]) ? 1 : 0;
    await this.#update(table, sent.id, { rev: sent.rev + 1, base: JSON.stringify(pick(table, sent)), dirty });
  }

  async #apply(table: Table, row: Row): Promise<void> {
    const incoming = pick(table, row);
    // Written by the first version of the app, which kept one image outside the text.
    if (row.image_path) incoming.body += `\n\n![](images/${String(row.image_path).split("/").pop()})`;
    const base = JSON.stringify(incoming);
    const [local] = await this.#rows(table, "id = $2", [row.id]);
    if (!local) {
      const extra = { id: row.id, rev: row.rev, created_at: row.created_at, dirty: 0, base };
      await this.#insert(table, incoming, table === "notes" ? { ...extra, conflict_of: row.conflict_of ?? null } : extra);
      return;
    }
    if (row.rev <= local.rev) return;
    const { merged, conflict } = merge(table, local, incoming, local.dirty ? local.base && JSON.parse(local.base) : pick(table, local));
    if (conflict) await this.#keepCopy(local);
    const dirty = FIELDS[table].some((f) => merged[f] !== incoming[f]) ? 1 : 0;
    await this.#update(table, row.id, { ...merged, rev: row.rev, base, dirty });
    if (row.id === this.openId && CONTENT.some((f) => merged[f] !== local[f])) {
      this.generation++;
      this.onReplaced({ ...(merged as unknown as Note), id: row.id });
    }
  }
}
