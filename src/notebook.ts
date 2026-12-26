export interface Db {
  execute(sql: string, args?: unknown[]): Promise<unknown>;
  select<T>(sql: string, args?: unknown[]): Promise<T>;
}

/** `rev` is the last server revision this copy is based on; 0 means never uploaded. */
export interface Note {
  id: string;
  body: string;
  image_path: string | null;
  conflict_of: string | null;
  rev: number;
  created_at: string;
}

export interface Remote {
  fetch(): Promise<Note[]>;
  /** Writes only if the server is still at `note.rev`; false means someone else changed it. */
  push(note: Note): Promise<boolean>;
  upload(path: string, dataUrl: string): Promise<void>;
  download(path: string): Promise<string>;
}

const COLUMNS = "id, body, image_path, conflict_of, rev, created_at";

/** One user's notes in SQLite. The main note's id is the user id, so every device agrees on it. */
export class Notebook {
  /** Grows when a server version replaces the text on screen; edits carry the value they saw. */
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

  async main(): Promise<Note | undefined> {
    return (await this.#rows("id = $2", [this.uid]))[0];
  }

  copies(): Promise<Note[]> {
    return this.#rows("conflict_of IS NOT NULL ORDER BY created_at DESC");
  }

  #rows(where: string, args: unknown[] = []) {
    return this.db.select<(Note & { dirty: number })[]>(
      `SELECT ${COLUMNS}, dirty FROM notes WHERE user_id = $1 AND ${where}`,
      [this.uid, ...args],
    );
  }

  save(body: string, imagePath: string | null, generation: number): Promise<void> {
    return this.#lock(async () => {
      // The edit was typed over text that a server version has since replaced: keep both.
      if (generation !== this.generation) return this.#keepCopy(body, imagePath);
      await this.db.execute(
        `INSERT INTO notes (user_id, id, body, image_path, conflict_of, rev, created_at, dirty)
         VALUES ($1, $1, $2, $3, NULL, 0, $4, 1)
         ON CONFLICT (user_id, id) DO UPDATE SET body = excluded.body, image_path = excluded.image_path, dirty = 1`,
        [this.uid, body, imagePath, new Date().toISOString()],
      );
    });
  }

  async addImage(dataUrl: string): Promise<string> {
    const path = `${this.uid}/${crypto.randomUUID()}.jpg`;
    await this.#cacheImage(path, dataUrl, 0);
    return path;
  }

  async image(path: string, remote?: Remote): Promise<string | undefined> {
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

  async #keepCopy(body: string, imagePath: string | null): Promise<void> {
    await this.db.execute(
      `INSERT INTO notes (user_id, id, body, image_path, conflict_of, rev, created_at, dirty)
       VALUES ($1, $2, $3, $4, $1, 0, $5, 1)`,
      [this.uid, crypto.randomUUID(), body, imagePath, new Date().toISOString()],
    );
  }

  /** Callers must not run two syncs at once. */
  async sync(remote: Remote): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const incoming = await remote.fetch();
      await this.#lock(async () => {
        for (const note of incoming) await this.#apply(note);
      });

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
      for (const note of await this.#rows("dirty = 1")) {
        if (!(await remote.push(note))) {
          conflict = true;
          continue;
        }
        // Stays dirty if the user kept typing during the upload.
        await this.#lock(() =>
          this.db.execute(
            `UPDATE notes SET rev = $1, dirty = NOT (body = $2 AND image_path IS $3) WHERE user_id = $4 AND id = $5`,
            [note.rev + 1, note.body, note.image_path, this.uid, note.id],
          ),
        );
      }
      if (!conflict) return;
    }
    throw new Error("La nota cambió varias veces durante la sincronización");
  }

  async #apply(incoming: Note): Promise<void> {
    const [local] = await this.#rows("id = $2", [incoming.id]);
    if (local && incoming.rev <= local.rev) return;
    const same = local && local.body === incoming.body && local.image_path === incoming.image_path;
    if (local?.dirty && !same) await this.#keepCopy(local.body, local.image_path);
    await this.db.execute(
      `INSERT INTO notes (user_id, id, body, image_path, conflict_of, rev, created_at, dirty)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 0)
       ON CONFLICT (user_id, id) DO UPDATE SET body = excluded.body, image_path = excluded.image_path, rev = excluded.rev, dirty = 0`,
      [this.uid, incoming.id, incoming.body, incoming.image_path, incoming.conflict_of, incoming.rev, incoming.created_at],
    );
    if (incoming.id === this.uid && !same) {
      this.generation++;
      this.onReplaced(incoming);
    }
  }
}
