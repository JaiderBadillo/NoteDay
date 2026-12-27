import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { balance } from "../src/money.ts";
import { Notebook, type Db, type Note, type Payment, type Remote, type Row, type Table } from "../src/notebook.ts";
import { dueDays } from "../src/payments.ts";

const UID = "11111111-1111-1111-1111-111111111111";
const schema = (name: string) => readFileSync(new URL(`../src-tauri/src/${name}`, import.meta.url), "utf8");

function device(prepare?: (db: DatabaseSync) => void) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(schema("local.sql"));
  prepare?.(sqlite);
  sqlite.exec(schema("local_2.sql"));
  sqlite.exec(schema("local_3.sql"));
  sqlite.exec(schema("local_4.sql"));
  sqlite.exec(schema("local_5.sql"));
  // node:sqlite binds $1 by name, the plugin by position.
  const bind = (sql: string, args: unknown[] = []) =>
    Object.fromEntries(args.map((a, i) => [`$${i + 1}`, a] as const).filter(([k]) => new RegExp(`\\${k}(?!\\d)`).test(sql))) as Record<string, string>;
  const db: Db = {
    execute: async (sql, args) => sqlite.prepare(sql).run(bind(sql, args)),
    select: async <T>(sql: string, args?: unknown[]) => sqlite.prepare(sql).all(bind(sql, args)).map((r) => ({ ...r })) as T,
  };
  const screen = { body: "" };
  const book = new Notebook(db, UID, (n) => { screen.body = n.body; });
  const find = async (id: string) => (await book.notes()).find((n) => n.id === id)!;
  const others = async (id: string) => (await book.notes()).filter((n) => n.id !== id);
  const write = (id: string, title: string, body: string) => book.saveNote(id, title, body, book.generation);
  return { book, screen, find, others, write };
}

function server() {
  const tables: Record<Table, Map<string, Row>> = {
    folders: new Map(), notes: new Map(), categories: new Map(), tasks: new Map(), routines: new Map(), routine_days: new Map(), settings: new Map(),
    accounts: new Map(), money_categories: new Map(), movements: new Map(), payments: new Map(), payment_days: new Map(),
  };
  const images = new Map<string, string>();
  const remote: Remote = {
    index: async (t) => [...tables[t].values()].map(({ id, rev }) => ({ id, rev })),
    rows: async (t, ids) => ids.map((id) => ({ ...tables[t].get(id)! })),
    push: async (t, row) => {
      if ((tables[t].get(row.id)?.rev ?? 0) !== row.rev) return false;
      const { dirty: _d, base: _b, ...sent } = row;
      tables[t].set(row.id, { ...sent, rev: row.rev + 1 } as Row);
      return true;
    },
    upload: async (path, data) => void images.set(path, data),
    download: async (path) => images.get(path)!,
  };
  return { tables, images, remote };
}

/** Two devices that already share one folder and one note in it. */
async function pair() {
  const s = server(), a = device(), b = device();
  const folder = await a.book.addFolder("Casa", null);
  const id = await a.book.addNote(folder);
  await a.write(id, "Título", "base");
  await a.book.sync(s.remote);
  await b.book.sync(s.remote);
  const settle = async () => { for (const d of [a, b, a, b]) await d.book.sync(s.remote); };
  const same = async () => {
    const view = async (d: typeof a) => JSON.stringify([await d.book.folders(), await d.book.notes()].map((l) =>
      l.map(({ id, title, body, name, folder_id, parent_id, trashed_at }: any) => [id, title, body, name, folder_id, parent_id, trashed_at]).sort()));
    assert.equal(await view(a), await view(b));
  };
  return { s, a, b, folder, id, settle, same };
}

test("folders and notes reach the other device", async () => {
  const { b, folder, id } = await pair();
  assert.deepEqual((await b.book.folders()).map((f) => f.name), ["Casa"]);
  const note = await b.find(id);
  assert.deepEqual([note.title, note.body, note.folder_id], ["Título", "base", folder]);
});

