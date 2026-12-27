import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { mkdir, writeFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { ask } from "./ask.ts";
import { onBack } from "./back.ts";
import { $, fail, status } from "./dom.ts";
import { toImage } from "./drawing.ts";
import { createEditor, type NoteEditor, type Placed } from "./editor.ts";
import { exportFiles } from "./export.ts";
import { bytesOf, compress } from "./images.ts";
import type { Folder, Note, Notebook, Remote } from "./notebook.ts";
import { isAndroid, phone } from "./platform.ts";
import { draw, forgetDraft, writeDraft } from "./pencil.ts";
import { createPlan } from "./tasks.ts";
import { movementsCsv } from "./money.ts";
import { label, pathOf, search, treeRows, withDescendants } from "./tree.ts";

const title = $<HTMLTextAreaElement>("title");
const query = $<HTMLInputElement>("search");

const FOLDER_ICON = '<svg viewBox="0 0 24 24"><path d="M3 6h6l2 3h10v11H3z"/></svg>';
const MORE_ICON = '<svg viewBox="0 0 24 24"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg>';

let book: Notebook | undefined;
let remote: Remote | undefined;
let changed = () => {};
let folders: Folder[] = [];
let notes: Note[] = [];
let folderId: string | null = null;
let inTrash = false;
let current: Note | undefined;
let editor: NoteEditor | undefined;

const closed = new Set<string>(JSON.parse(localStorage.getItem("closed-folders") ?? "[]"));

/** Runs a button's work and shows what went wrong. */
const on = (id: string, work: () => unknown) => $(id).addEventListener("click", async () => {
  try {
    await work();
  } catch (error) {
    fail(error);
  }
});

export function openNotebook(notebook: Notebook, source: Remote | undefined, onChanged: () => void): Promise<void> {
  book = notebook;
  remote = source;
  changed = onChanged;
  folderId = null;
  inTrash = false;
  showNote(undefined);
  return refresh();
}

export async function closeNotebook() {
  await flush();
  showNote(undefined);
  book = remote = undefined;
  folders = notes = [];
  query.value = "";
  drawTree();
}

/** Reads everything again and redraws the list, but never touches the text being edited. */
export async function refresh() {
  if (!book) return;
  const from = book;
  // shortcut: every note is kept in memory, move the search to SQLite FTS if thousands make it slow.
  const [f, n] = [await from.folders(), await from.notes()];
  if (from !== book) return;
  [folders, notes] = [f, n];
  if (folderId && !folders.some((f) => f.id === folderId)) folderId = null;
  drawTree();
  const now = notes.find((n) => n.id === current?.id);
  if (now && current) {
    const wasTrashed = current.trashed_at;
    current = now;
    if (Boolean(now.trashed_at) !== Boolean(wasTrashed)) mount(now);
    else drawBar();
  }
}

async function edited() {
  await refresh();
  changed();
}

// --- List ---

function rowButton(text: string, depth: number, icon = "") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "item";
  button.style.setProperty("--depth", String(depth));
  button.innerHTML = icon;
  button.append(Object.assign(document.createElement("span"), { textContent: text }));
  return button;
}

function noteRow(note: Note, depth: number) {
  const button = rowButton(label(note), depth);
  if (note.id === current?.id) button.setAttribute("aria-current", "true");
  button.addEventListener("click", () => openNote(note.id).catch(fail));
  return button;
}

function folderRow(folder: Folder, depth: number, count: number) {
  const row = document.createElement("div");
  row.className = "folder";
  const button = rowButton(folder.name, depth, FOLDER_ICON);
  button.setAttribute("aria-expanded", String(!closed.has(folder.id)));
  if (folder.id === folderId && !current) row.classList.add("selected");
  if (count) button.append(Object.assign(document.createElement("small"), { textContent: String(count) }));
  button.addEventListener("click", () => {
    if (!closed.delete(folder.id)) closed.add(folder.id);
    localStorage.setItem("closed-folders", JSON.stringify([...closed]));
    folderId = folder.id;
    drawTree();
  });
  const more = document.createElement("button");
  more.type = "button";
  more.className = "more";
  more.setAttribute("aria-label", `Opciones de ${folder.name}`);
  more.innerHTML = MORE_ICON;
  more.addEventListener("click", () => folderMenu(folder).catch(fail));
  row.append(button, more);
  return row;
}

