import { Extension, type Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, type Transaction } from "@tiptap/pm/state";
import { isInTable, selectedRect, TableMap } from "@tiptap/pm/tables";
import { ask } from "./ask.ts";
import { el, icon, labelled } from "./dom.ts";

const SIDE = 6;

/** Lets the user choose the size of a new table and puts it after the paragraph with the cursor. */
export async function insertTable(editor: Editor) {
  const size = el("output", { textContent: "Filas × columnas" });
  const cells = Array.from({ length: SIDE * SIDE }, (_, i) => {
    const [rows, cols] = [Math.floor(i / SIDE) + 1, (i % SIDE) + 1];
    return labelled(el("button", { type: "submit", value: `${rows},${cols}`, tabIndex: i ? -1 : 0 }), `${rows} ${rows > 1 ? "filas" : "fila"} por ${cols} ${cols > 1 ? "columnas" : "columna"}`);
  });
  const mark = (event: Event) => {
    const at = cells.indexOf(event.target as HTMLButtonElement);
    if (at < 0) return;
    cells.forEach((cell, i) => cell.classList.toggle("on", Math.floor(i / SIDE) <= Math.floor(at / SIDE) && i % SIDE <= at % SIDE));
    size.textContent = `${Math.floor(at / SIDE) + 1} × ${(at % SIDE) + 1}`;
  };
  const grid = labelled(el("div", { className: "sizes", role: "group", onpointerover: mark }, ...cells), "Tamaño de la tabla");
  grid.addEventListener("focusin", mark);
  grid.addEventListener("keydown", (event) => {
    const at = cells.indexOf(event.target as HTMLButtonElement);
    const step = { ArrowLeft: at % SIDE ? -1 : 0, ArrowRight: at % SIDE < SIDE - 1 ? 1 : 0, ArrowUp: -SIDE, ArrowDown: SIDE }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    cells[at + step]?.focus();
  });
  const answer = await ask({ title: "Insertar tabla", text: "La primera fila es el encabezado. Después puedes agregar más.", content: el("div", { className: "size-picker" }, grid, size), actions: [] });
  if (!answer || editor.isDestroyed) return;
  const [rows, cols] = answer.action.split(",").map(Number);
  addTable(editor, Array.from({ length: rows }, () => Array<string>(cols).fill("")));
}

/** Only at the top level: Markdown readers do not agree about tables inside lists. */
export function addTable(editor: Editor, rows: string[][]) {
  const width = Math.max(...rows.map((r) => r.length));
  const lines = (text = "") => text.split("\n").flatMap((line, i) => [...(i ? [{ type: "hardBreak" }] : []), ...(line ? [{ type: "text", text: line }] : [])]);
  const content = rows.map((row, r) => ({
    type: "tableRow",
    content: Array.from({ length: width }, (_, c) => ({ type: r ? "tableCell" : "tableHeader", content: [{ type: "paragraph", content: lines(row[c]) }] })),
  }));
  // First, because focusing on a phone can write the word being composed, which changes the positions.
  editor.view.focus();
  const { $to } = editor.state.selection;
  const after = $to.depth ? $to.after(1) : $to.pos;
  const from = $to.depth === 1 && !$to.parent.content.size ? $to.before(1) : after;
  editor.chain().insertContentAt({ from, to: after }, { type: "table", content }).setTextSelection(from + 4).scrollIntoView().run();
}

/** Where a picture can go: a Markdown cell cannot hold one. */
export function outsideTable(editor: Editor, position: number): number {
  const at = editor.state.doc.resolve(position);
  for (let depth = at.depth; depth > 0; depth--) if (at.node(depth).type.name === "table") return at.after(depth);
  return position;
}

function align(editor: Editor, side: string) {
  const { map, tableStart, left, right, top, table } = selectedRect(editor.state);
  const value = table.nodeAt(map.map[top * map.width + left])!.attrs.align === side ? null : side;
  editor.chain().focus().command(({ tr }) => {
    for (const pos of new Set(map.cellsInRect({ left, right, top: 0, bottom: map.height }))) tr.setNodeAttribute(tableStart + pos, "align", value);
    return true;
  }).run();
}

