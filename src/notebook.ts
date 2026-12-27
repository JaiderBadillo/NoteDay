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

export interface Category {
  id: string;
  name: string;
  /** Position in the palette, 0 to 6. */
  color: number;
}

/** Days are "YYYY-MM-DD" and times "HH:MM" on the user's own clock. */
export interface Task {
  id: string;
  title: string;
  due_date: string | null;
  start_time: string | null;
  end_time: string | null;
  category_id: string | null;
  note_id: string | null;
  done_at: string | null;
}

export interface Routine {
  id: string;
  title: string;
  category_id: string | null;
  start_time: string | null;
  end_time: string | null;
  repeat: "daily" | "weekly" | "monthly";
  /** One bit per day, Monday first. */
  weekdays: number;
  starts_on: string;
  ends_on: string | null;
}

/** What happened to a routine on one of its days. */
export interface RoutineDay {
  routine_id: string;
  day: string;
  done_at: string | null;
  skipped: number;
  moved_to: string | null;
  start_time: string | null;
  end_time: string | null;
}

/** Amounts are whole pesos. */
export interface Account {
  id: string;
  name: string;
  /** What it had before its first movement. */
  opening: number;
  archived_at: string | null;
  deleted_at: string | null;
}

export interface MoneyCategory {
  id: string;
  name: string;
  kind: "gasto" | "ingreso";
  color: number;
  /** The most to spend each month, or null. */
  monthly_limit: number | null;
  deleted_at: string | null;
}

export interface Movement {
  id: string;
  kind: "gasto" | "ingreso" | "traslado" | "ajuste";
  day: string;
  detail: string;
  /** Positive, except in an "ajuste", which can take away. */
  amount: number;
  account_id: string;
  /** Only in a "traslado": where the money goes. */
  to_account_id: string | null;
  category_id: string | null;
  created_at: string;
}

/** An expense or income that repeats. It only counts once each date is recorded as a movement. */
export interface Payment {
  id: string;
  title: string;
  kind: "gasto" | "ingreso";
  /** What to suggest. When it varies, the last one recorded. */
  amount: number;
  /** 0 or 1, as `notice`. */
  varies: number;
  account_id: string;
  category_id: string | null;
  repeat: "semanal" | "quincenal" | "mensual" | "anual";
  /** Its first date; the others are counted from it. */
  starts_on: string;
  notice: number;
}

export interface Payments {
  list: Payment[];
  /** By payment and date ("id day"): its movement, or null if it was skipped. */
  done: Record<string, Movement | null>;
}

/** When and where to announce tasks that are due. The switches are 0 or 1. */
export interface Settings {
  notices: number;
  today: number;
  today_at: string;
  tomorrow: number;
  tomorrow_at: string;
  windows: number;
  android: number;
}

export const DEFAULT_SETTINGS: Settings = { notices: 1, today: 1, today_at: "08:00", tomorrow: 1, tomorrow_at: "19:00", windows: 1, android: 1 };

/** The tables whose rows the app adds, edits and marks as deleted in the same way. */
interface Listed {
  categories: Category;
  tasks: Task;
  routines: Routine;
  accounts: Account;
  money_categories: MoneyCategory;
  movements: Movement;
  payments: Payment;
}

export type Table = keyof typeof FIELDS;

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
  categories: ["name", "color", "deleted_at"],
  tasks: ["title", "due_date", "start_time", "end_time", "category_id", "note_id", "done_at", "deleted_at"],
  routines: ["title", "category_id", "start_time", "end_time", "repeat", "weekdays", "starts_on", "ends_on", "deleted_at"],
  routine_days: ["routine_id", "day", "done_at", "skipped", "moved_to", "start_time", "end_time"],
  settings: ["notices", "today", "today_at", "tomorrow", "tomorrow_at", "windows", "android"],
  accounts: ["name", "opening", "archived_at", "deleted_at"],
  money_categories: ["name", "kind", "color", "monthly_limit", "deleted_at"],
  movements: ["kind", "day", "detail", "amount", "account_id", "to_account_id", "category_id", "deleted_at"],
  payments: ["title", "kind", "amount", "varies", "account_id", "category_id", "repeat", "starts_on", "notice", "deleted_at"],
  payment_days: ["payment_id", "day", "skipped"],
} as const;

/** Synced one group after the other; a problem in one never stops the rest. */
export const GROUPS: Table[][] = [
  ["folders", "notes"],
  ["categories", "tasks", "routines", "routine_days", "settings"],
  ["accounts", "money_categories", "movements"],
  ["payments", "payment_days"],
];
const FIRST_CATEGORIES = ["Comida", "Servicios", "Mercado", "Gym", "Transporte"];
const NOTE_TEXT = ["title", "body"];