function drawTree() {
  const tree = $("tree");
  const focused = [...tree.querySelectorAll("button")].indexOf(document.activeElement as HTMLButtonElement);
  const empty = (text: string) => Object.assign(document.createElement("p"), { textContent: text });
  let rows: HTMLElement[];
  if (inTrash) {
    const trashed = notes.filter((n) => n.trashed_at).sort((a, b) => (a.trashed_at! < b.trashed_at! ? 1 : -1));
    rows = trashed.length ? trashed.map((n) => noteRow(n, 0)) : [empty("La papelera está vacía.")];
  } else if (query.value.trim()) {
    const found = search(notes, query.value);
    rows = found.length ? found.map((n) => noteRow(n, 0)) : [empty("Ninguna nota coincide. Prueba con otra palabra.")];
  } else {
    rows = treeRows(folders, notes, (id) => !closed.has(id)).map((r) => ("folder" in r ? folderRow(r.folder, r.depth, r.count) : noteRow(r.note, r.depth)));
    if (!rows.length) rows = [empty("Aún no hay notas.")];
  }
  tree.replaceChildren(...rows);
  if (focused >= 0) tree.querySelectorAll("button")[focused]?.focus();
  $("new-folder").textContent = folderId ? "Subcarpeta" : "Carpeta";
  $("trash").textContent = inTrash ? "Volver a las notas" : "Papelera";
}

query.addEventListener("input", () => {
  inTrash = false;
  drawTree();
});

on("trash", () => {
  inTrash = !inTrash;
  query.value = "";
  drawTree();
});

// --- Folders ---

function folderOptions(except: string[] = []) {
  const options = treeRows(folders, [], () => true).flatMap((r) => ("folder" in r && !except.includes(r.folder.id) ? [r.folder] : []));
  return [{ value: "", label: "Ninguna" }, ...options.map((f) => ({ value: f.id, label: pathOf(folders, f.id).map((p) => p.name).join(" / ") }))];
}

on("new-folder", () => newFolder(folderId));

async function newFolder(parent: string | null) {
  const answer = await ask({
    title: parent ? "Subcarpeta nueva" : "Carpeta nueva",
    fields: [{ name: "name", label: "Nombre" }, { name: "parent", label: "Dentro de", value: parent ?? "", options: folderOptions() }],
    actions: [{ value: "create", label: "Crear carpeta" }],
  });
  if (!answer?.values.name || !book) return;
  const { name, parent: into } = answer.values;
  folderId = await book.addFolder(name, into || null);
  closed.delete(into);
  await edited();
}

async function folderMenu(folder: Folder) {
  const answer = await ask({
    title: folder.name,
    actions: [
      { value: "sub", label: "Subcarpeta nueva" },
      { value: "rename", label: "Cambiar nombre" },
      { value: "move", label: "Mover" },
      { value: "delete", label: "Eliminar" },
    ],
  });
  if (answer?.action === "sub") return newFolder(folder.id);
  if (answer?.action === "rename") {
    const reply = await ask({ title: "Cambiar nombre", fields: [{ name: "name", label: "Nombre", value: folder.name }], actions: [{ value: "ok", label: "Guardar" }] });
    if (!reply?.values.name) return;
    await book?.editFolder(folder.id, { name: reply.values.name });
  } else if (answer?.action === "move") {
    const options = folderOptions(withDescendants(folders, folder.id));
    const reply = await ask({ title: `Mover ${folder.name}`, fields: [{ name: "to", label: "Dentro de", value: folder.parent_id ?? "", options }], actions: [{ value: "ok", label: "Mover" }] });
    if (!reply) return;
    await book?.editFolder(folder.id, { parent_id: reply.values.to || null });
  } else if (answer?.action === "delete") {
    await flush();
    const ids = withDescendants(folders, folder.id);
    const inside = notes.filter((n) => !n.trashed_at && n.folder_id && ids.includes(n.folder_id)).length;
    const text = [
      ids.length > 1 ? `También se eliminan sus subcarpetas (${ids.length - 1}).` : "",
      inside ? `Sus notas (${inside}) van a la papelera y podrás restaurarlas.` : "No tiene notas.",
    ].join(" ");
    if (!(await ask({ title: `¿Eliminar ${folder.name}?`, text, actions: [{ value: "ok", label: "Eliminar carpeta" }] }))) return;
    await book?.deleteFolders(ids);
  } else return;
  await edited();
}