const TOOLS: [string, string, (e: Editor) => unknown, ((e: Editor) => boolean)?][] = [
  ["Agregar fila arriba", "M4 13h16v7H4zM12 2v7M8.500 5.500h7", (e) => e.chain().focus().addRowBefore().run()],
  ["Agregar fila debajo", "M4 4h16v7H4zM12 15v7M8.500 18.500h7", (e) => e.chain().focus().addRowAfter().run()],
  ["Eliminar fila", "M4 8h16v8H4zM9.500 9.500l5 5M14.500 9.500l-5 5", (e) => e.chain().focus().deleteRow().run()],
  ["Agregar columna a la izquierda", "M13 4h7v16h-7zM2 12h7M5.500 8.500v7", (e) => e.chain().focus().addColumnBefore().run()],
  ["Agregar columna a la derecha", "M4 4h7v16H4zM15 12h7M18.500 8.500v7", (e) => e.chain().focus().addColumnAfter().run()],
  ["Eliminar columna", "M8 4h8v16H8zM9.500 9.500l5 5M14.500 9.500l-5 5", (e) => e.chain().focus().deleteColumn().run()],
  ["Fila de encabezado", "M4 5h16v14H4zM4 10h16M4 7.500h16", (e) => e.chain().focus().command(({ tr }) => toggleHeader(e, tr)).run(), (e) => selectedRect(e.state).table.firstChild!.firstChild!.type.name === "tableHeader"],
  ...([["left", "Alinear a la izquierda", "M4 6h16M4 12h9M4 18h13"], ["center", "Centrar", "M4 6h16M7.500 12h9M5.500 18h13"], ["right", "Alinear a la derecha", "M4 6h16M11 12h9M7 18h13"]] as const).map(
    ([side, name, path]) => [name, path, (e: Editor) => align(e, side), (e: Editor) => { const { table, map, top, left } = selectedRect(e.state); return table.nodeAt(map.map[top * map.width + left])?.attrs.align === side; }] as [string, string, (e: Editor) => unknown, (e: Editor) => boolean],
  ),
  ["Eliminar tabla", "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13", (e) => e.chain().focus().deleteTable().run()],
];

function toggleHeader(editor: Editor, tr: Transaction) {
  const { table, tableStart } = selectedRect(editor.state);
  const { tableHeader, tableCell } = editor.schema.nodes;
  const to = table.firstChild!.firstChild!.type === tableHeader ? tableCell : tableHeader;
  table.firstChild!.forEach((cell, offset) => tr.setNodeMarkup(tableStart + 1 + offset, to, cell.attrs));
  return true;
}

/** Fills the second toolbar, which shows only while the cursor is in a table. */
export function tableTools(editor: Editor, bar: HTMLElement) {
  const buttons = TOOLS.map(([name, path, run, active]) => {
    const button = labelled(el("button", { title: name, innerHTML: icon(path), onclick: () => run(editor) }), name);
    button.addEventListener("pointerdown", (event) => event.preventDefault());
    return { button, active };
  });
  bar.replaceChildren(...buttons.map(({ button }) => button));
  const paint = () => {
    bar.hidden = !isInTable(editor.state);
    if (!bar.hidden) for (const { button, active } of buttons) if (active) button.setAttribute("aria-pressed", String(active(editor)));
  };
  editor.on("transaction", paint);
  paint();
}