/** The same id on every device, so that two of them never create the same row twice. */
async function sharedId(owner: string, name: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${owner} ${name}`)));
  hash[6] = (hash[6] & 0x0f) | 0x80;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = [...hash.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

type Fields = Record<string, unknown>;

const pick = (table: Table, row: Fields): Fields => Object.fromEntries(FIELDS[table].map((f) => [f, row[f] ?? null]));

/** Three-way merge. `conflict` means both sides changed the text and the local one needs its own copy. */
export function merge(table: Table, local: Fields, incoming: Fields, base: Fields | null) {
  const content: string[] = table === "notes" ? NOTE_TEXT : [];
  const merged: Fields = {};
  const changed = (side: Fields, f: string) => !base || side[f] !== base[f];
  let conflict = false;
  for (const f of FIELDS[table]) {
    if (local[f] === incoming[f] || !changed(local, f)) merged[f] = incoming[f];
    else if (content.includes(f) && changed(incoming, f)) conflict = true;
    // A name or a place changed on both sides: the last one to sync wins.
    else merged[f] = local[f];
  }
  if (conflict) for (const f of content) merged[f] = incoming[f];
  // These only make sense together: half of each side could send money to the account it leaves, or invent a date.
  const together = (shape: string[]) => {
    const side = shape.some((f) => changed(local, f)) ? local : incoming;
    for (const f of shape) merged[f] = side[f];
  };
  if (table === "movements" && (local.kind !== incoming.kind || local.kind === "traslado")) together(["kind", "account_id", "to_account_id", "category_id"]);
  if (table === "payments") {
    together(["repeat", "starts_on"]);
    if (local.kind !== incoming.kind) together(["kind", "category_id"]);
  }
  if (table === "notes") {
    // One device deleted a note while another was writing in it: keep it out of the trash.
    const edited = (side: Fields) => content.some((f) => changed(side, f));
    const trashed = (side: Fields) => side.trashed_at && !base?.trashed_at;
    if ((trashed(local) && !trashed(incoming) && edited(incoming)) || (trashed(incoming) && !trashed(local) && edited(local) && !conflict))
      merged.trashed_at = null;
  }
  return { merged, conflict };
}

/** One user's data in SQLite. */
export class Notebook {
  /** The note on screen. `generation` grows when a server version replaces its text. */
  openId: string | undefined;
  /** The groups of tables that the last sync could not finish. */
  failed: Table[][] = [];
  generation = 0;
  /** Ids of the dates of payments, which take a while to work out. */
  #dateIds = new Map<string, string>();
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

  /** Everything in the table that has not been deleted. */
  list<T extends keyof Listed>(table: T): Promise<Listed[T][]> {
    return this.#rows<Listed[T]>(table, "deleted_at IS NULL");
  }

  routineDays(): Promise<RoutineDay[]> {
    return this.#rows<RoutineDay>("routine_days");
  }

  async settings(): Promise<Settings> {
    return (await this.#rows<Settings>("settings"))[0] ?? DEFAULT_SETTINGS;
  }

  /** Deleted accounts and categories come too: old movements still need their names. */
  async money(): Promise<{ accounts: Account[]; categories: MoneyCategory[]; movements: Movement[] }> {
    return {
      accounts: await this.#rows<Account>("accounts"),
      categories: await this.#rows<MoneyCategory>("money_categories"),
      movements: await this.list("movements"),
    };
  }

  async addFirstCategories(): Promise<void> {
    if ((await this.#rows("money_categories")).length) return;
    for (const [color, name] of FIRST_CATEGORIES.entries())
      await this.#put("money_categories", await sharedId(this.uid, name), { name, kind: "gasto", color }, {});
  }

  add<T extends keyof Listed>(table: T, fields: Partial<Listed[T]>): Promise<string> {
    return this.#lock(() => this.#insert(table, fields));
  }

  /** Adds a row made outside the page. Asking twice, even after deleting it, adds it once. */
  addOnce<T extends keyof Listed>(table: T, id: string, created_at: string, fields: Partial<Listed[T]>): Promise<void> {
    return this.#lock(async () => {
      if (!(await this.#rows(table, "id = $2", [id])).length) await this.#insert(table, fields, { id, created_at });
    });
  }

  edit<T extends keyof Listed>(table: T, id: string, fields: Partial<Listed[T]>): Promise<void> {
    return this.#lock(() => this.#update(table, id, { ...fields, dirty: 1 }));
  }

  remove(table: keyof Listed, id: string): Promise<void> {
    return this.#lock(async () => {
      await this.#update(table, id, { deleted_at: new Date().toISOString(), dirty: 1 });
      if (table === "movements") await this.#unskip(id);
    });
  }

  async #dateId(paymentId: string, day: string): Promise<string> {
    const key = `${paymentId} ${day}`;
    if (!this.#dateIds.has(key)) this.#dateIds.set(key, await sharedId(paymentId, day));
    return this.#dateIds.get(key)!;
  }

  /** `daysOf` tells which dates of each payment to look up. A movement counts more than a skip made on another device. */
  async payments(daysOf: (p: Payment) => string[]): Promise<Payments> {
    const list = await this.list("payments"), done: Payments["done"] = {};
    const wanted: [string, string][] = [];
    for (const p of list) for (const day of daysOf(p)) wanted.push([`${p.id} ${day}`, await this.#dateId(p.id, day)]);
    const skipped = new Set((await this.#rows("payment_days", "skipped = 1")).map((d) => d.id));
    const recorded = new Map<string, Movement>();
    for (let i = 0; i < wanted.length; i += 500) {
      const ids = wanted.slice(i, i + 500).map(([, id]) => id);
      for (const m of await this.#rows<Movement>("movements", `deleted_at IS NULL AND id IN (${ids.map((_, n) => `$${n + 2}`).join(", ")})`, ids)) recorded.set(m.id, m);
    }
    for (const [key, id] of wanted) if (recorded.has(id) || skipped.has(id)) done[key] = recorded.get(id) ?? null;
    return { list, done };
  }

  /**
   * Records one date of a payment as a movement, with the same id on every device, so that two of them never record it twice.
   * False if it already was. `once` also leaves alone what was recorded and then undone.
   */
  async recordPayment(p: Payment, due: string, fields: Pick<Movement, "amount" | "day"> & Partial<Movement>, once = false): Promise<boolean> {
    const id = await this.#dateId(p.id, due);
    return this.#lock(async () => {
      const [old] = await this.#rows("movements", "id = $2", [id]);
      if (old && (once || !old.deleted_at)) return false;
      const suggested = { kind: p.kind, day: due, detail: p.title, amount: p.amount, account_id: p.account_id, category_id: p.category_id };
      const now: Fields = { ...suggested, ...fields, deleted_at: null };
      if (old) await this.#update("movements", id, { ...now, dirty: 1 });
      // The base makes an amount changed on another device win over the suggested one, and recording win over an undo made there.
      else await this.#insert("movements", now, { id, base: JSON.stringify({ ...pick("movements", suggested), deleted_at: "" }) });
      if (p.varies && fields.amount !== p.amount) await this.#update("payments", p.id, { amount: fields.amount, dirty: 1 });
      return true;
    });
  }

  async skipPayment(p: Payment, due: string): Promise<void> {
    await this.#put("payment_days", await this.#dateId(p.id, due), { payment_id: p.id, day: due, skipped: 0 }, { skipped: 1 });
  }

  /** Takes back the record or the skip: the date waits again, and suggests what `p` did. */
  async undoPayment(p: Payment, due: string): Promise<void> {
    const id = await this.#dateId(p.id, due);
    await this.remove("movements", id);
    if (p.varies) await this.edit("payments", p.id, { amount: p.amount });
  }

  #unskip(id: string): Promise<unknown> {
    return this.db.execute("UPDATE payment_days SET skipped = 0, dirty = 1 WHERE user_id = $1 AND id = $2 AND skipped = 1", [this.uid, id]);
  }

  async editRoutineDay(routineId: string, day: string, fields: Partial<RoutineDay>): Promise<void> {
    await this.#put("routine_days", await sharedId(routineId, day), { routine_id: routineId, day, skipped: 0 }, fields);
  }

  editSettings(fields: Partial<Settings>): Promise<void> {
    return this.#put("settings", this.uid, DEFAULT_SETTINGS as unknown as Fields, fields);
  }

  /** Edits a row that every device creates with the same id. `blank` is its base, so untouched fields give way to the server's. */
  #put(table: Table, id: string, blank: Fields, fields: Fields): Promise<void> {
    return this.#lock(async () => {
      if ((await this.#rows(table, "id = $2", [id])).length) return this.#update(table, id, { ...fields, dirty: 1 });
      await this.#insert(table, { ...blank, ...fields }, { id, base: JSON.stringify(pick(table, blank)) });
    });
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
    const errors: unknown[] = [], failed: Table[][] = [];
    for (const tables of GROUPS)
      await this.#syncTables(remote, tables).catch((error) => {
        errors.push(error);
        failed.push(tables);
      });
    this.failed = failed;
    if (errors.length) throw errors[0];
  }

  async #syncTables(remote: Remote, tables: Table[]): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
      for (const table of tables) await this.#pull(remote, table);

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
      for (const table of tables) {
        for (const row of await this.#rows(table, "dirty = 1")) {
          if (await remote.push(table, row)) await this.#lock(() => this.#pushed(table, row));
          else conflict = true;
        }
      }
      if (!conflict) return;
    }
    throw new Error("Los datos cambiaron varias veces durante la sincronización");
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
    if (row.id === this.openId && NOTE_TEXT.some((f) => merged[f] !== local[f])) {
      this.generation++;
      this.onReplaced({ ...(merged as unknown as Note), id: row.id });
    }
  }
}