// --- Note ---

on("new-note", async () => {
  if (!book) return;
  await flush();
  inTrash = false;
  query.value = "";
  const id = await book.addNote(folderId);
  if (folderId) closed.delete(folderId);
  await edited();
  await openNote(id);
  title.focus();
});

export async function openNote(id: string) {
  if (id === current?.id) return;
  await flush();
  const note = notes.find((n) => n.id === id);
  if (!note) return;
  showNote(note);
}

on("back", () => showNote(undefined));
onBack(() => {
  if (document.body.dataset.section !== "notas") return false;
  // On a wide screen the note is beside the list, not over it.
  if (current && phone.matches) showNote(undefined);
  else if (inTrash || query.value) {
    inTrash = false;
    query.value = "";
    drawTree();
  } else return false;
  return true;
});

function showNote(note: Note | undefined) {
  void flush().catch(fail);
  current = note;
  document.body.dataset.view = note ? "note" : "list";
  $("note").hidden = !note;
  $("nothing").hidden = Boolean(note);
  if (note) {
    if (!note.trashed_at) folderId = note.folder_id;
    mount(note);
    $("pane").scrollTop = 0;
  } else {
    editor?.destroy();
    editor = undefined;
    if (book) book.openId = undefined;
  }
  drawTree();
}

/** Each note gets its own editor, so undo never brings back another note's text. */
function mount(note: Note) {
  // Reads the old editor before it goes, so its last keystrokes are saved.
  void flush().catch(fail);
  editor?.destroy();
  if (book) book.openId = note.id;
  title.value = note.title;
  title.readOnly = Boolean(note.trashed_at);
  fitTitle();
  editor = createEditor($("body"), $("tools"), {
    body: note.body,
    editable: !note.trashed_at,
    tableTools: $("table-tools"),
    onChange: touch,
    loadImage: async (src) => book?.image(src, remote),
    onImages: (files, position) => void addImages(files, position),
    onDraw: (old) => void drawInNote(old).catch(fail),
  });
  drawBar();
}

function drawBar() {
  const trashed = Boolean(current?.trashed_at);
  $("path").textContent = trashed ? "En la papelera" : pathOf(folders, current?.folder_id ?? null).map((f) => f.name).join(" / ");
  $("add-image").hidden = $("note-menu").hidden = trashed;
  $("restore").hidden = !trashed;
}

/** The server's version replaced the text on screen. */
export function onReplaced(note: Note) {
  if (current?.id !== note.id) return;
  // `mount` saves what was typed over the old text as its own copy, because its generation is old.
  current = { ...current, ...note };
  mount(current);
}

let pending: { note: Note; generation: number; timer: number } | undefined;

function touch() {
  if (!current || !book) return;
  clearTimeout(pending?.timer);
  const timer = window.setTimeout(() => flush().catch(fail), 300);
  pending = { note: current, generation: pending?.generation ?? book.generation, timer };
}

/** Saves what was typed and not saved yet. */
export async function flush() {
  if (!pending || !book || !editor) return;
  const { note, generation, timer } = pending;
  clearTimeout(timer);
  pending = undefined;
  await book.saveNote(note.id, title.value, editor.markdown(), generation);
  status("Guardado en este dispositivo");
  await edited();
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) void flush().catch(fail);
});
window.addEventListener("pagehide", () => void flush().catch(fail));

function fitTitle() {
  title.style.height = "auto";
  title.style.height = `${title.scrollHeight}px`;
}
title.addEventListener("input", () => {
  title.value = title.value.replace(/\n/g, " ");
  fitTitle();
  touch();
});
// Not keydown: Android marks its Enter as part of a word being composed.
title.addEventListener("beforeinput", (event) => {
  if (event.inputType !== "insertLineBreak") return;
  event.preventDefault();
  editor?.focus();
});
window.addEventListener("resize", fitTitle);
void document.fonts.ready.then(fitTitle);

