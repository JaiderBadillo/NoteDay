import assert from "node:assert/strict";
import { test } from "node:test";
import { exportFiles, fileName } from "../src/export.ts";
import type { Folder, Note } from "../src/notebook.ts";
import { label, pathOf, search, treeRows, withDescendants } from "../src/tree.ts";

const folder = (id: string, parent_id: string | null = null, name = id): Folder => ({ id, name, parent_id, deleted_at: null });
const note = (id: string, folder_id: string | null = null, more: Partial<Note> = {}): Note => ({ id, title: id, body: "", folder_id, trashed_at: null, ...more });
const names = (folders: Folder[], notes: Note[], open = (_: string) => true) =>
  treeRows(folders, notes, open).map((r) => " ".repeat(r.depth) + ("folder" in r ? `${r.folder.name}/${r.count}` : r.note.id));

test("the tree nests, sorts and collapses", () => {
  const folders = [folder("Viajes"), folder("Casa"), folder("Cuarto", "Casa")];
  const notes = [note("b", "Cuarto"), note("a", "Cuarto"), note("suelta"), note("basura", null, { trashed_at: "x" })];
  assert.deepEqual(names(folders, notes), ["Casa/0", " Cuarto/2", "  a", "  b", "Viajes/0", "suelta"]);
  assert.deepEqual(names(folders, notes, (id) => id !== "Casa"), ["Casa/0", "Viajes/0", "suelta"]);
});

test("nothing disappears when a parent is missing or folders form a loop", () => {
  assert.deepEqual(names([folder("A", "falta")], [note("n", "A"), note("m", "falta")]), ["A/1", " n", "m"]);
  const loop = [folder("A", "B"), folder("B", "A")];
  assert.deepEqual(names(loop, [note("n", "B")]), ["A/0", " B/1", "  n"]);
  assert.equal(pathOf(loop, "A").length, 2);
  assert.deepEqual(withDescendants(loop, "A"), ["A", "B"]);
});

test("search ignores accents and capitals and needs every word", () => {
  const notes = [note("1", null, { title: "Café", body: "comprar AZÚCAR" }), note("2", null, { title: "café" }), note("3", null, { title: "cafe azucar", trashed_at: "x" })];
  assert.deepEqual(search(notes, "azucar cafe").map((n) => n.id), ["1"]);
});

test("a note without a title is named after its first line", () => {
  assert.equal(label(note("", null, { title: " ", body: "![](images/a.jpg)\n\n- [ ] Pan\nleche" })), "Pan");
  assert.equal(label(note("", null, { title: "", body: "" })), "Sin título");
});

test("the export keeps every note, even with equal or invalid names", () => {
  const folders = [folder("1", null, "Casa"), folder("2", null, "casa"), folder("3", "1", "a/b?")];
  const body = "x ![p](images/f-1.jpg)";
  const { files, images } = exportFiles(folders, [
    note("n1", "3", { title: "CON", body }), note("n2", "3", { title: "con", body }), note("n3", null, { title: "Lista: hoy." }), note("n4", "1", { trashed_at: "x", body }),
  ]);
  assert.deepEqual([...files.keys()], ["Casa/a b/_CON.md", "Casa/a b/_con (2).md", "Lista hoy.md", "Papelera/n4.md"]);
  assert.equal(files.get("Casa/a b/_CON.md"), "# CON\n\nx ![p](../../images/f-1.jpg)\n");
  assert.deepEqual([...images], ["images/f-1.jpg"]);
  assert.equal(fileName("..."), "Sin título");
});
