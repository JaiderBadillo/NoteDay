import type { Folder, Note } from "./notebook.ts";
import { label, pathOf } from "./tree.ts";

/** A name that Windows and Android both accept. */
export function fileName(text: string): string {
  const clean = text.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80).replace(/[. ]+$/, "");
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? `_${clean}` : clean || "Sin título";
}

/** Every note as a Markdown file, in folders like the ones in the app; the trash goes to its own folder. */
export function exportFiles(folders: Folder[], notes: Note[]): { files: Map<string, string>; images: Set<string> } {
  const files = new Map<string, string>();
  const images = new Set<string>();
  const taken = new Set<string>(["images", "movimientos.csv"]);
  const unique = (dir: string, name: string, extension = "") => {
    for (let n = 1; ; n++) {
      const path = `${dir}${name}${n > 1 ? ` (${n})` : ""}${extension}`;
      // Windows does not tell capitals apart.
      if (!taken.has(path.toLowerCase())) return taken.add(path.toLowerCase()), path;
    }
  };

  const dirs = new Map<string, string>();
  const dirOf = (id: string | null): string => {
    let dir = "";
    for (const folder of pathOf(folders, id)) {
      if (!dirs.has(folder.id)) dirs.set(folder.id, `${unique(dir, fileName(folder.name))}/`);
      dir = dirs.get(folder.id)!;
    }
    return dir;
  };

  const trash = notes.some((n) => n.trashed_at) ? `${unique("", "Papelera")}/` : "";
  for (const folder of folders) dirOf(folder.id);
  for (const note of notes) {
    const dir = note.trashed_at ? trash : dirOf(note.folder_id);
    const up = "../".repeat(dir.split("/").length - 1);
    const body = note.body.replace(/(!\[[^\]]*\]\()(images\/[\w-]+\.jpg)/g, (_, start, src) => {
      images.add(src);
      return start + up + src;
    });
    files.set(unique(dir, fileName(label(note)), ".md"), `${note.title.trim() ? `# ${note.title.trim()}\n\n` : ""}${body}\n`);
  }
  return { files, images };
}