on("note-menu", async () => {
  if (!current || !book) return;
  await flush();
  const note = current;
  const answer = await ask({ title: label(note), actions: [{ value: "task", label: "Crear tarea" }, { value: "move", label: "Mover a otra carpeta" }, { value: "trash", label: "Enviar a la papelera" }, { value: "folder", label: "Mostrar en su carpeta" }] });
  if (answer?.action === "task") return createPlan(null, note);
  if (answer?.action === "move") {
    const reply = await ask({ title: "Mover nota", fields: [{ name: "to", label: "Carpeta", value: note.folder_id ?? "", options: folderOptions() }], actions: [{ value: "ok", label: "Mover" }] });
    if (!reply) return;
    await book.moveNote(note.id, reply.values.to || null);
    folderId = reply.values.to || null;
  } else if (answer?.action === "trash") {
    await book.trashNote(note.id);
    showNote(undefined);
  } else return;
  await edited();
});

on("restore", async () => {
  if (!current || !book) return;
  await book.restoreNote(current.id);
  inTrash = false;
  await edited();
});

// --- Images ---

const picker = $("add-image").querySelector("input")!;
picker.addEventListener("change", () => {
  const files = [...(picker.files ?? [])];
  picker.value = "";
  void addImages(files);
});

async function addImages(files: File[], position?: number) {
  const target = editor;
  try {
    for (const file of files) {
      const src = await book!.addImage(await compress(file));
      if (target !== editor) return status("La imagen no se añadió porque se abrió otra nota.");
      target?.insertImage(src, position);
    }
  } catch (error) {
    fail(error);
  }
}

async function drawInNote(old?: Placed) {
  const from = book;
  const note = current?.id;
  if (!from || !note) return;
  const key = `${note} ${old?.src ?? ""}`;
  const result = await draw(key, old?.drawing);
  if (!result) return;
  if (result === "remove") return editor?.replaceImage(old!);
  // Until it is in the note, so a failure does not lose it.
  writeDraft(key, result);
  const src = await from.addImage(toImage(result));
  if (from !== book) return;
  // A notice or the widget may have opened something else meanwhile.
  if (current?.id !== note) await openNote(note);
  if (current?.id !== note || !editor || current.trashed_at) throw new Error("La nota ya no está. Tu dibujo sigue guardado: restáurala y vuelve a tocar el lápiz.");
  const alt = result.signature ? "Firma" : "Dibujo";
  if (old) editor.replaceImage(old, src, alt);
  else editor.insertImage(src, undefined, alt);
  await flush();
  forgetDraft();
}

// --- Export ---

on("export", async () => {
  if (!book) return;
  await flush();
  const from = book;
  const { files, images } = exportFiles(await from.folders(), await from.notes());
  const ledger = await from.money();
  if (ledger.movements.length) files.set("Movimientos.csv", movementsCsv(ledger));
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  const name = `${import.meta.env.VITE_APP_NAME} ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}`;

  // Android has no folder picker here, so it gets one .zip with the same contents.
  const target = isAndroid ? await saveDialog({ defaultPath: `${name}.zip` }) : await openDialog({ directory: true, recursive: true, title: "Elige dónde guardar tus notas" });
  if (!target) return;
  status("Exportando…");

  const pictures = new Map<string, Uint8Array<ArrayBuffer>>();
  const missing: string[] = [];
  for (const src of images) {
    const url = await from.image(src, remote).catch(() => undefined);
    if (url) pictures.set(src, bytesOf(url));
    else missing.push(src);
  }
  if (missing.length) files.set("IMAGENES QUE FALTAN.txt", `Estas imágenes no se pudieron descargar. Exporta otra vez con conexión.\n\n${missing.join("\n")}\n`);

  if (isAndroid) {
    const { zipSync, strToU8 } = await import("fflate");
    const entries = [...files].map(([path, text]) => [path, strToU8(text)] as const);
    await writeFile(target, zipSync(Object.fromEntries([...entries, ...pictures]), { level: 0 }));
  } else {
    // Always a new folder, so nothing is overwritten.
    const root = `${target}/${name}`;
    await mkdir(root);
    const dirs = new Set([...files.keys(), ...pictures.keys()].map((path) => path.split("/").slice(0, -1).join("/")).filter(Boolean));
    for (const dir of dirs) await mkdir(`${root}/${dir}`, { recursive: true });
    for (const [path, text] of files) await writeTextFile(`${root}/${path}`, text);
    for (const [path, bytes] of pictures) await writeFile(`${root}/${path}`, bytes);
  }
  const total = notes.length === 1 ? "1 nota exportada" : `${notes.length} notas exportadas`;
  status(missing.length ? `${total}, pero faltan ${missing.length} imágenes por descargar.` : `${total}.`);
});