test("text edited on both devices keeps both versions everywhere", async () => {
  const { a, b, id, settle, same } = await pair();
  await a.write(id, "Título", "de A");
  await b.write(id, "Título", "de B");
  await settle();
  await same();
  assert.equal((await a.find(id)).body, "de A");
  const [copy, ...rest] = await a.others(id);
  assert.equal(copy.body, "de B");
  assert.match(copy.title, /^Título \(otra versión/);
  assert.equal(rest.length, 0);
});

test("different kinds of change on each device are combined without a copy", async () => {
  const { a, b, folder, id, settle, same } = await pair();
  const other = await a.book.addFolder("Otra", folder);
  await a.book.moveNote(id, other);
  await b.write(id, "Título", "escrito en B");
  await settle();
  await same();
  const note = await a.find(id);
  assert.deepEqual([note.folder_id, note.body], [other, "escrito en B"]);
  assert.equal((await a.others(id)).length, 0);
});

test("title on one side and text on the other are combined", async () => {
  const { a, b, id, settle, same } = await pair();
  await a.write(id, "Nuevo título", "base");
  await b.write(id, "Título", "nuevo texto");
  await settle();
  await same();
  const note = await a.find(id);
  assert.deepEqual([note.title, note.body], ["Nuevo título", "nuevo texto"]);
});

for (const first of ["trash", "edit"] as const) {
  test(`a note deleted on one device while edited on the other stays out of the trash (${first} syncs first)`, async () => {
    const { s, a, b, id, settle, same } = await pair();
    await a.book.trashNote(id);
    await b.write(id, "Título", "sigo escribiendo");
    await (first === "trash" ? a : b).book.sync(s.remote);
    await (first === "trash" ? b : a).book.sync(s.remote);
    await settle();
    await same();
    const note = await a.find(id);
    assert.deepEqual([note.trashed_at, note.body], [null, "sigo escribiendo"]);
  });
}

test("the trash syncs and a note can be restored", async () => {
  const { a, b, id, settle } = await pair();
  await a.book.trashNote(id);
  await settle();
  assert.ok((await b.find(id)).trashed_at);
  await b.book.restoreNote(id);
  await settle();
  assert.equal((await a.find(id)).trashed_at, null);
  assert.equal((await a.find(id)).body, "base");
});

test("deleting folders sends their notes to the trash and leaves the rest", async () => {
  const { a, b, folder, id, settle } = await pair();
  const inner = await a.book.addFolder("Dentro", folder);
  const deep = await a.book.addNote(inner), loose = await a.book.addNote(null);
  await a.book.deleteFolders([folder, inner]);
  await settle();
  for (const d of [a, b]) {
    assert.equal((await d.book.folders()).length, 0);
    assert.ok((await d.find(id)).trashed_at && (await d.find(deep)).trashed_at);
    assert.equal((await d.find(loose)).trashed_at, null);
  }
});

test("a folder renamed on one device and moved on the other gets both changes", async () => {
  const { a, b, folder, settle, same } = await pair();
  const parent = await a.book.addFolder("Principal", null);
  await a.book.editFolder(folder, { parent_id: parent });
  await b.book.editFolder(folder, { name: "Hogar" });
  await settle();
  await same();
  const moved = (await a.book.folders()).find((f) => f.id === folder)!;
  assert.deepEqual([moved.name, moved.parent_id], ["Hogar", parent]);
});

test("a change that lands between download and upload is not overwritten", async () => {
  const { s, a, b, id } = await pair();
  await a.write(id, "Título", "de A");
  await b.write(id, "Título", "de B");
  let raced = false;
  await a.book.sync({ ...s.remote, push: async (t, r) => {
    if (!raced) { raced = true; await b.book.sync(s.remote); }
    return s.remote.push(t, r);
  } });
  assert.equal((await a.find(id)).body, "de B");
  assert.deepEqual((await a.others(id)).map((n) => n.body), ["de A"]);
});

test("typing during the upload is kept and sent next time", async () => {
  const { s, a, id } = await pair();
  await a.write(id, "Título", "uno");
  await a.book.sync({ ...s.remote, push: async (t, r) => { await a.write(id, "Título", "uno dos"); return s.remote.push(t, r); } });
  await a.book.sync(s.remote);
  assert.equal(s.tables.notes.get(id)!.body, "uno dos");
  assert.equal((await a.others(id)).length, 0);
});

test("a keystroke over text the server just replaced becomes a copy", async () => {
  const { s, a, b, id } = await pair();
  b.book.openId = id;
  const seen = b.book.generation;
  await a.write(id, "Título", "nuevo");
  await a.book.sync(s.remote);
  await b.book.sync(s.remote);
  assert.equal(b.screen.body, "nuevo");
  await b.book.saveNote(id, "Título", "base+", seen);
  assert.equal((await b.find(id)).body, "nuevo");
  assert.deepEqual((await b.others(id)).map((n) => n.body), ["base+"]);
});

test("a lost upload reply does not create a copy", async () => {
  const { s, a, id } = await pair();
  await a.write(id, "Título", "hola");
  await assert.rejects(a.book.sync({ ...s.remote, push: async (t, r) => { await s.remote.push(t, r); throw new Error("red"); } }));
  await a.book.sync(s.remote);
  assert.equal((await a.others(id)).length, 0);
  assert.equal(s.tables.notes.get(id)!.rev, 2);
});

test("several images travel with the note", async () => {
  const { a, b, s, id, settle } = await pair();
  const one = await a.book.addImage("data:image/jpeg;base64,AAAA"), two = await a.book.addImage("data:image/jpeg;base64,BBBB");
  await a.write(id, "Fotos", `![](${one})\n\ntexto\n\n![](${two})`);
  await settle();
  assert.equal(await b.book.image(one, s.remote), "data:image/jpeg;base64,AAAA");
  assert.equal(await b.book.image(two, s.remote), "data:image/jpeg;base64,BBBB");
});

test("the first version's notes survive the upgrade on both devices", async () => {
  const old = (dirty: number, rev: number, body = "vieja") => (db: DatabaseSync) => {
    db.exec(`INSERT INTO notes VALUES ('${UID}','${UID}','${body}','${UID}/f.jpg',NULL,${rev},'2026-12-26T00:00:00Z',${dirty})`);
    db.exec(`INSERT INTO images VALUES ('${UID}/f.jpg','${UID}','data:foto',1)`);
  };
  const s = server(), a = device(old(0, 3)), b = device(old(0, 3));
  // The server still holds the row as the first version wrote it.
  s.tables.notes.set(UID, { id: UID, body: "vieja", image_path: `${UID}/f.jpg`, title: "", folder_id: null, trashed_at: null, conflict_of: null, rev: 3, created_at: "2026-12-26T00:00:00Z" });
  for (const d of [a, b, a]) await d.book.sync(s.remote);
  for (const d of [a, b]) {
    const notes = await d.book.notes();
    assert.deepEqual(notes.map((n: Note) => n.body), ["vieja\n\n![](images/f.jpg)"]);
    assert.equal(await d.book.image("images/f.jpg"), "data:foto");
  }
  // One that never reached the server keeps waiting to be sent.
  const c = device(old(1, 0, "sin subir"));
  const s2 = server();
  await c.book.sync(s2.remote);
  assert.equal(s2.tables.notes.get(UID)!.body, "sin subir\n\n![](images/f.jpg)");
});

test("tasks, routine days and settings reach the other device, each change kept", async () => {
  const { a, b, settle } = await pair();
  const cat = await a.book.add("categories", { name: "Casa", color: 0 });
  const task = await a.book.add("tasks", { title: "Pagar", due_date: "2026-12-31", start_time: "10:00", category_id: cat });
  const routine = await a.book.add("routines", { title: "Leer", repeat: "daily", weekdays: 0, starts_on: "2026-12-01" });
  await settle();
  // Both offline: a different field of the same row on each side.
  await a.book.edit("tasks", task, { due_date: "2027-01-02" });
  await b.book.edit("tasks", task, { done_at: "2026-12-26T10:00:00.000Z" });
  // The first change of a day and of the settings, made on both.
  await a.book.editRoutineDay(routine, "2026-12-26", { done_at: "2026-12-26T06:30:00.000Z" });
  await b.book.editRoutineDay(routine, "2026-12-26", { moved_to: "2026-12-27", start_time: "07:00" });
  await a.book.editSettings({ today_at: "07:15" });
  await b.book.editSettings({ android: 0 });
  await settle();
  for (const { book } of [a, b]) {
    const [t] = await book.list("tasks");
    assert.deepEqual([t.due_date, t.done_at, t.category_id], ["2027-01-02", "2026-12-26T10:00:00.000Z", cat]);
    const days = await book.routineDays();
    assert.equal(days.length, 1);
    assert.deepEqual([days[0].done_at, days[0].moved_to, days[0].start_time, days[0].skipped], ["2026-12-26T06:30:00.000Z", "2026-12-27", "07:00", 0]);
    const s = await book.settings();
    assert.deepEqual([s.today_at, s.android, s.tomorrow_at], ["07:15", 0, "19:00"]);
  }
  await b.book.remove("tasks", task);
  await settle();
  assert.equal((await a.book.list("tasks")).length, 0);
});

test("notes still sync while the server has no task tables", async () => {
  const { s, a, b, id, settle } = await pair();
  const old: Remote = { ...s.remote, index: async (t) => { if (t !== "notes" && t !== "folders") throw new Error("old schema"); return s.remote.index(t); } };
  await a.write(id, "Título", "nuevo");
  await a.book.add("tasks", { title: "Pagar" });
  await assert.rejects(a.book.sync(old), /old schema/);
  await assert.rejects(b.book.sync(old), /old schema/);
  assert.equal((await b.find(id)).body, "nuevo");
  await settle();
  assert.equal((await b.book.list("tasks")).length, 1);
});

/** Two devices with the same accounts, whose ids are returned. */
async function wallets() {
  const s = server(), a = device(), b = device();
  for (const d of [a, b]) await d.book.addFirstCategories();
  const bank = await a.book.add("accounts", { name: "Banco", opening: 1_000_000 });
  const cash = await a.book.add("accounts", { name: "Efectivo", opening: 0 });
  const food = (await a.book.money()).categories.find((c) => c.name === "Comida")!.id;
  const settle = async () => { for (const d of [a, b, a, b]) await d.book.sync(s.remote); };
  await settle();
  const on = async (d: typeof a, id: string) => (await d.book.money()).movements.find((m) => m.id === id);
  const totals = async (d: typeof a) => {
    const { accounts, movements } = await d.book.money();
    return Object.fromEntries(accounts.map((x) => [x.name, balance(x, movements, "9999-12-31")]));
  };
  return { s, a, b, bank, cash, food, settle, on, totals };
}

test("the first money categories are the same rows on every device, and stay deleted", async () => {
  const { s, a, b, food, settle } = await wallets();
  assert.equal(s.tables.money_categories.size, 5);
  await a.book.remove("money_categories", food);
  await settle();
  const fresh = device();
  await fresh.book.addFirstCategories();
  await fresh.book.sync(s.remote);
  for (const d of [b, fresh]) assert.equal((await d.book.money()).categories.find((c) => c.id === food)!.deleted_at !== null, true);
});

test("a transfer arrives whole, and an edit on each side never mixes its accounts", async () => {
  const { a, b, bank, cash, food, settle, on, totals } = await wallets();
  const id = await a.book.add("movements", { kind: "traslado", day: "2026-12-10", detail: "", amount: 200_000, account_id: bank, to_account_id: cash });
  await settle();
  assert.deepEqual(await totals(b), { Banco: 800_000, Efectivo: 200_000 });
  // One turns it around while the other makes it an expense and also changes the amount.
  await a.book.edit("movements", id, { account_id: cash, to_account_id: bank });
  await b.book.edit("movements", id, { kind: "gasto", to_account_id: null, category_id: food, amount: 50_000 });
  await settle();
  const [x, y] = [await on(a, id), await on(b, id)];
  for (const f of ["kind", "account_id", "to_account_id", "category_id", "amount"] as const) assert.equal(x![f], y![f]);
  assert.deepEqual([x!.kind, x!.account_id, x!.to_account_id, x!.category_id, x!.amount], ["gasto", bank, null, food, 50_000]);
  assert.deepEqual(await totals(a), await totals(b));
});

test("different fields of one expense changed on two devices are both kept", async () => {
  const { a, b, bank, food, settle, on } = await wallets();
  const id = await a.book.add("movements", { kind: "gasto", day: "2026-12-10", detail: "Almuerzo", amount: 20_000, account_id: bank, category_id: null });
  await settle();
  await a.book.edit("movements", id, { amount: 25_000 });
  await b.book.edit("movements", id, { category_id: food });
  await settle();
  for (const d of [a, b]) assert.deepEqual([(await on(d, id))!.amount, (await on(d, id))!.category_id], [25_000, food]);
});

test("deleting an account or a category keeps its movements; a deleted movement stops counting everywhere", async () => {
  const { a, b, bank, food, settle, totals } = await wallets();
  const id = await a.book.add("movements", { kind: "gasto", day: "2026-12-10", detail: "", amount: 20_000, account_id: bank, category_id: food });
  await a.book.remove("money_categories", food);
  await a.book.remove("accounts", bank);
  await settle();
  assert.equal((await b.book.money()).movements.length, 1);
  assert.equal((await totals(b)).Banco, 980_000);
  await b.book.remove("movements", id);
  await settle();
  assert.equal((await totals(a)).Banco, 1_000_000);
});

test("the local file refuses an amount with decimals", async () => {
  const { a, bank } = await wallets();
  await assert.rejects(a.book.add("movements", { kind: "gasto", day: "2026-12-10", detail: "", amount: 0.5, account_id: bank }));
});

test("money syncs even when the tasks cannot", async () => {
  const { s, a, b, bank } = await wallets();
  const broken: Remote = { ...s.remote, index: async (t) => { if (t === "tasks") throw new Error("tasks"); return s.remote.index(t); } };
  await a.book.add("movements", { kind: "ingreso", day: "2026-12-10", detail: "", amount: 1, account_id: bank });
  await assert.rejects(a.book.sync(broken), /tasks/);
  await b.book.sync(s.remote);
  assert.equal((await b.book.money()).movements.length, 1);
});

test("a movement from the phone's widget is added once, and deleting it does not bring it back", async () => {
  const s = server(), a = device(), b = device();
  const account = await a.book.add("accounts", { name: "Efectivo", opening: 100 });
  const id = crypto.randomUUID(), at = "2026-12-26T12:00:00.000Z";
  const fields = { kind: "gasto", amount: 30, account_id: account, category_id: null, detail: "Pan", day: "2026-12-26" } as const;
  await Promise.all([a.book.addOnce("movements", id, at, fields), a.book.addOnce("movements", id, at, fields)]);
  await a.book.sync(s.remote);
  await b.book.sync(s.remote);
  const { accounts, movements } = await b.book.money();
  assert.deepEqual([movements.length, movements[0].id, balance(accounts[0], movements, "2026-12-26")], [1, id, 70]);
  await a.book.remove("movements", id);
  await a.book.addOnce("movements", id, at, fields);
  assert.equal((await a.book.money()).movements.length, 0);
});

test("a drawing changed on two devices without connection keeps both pictures", async () => {
  const { a, b, s, id, settle, same } = await pair();
  const first = await a.book.addImage("data:image/jpeg;base64,AAAA");
  await a.write(id, "Firma", `![Firma](${first})`);
  await settle();
  const ofA = await a.book.addImage("data:image/jpeg;base64,BBBB"), ofB = await b.book.addImage("data:image/jpeg;base64,CCCC");
  await a.write(id, "Firma", `![Firma](${ofA})`);
  await b.write(id, "Firma", `![Firma](${ofB})`);
  await settle();
  await same();
  const [copy] = await b.others(id);
  assert.deepEqual([(await b.find(id)).body, copy.body], [`![Firma](${ofA})`, `![Firma](${ofB})`]);
  assert.equal(await b.book.image(ofA, s.remote), "data:image/jpeg;base64,BBBB");
  assert.equal(await a.book.image(ofB, s.remote), "data:image/jpeg;base64,CCCC");
});

const everyDate = (p: Payment) => dueDays(p, p.starts_on, "2027-12-31");
const rent = { title: "Arriendo", kind: "gasto", amount: 1_200_000, varies: 0, account_id: "banco", category_id: "casa", repeat: "mensual", starts_on: "2026-12-31", notice: 1 } as const;

/** Two devices that share a payment, and what each of them counts. */
async function sharedPayment(fields: Partial<Payment> = {}) {
  const s = server(), a = device(), b = device();
  await a.book.add("payments", { ...rent, ...fields });
  const settle = async () => { for (const d of [a, b, a, b]) await d.book.sync(s.remote); };
  await settle();
  const payment = async (d: typeof a) => (await d.book.list("payments"))[0];
  /** The amount recorded on that date, null if skipped, undefined if it still waits. */
  const state = async (day = "2026-12-31") => {
    const both = [];
    for (const d of [a, b]) {
      const { list, done } = await d.book.payments(everyDate), found = done[`${list[0]?.id} ${day}`];
      both.push(found ? found.amount : found);
    }
    assert.deepEqual(both[0], both[1]);
    assert.deepEqual((await a.book.list("movements")).map((m) => m.amount), (await b.book.list("movements")).map((m) => m.amount));
    return both[0];
  };
  return { s, a, b, settle, payment, state };
}

test("the same payment recorded on two devices without connection counts once", async () => {
  for (const [first, second, expected] of [[1_200_000, 1_200_000, 1_200_000], [1_200_000, 1_250_000, 1_250_000], [1_250_000, 1_200_000, 1_250_000]]) {
    const { a, b, settle, payment, state } = await sharedPayment();
    assert.equal(await a.book.recordPayment(await payment(a), "2026-12-31", { amount: first, day: "2026-12-31" }), true);
    assert.equal(await a.book.recordPayment(await payment(a), "2026-12-31", { amount: first, day: "2026-12-31" }), false, "pressed twice");
    await b.book.recordPayment(await payment(b), "2026-12-31", { amount: second, day: "2026-12-31" });
    await settle();
    // The amount someone changed wins over the suggested one, whoever syncs first.
    assert.equal(await state(), expected);
    assert.equal((await a.book.list("movements")).length, 1);
  }
});

test("recording a payment wins over skipping it or undoing it on another device", async () => {
  for (const order of ["ab", "ba"]) {
    const { s, a, b, settle, payment, state } = await sharedPayment();
    await a.book.recordPayment(await payment(a), "2026-12-31", { amount: 1_200_000, day: "2026-12-31" });
    await b.book.skipPayment(await payment(b), "2026-12-31");
    for (const d of order) await (d === "a" ? a : b).book.sync(s.remote);
    await settle();
    assert.equal(await state(), 1_200_000);
    // Undone, it waits again: the skip must not come back.
    await b.book.undoPayment(await payment(b), "2026-12-31");
    await settle();
    assert.equal(await state(), undefined);
    // Recorded, undone and synced here while the other records it without connection.
    await a.book.recordPayment(await payment(a), "2027-01-31", { amount: 1_200_000, day: "2027-01-31" });
    await a.book.undoPayment(await payment(a), "2027-01-31");
    await a.book.sync(s.remote);
    await b.book.recordPayment(await payment(b), "2027-01-31", { amount: 1_200_000, day: "2027-01-31" });
    await settle();
    assert.equal(await state("2027-01-31"), 1_200_000);
  }
});

test("skipping and undoing a payment syncs, and deleting its movement makes it wait again", async () => {
  const { a, b, settle, payment, state } = await sharedPayment();
  await a.book.skipPayment(await payment(a), "2026-12-31");
  await settle();
  assert.equal(await state(), null);
  await b.book.undoPayment(await payment(b), "2026-12-31");
  await settle();
  assert.equal(await state(), undefined);
  await b.book.recordPayment(await payment(b), "2026-12-31", { amount: 1, day: "2026-12-31" });
  await settle();
  const [movement] = await a.book.list("movements");
  assert.deepEqual([movement.detail, movement.kind, movement.account_id, movement.category_id], ["Arriendo", "gasto", "banco", "casa"]);
  await a.book.remove("movements", movement.id);
  await settle();
  assert.equal(await state(), undefined);
  // An old notice must not record what was undone.
  assert.equal(await a.book.recordPayment(await payment(a), "2026-12-31", { amount: 5, day: "2026-12-31" }, true), false);
  await b.book.recordPayment(await payment(b), "2026-12-31", { amount: 2, day: "2026-12-31" });
  await settle();
  assert.equal(await state(), 2);
});

test("changing or removing a payment keeps what was recorded", async () => {
  const { a, b, settle, payment } = await sharedPayment({ varies: 1 });
  await a.book.recordPayment(await payment(a), "2026-12-31", { amount: 90_000, day: "2026-12-31" });
  assert.equal((await payment(a)).amount, 90_000, "suggests the last one");
  // One device changes when it repeats and the other its first date: never half of each.
  await a.book.edit("payments", (await payment(a)).id, { repeat: "semanal", starts_on: "2027-01-04" });
  await b.book.edit("payments", (await payment(b)).id, { starts_on: "2027-01-15", title: "Casa" });
  await settle();
  const now = await payment(a);
  assert.deepEqual([now.repeat, now.starts_on, now.title], ["mensual", "2027-01-15", "Casa"]);
  await a.book.remove("payments", now.id);
  await settle();
  assert.deepEqual([await b.book.list("payments"), (await b.book.list("movements")).map((m) => [m.day, m.amount, m.detail])], [[], [["2026-12-31", 90_000, "Arriendo"]]]);
});

test("without the tables of payments everything else syncs, and they go up later", async () => {
  const s = server(), a = device(), b = device();
  const missing: Remote = { ...s.remote, index: async (t) => { if (t.startsWith("payment")) throw new Error("old schema"); return s.remote.index(t); } };
  await a.book.add("payments", rent);
  const [p] = await a.book.list("payments");
  await a.book.recordPayment(p, "2026-12-31", { amount: 7, day: "2026-12-31" });
  await a.book.skipPayment(p, "2027-01-31");
  await assert.rejects(a.book.sync(missing), /old schema/);
  assert.deepEqual(a.book.failed, [["payments", "payment_days"]]);
  await assert.rejects(b.book.sync(missing));
  assert.deepEqual((await b.book.list("movements")).map((m) => m.amount), [7]);
  await a.book.sync(s.remote);
  await b.book.sync(s.remote);
  assert.deepEqual(a.book.failed, []);
  const { done } = await b.book.payments(everyDate);
  assert.deepEqual([done[`${p.id} 2026-12-31`]?.amount, done[`${p.id} 2027-01-31`]], [7, null]);
});
