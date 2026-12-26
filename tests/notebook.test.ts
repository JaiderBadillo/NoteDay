import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Notebook, type Db, type Note, type Remote } from "../src/notebook.ts";

const UID = "11111111-1111-1111-1111-111111111111";

function device() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../src-tauri/src/local.sql", import.meta.url), "utf8"));
  // node:sqlite binds $1 by name, like the plugin binds it by position.
  const bind = (sql: string, args: unknown[] = []) =>
    Object.fromEntries(args.map((a, i) => [`$${i + 1}`, a]).filter(([k]) => sql.includes(k as string))) as Record<string, string>;
  const db: Db = {
    execute: async (sql, args) => sqlite.prepare(sql).run(bind(sql, args)),
    select: async <T>(sql: string, args?: unknown[]) => sqlite.prepare(sql).all(bind(sql, args)) as T,
  };
  const screen = { body: "" };
  const book = new Notebook(db, UID, (n) => { screen.body = n.body; });
  return { book, screen, type: (body: string, image: string | null = null) => book.save(body, image, book.generation) };
}

function server() {
  const rows = new Map<string, Note>();
  const images = new Map<string, string>();
  const remote: Remote = {
    fetch: async () => [...rows.values()].map((n) => ({ ...n })),
    push: async (n) => {
      if ((rows.get(n.id)?.rev ?? 0) !== n.rev) return false;
      rows.set(n.id, { ...n, rev: n.rev + 1 });
      return true;
    },
    upload: async (path, data) => void images.set(path, data),
    download: async (path) => images.get(path)!,
  };
  return { rows, images, remote };
}

test("an edit reaches the other device", async () => {
  const s = server(), a = device(), b = device();
  await a.type("hola");
  await a.book.sync(s.remote);
  await b.book.sync(s.remote);
  assert.equal(b.screen.body, "hola");
  assert.equal((await b.book.copies()).length, 0);
});

test("offline edits on both devices keep both versions everywhere", async () => {
  const s = server(), a = device(), b = device();
  await a.type("base");
  await a.book.sync(s.remote);
  await b.book.sync(s.remote);
  await a.type("de A");
  await b.type("de B");
  await a.book.sync(s.remote);
  await b.book.sync(s.remote);
  await a.book.sync(s.remote);
  for (const d of [a, b]) {
    assert.equal((await d.book.main())?.body, "de A");
    assert.deepEqual((await d.book.copies()).map((n) => n.body), ["de B"]);
  }
});

test("a change that lands between fetch and push is not overwritten", async () => {
  const s = server(), a = device(), b = device();
  await b.type("de B");
  await a.type("de A");
  let raced = false;
  await a.book.sync({ ...s.remote, push: async (n) => {
    if (!raced) { raced = true; await b.book.sync(s.remote); }
    return s.remote.push(n);
  } });
  assert.equal((await a.book.main())?.body, "de B");
  assert.deepEqual((await a.book.copies()).map((n) => n.body), ["de A"]);
});

test("typing during the upload is kept and sent next time", async () => {
  const s = server(), a = device();
  await a.type("uno");
  await a.book.sync({ ...s.remote, push: async (n) => { await a.type("uno dos"); return s.remote.push(n); } });
  assert.equal((await a.book.main())?.body, "uno dos");
  await a.book.sync(s.remote);
  assert.equal(s.rows.get(UID)?.body, "uno dos");
  assert.equal((await a.book.copies()).length, 0);
});

test("a keystroke over replaced text becomes a copy", async () => {
  const s = server(), a = device(), b = device();
  await a.type("nuevo");
  await a.book.sync(s.remote);
  const seen = b.book.generation;
  await b.book.sync(s.remote);
  await b.book.save("viejo+", null, seen);
  assert.equal((await b.book.main())?.body, "nuevo");
  assert.deepEqual((await b.book.copies()).map((n) => n.body), ["viejo+"]);
});

test("a lost upload reply does not create a copy", async () => {
  const s = server(), a = device();
  await a.type("hola");
  await assert.rejects(a.book.sync({ ...s.remote, push: async (n) => { await s.remote.push(n); throw new Error("red"); } }));
  await a.book.sync(s.remote);
  assert.equal((await a.book.copies()).length, 0);
  assert.equal(s.rows.get(UID)?.rev, 1);
});

test("an image is uploaded with the note and shown on the other device", async () => {
  const s = server(), a = device(), b = device();
  const path = await a.book.addImage("data:image/jpeg;base64,AAAA");
  await a.type("foto", path);
  await a.book.sync(s.remote);
  await b.book.sync(s.remote);
  const note = await b.book.main();
  assert.equal(await b.book.image(note!.image_path!, s.remote), "data:image/jpeg;base64,AAAA");
});
