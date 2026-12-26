import type { Folder, Note } from "./notebook.ts";

const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });

export function label(note: Note): string {
  if (note.title.trim()) return note.title.trim();
  // Without a title, the first line with text stands in for it.
  const line = note.body.replace(/!\[[^\]]*\]\([^)]*\)/g, "").split("\n").map((l) => l.replace(/^[\s#>*+-]+(\[[ x]\]\s*)?/, "").trim()).find(Boolean);
  return line?.slice(0, 80) ?? "Sin título";
}

/** The folder's ancestors, outermost first, itself last. */
export function pathOf(folders: Folder[], id: string | null): Folder[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const path: Folder[] = [];
  for (let f = id ? byId.get(id) : undefined; f && !path.includes(f); f = f.parent_id ? byId.get(f.parent_id) : undefined) path.unshift(f);
  return path;
}

/** The folder and everything below it. */
export function withDescendants(folders: Folder[], id: string): string[] {
  const ids = [id];
  for (const current of ids) for (const f of folders) if (f.parent_id === current && !ids.includes(f.id)) ids.push(f.id);
  return ids;
}

export type TreeRow = { depth: number } & ({ folder: Folder; count: number } | { note: Note });

/**
 * Folders and notes in display order. Whatever hangs from a missing folder is shown at the top level,
 * and so is one folder of a loop, which two devices moving folders at once can create.
 */
export function treeRows(folders: Folder[], notes: Note[], isOpen: (id: string) => boolean): TreeRow[] {
  const ids = new Set(folders.map((f) => f.id));
  const sorted = [...folders].sort((a, b) => collator.compare(a.name, b.name));
  const live = notes.filter((n) => !n.trashed_at).sort((a, b) => collator.compare(label(a), label(b)));
  const rows: TreeRow[] = [];
  const seen = new Set<string>();

  const add = (folder: Folder, depth: number, visible: boolean) => {
    seen.add(folder.id);
    const inside = live.filter((n) => n.folder_id === folder.id);
    if (visible) rows.push({ depth, folder, count: inside.length });
    const show = visible && isOpen(folder.id);
    for (const f of sorted) if (f.parent_id === folder.id && !seen.has(f.id)) add(f, depth + 1, show);
    if (show) for (const note of inside) rows.push({ depth: depth + 1, note });
  };
  for (const f of sorted) if (!f.parent_id || !ids.has(f.parent_id)) add(f, 0, true);
  for (const f of sorted) if (!seen.has(f.id)) add(f, 0, true);
  for (const note of live) if (!note.folder_id || !ids.has(note.folder_id)) rows.push({ depth: 0, note });
  return rows;
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Notes outside the trash that contain every word, ignoring accents and capitals. */
export function search(notes: Note[], query: string): Note[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return notes
    .filter((n) => !n.trashed_at && words.every((w) => plain(`${n.title}\n${n.body}`).includes(w)))
    .sort((a, b) => collator.compare(label(a), label(b)));
}