/** Keeps every table as Markdown can write it: one header row at most, on top, and one alignment for each column. */
function tidy(doc: Node, tr: Transaction): boolean {
  doc.descendants((table, start) => {
    if (table.type.name !== "table") return !table.isTextblock;
    const { tableHeader, tableCell } = doc.type.schema.nodes;
    const map = TableMap.get(table);
    const isHeader = (row: number) => row < map.height && table.child(row).firstChild?.type === tableHeader;
    // A row added over the header takes its place.
    const header = isHeader(0) || isHeader(1);
    const aligns = Array.from({ length: map.width }, (_, c) => {
      for (let r = 0; r < map.height; r++) {
        const { align } = table.nodeAt(map.map[r * map.width + c])!.attrs;
        if (align) return align as string;
      }
      return null;
    });
    map.map.forEach((pos, i) => {
      const cell = table.nodeAt(pos)!;
      const type = header && i < map.width ? tableHeader : tableCell;
      const side = aligns[i % map.width];
      if (cell.type !== type || cell.attrs.align !== side) tr.setNodeMarkup(start + 1 + pos, type, { ...cell.attrs, align: side });
    });
    return false;
  });
  return tr.docChanged;
}

export const TidyTables = Extension.create({
  name: "tidyTables",
  // A second paragraph in a cell would be read back as a line break, so it is one from the start.
  priority: 1000,
  addKeyboardShortcuts() {
    return { Enter: ({ editor }) => isInTable(editor.state) && editor.commands.setHardBreak() };
  },
  addProseMirrorPlugins: () => [
    new Plugin({
      appendTransaction(transactions, _old, state) {
        // Only after a change: opening a note must leave it as it is.
        if (!transactions.some((t) => t.docChanged)) return null;
        const tr = state.tr;
        return tidy(state.doc, tr) ? tr : null;
      },
    }),
  ],
});

/** Tables copied from Excel or a page: no merged cells, and the first row as header, because Markdown needs one. */
export function cleanPastedTables(html: string, inTable: boolean): string {
  if (!/<table/i.test(html)) return html;
  const page = new DOMParser().parseFromString(html, "text/html");
  for (const table of page.querySelectorAll("table")) {
    if (table.parentElement?.closest("table")) continue;
    if (table.rows.length === 1 && table.rows[0].cells.length === 1) {
      table.replaceWith(...table.rows[0].cells[0].childNodes);
      continue;
    }
    const rows: (string | undefined)[][] = [];
    [...table.rows].forEach((row, r) => {
      let c = 0;
      for (const cell of row.cells) {
        while (rows[r]?.[c] !== undefined) c++;
        // Limits for a cell that claims to cover a whole sheet.
        for (let y = 0; y < Math.min(cell.rowSpan || 1, table.rows.length - r); y++) for (let x = 0; x < Math.min(cell.colSpan, 100); x++) (rows[r + y] ??= [])[c + x] = x || y ? "" : cell.innerHTML;
        c += cell.colSpan;
      }
    });
    const width = Math.max(...rows.map((r) => r?.length ?? 0));
    const clean = page.createElement("table");
    rows.forEach((row = [], r) => {
      const line = clean.insertRow();
      for (let c = 0; c < width; c++) line.append(Object.assign(page.createElement(r || inTable ? "td" : "th"), { innerHTML: row[c] ?? "", align: table.rows[r]?.cells[c]?.style.textAlign ?? "" }));
    });
    table.replaceWith(clean);
  }
  return page.body.innerHTML;
}

/** Cells copied as plain text, as phones do: tabs between columns; a cell with line breaks comes in quotes. */
export function cellsIn(text: string): string[][] | undefined {
  if (!text.includes("\t")) return;
  const rows: string[][] = [[]];
  for (const [, quoted, plain, end] of text.replace(/\r\n?/g, "\n").replace(/\n$/, "").matchAll(/(?:"((?:[^"]|"")*)"(?=[\t\n]|$)|([^\t\n]*))([\t\n]|$)/g)) {
    rows[rows.length - 1].push(quoted?.replace(/""/g, '"') ?? plain);
    if (end === "\n") rows.push([]);
    else if (!end) break;
  }
  // Text with a stray tab is not a table.
  return rows.length > 1 || rows[0].length > 1 ? (rows.every((r) => r.length === rows[0].length) ? rows : undefined) : undefined;
}
