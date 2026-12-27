import { Extension, type Extensions, type JSONContent } from "@tiptap/core";
import { Image } from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Paragraph } from "@tiptap/extension-paragraph";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { MarkdownManager } from "@tiptap/markdown";
import { StarterKit } from "@tiptap/starter-kit";

/** How a note refers to its images. The export uses the same folder name. */
export const IMAGE = /^images\/[\w-]+\.jpg$/;

/** Text that starts a line like Markdown would come back as a heading, list or rule. */
export function escapeLineStarts(text: string): string {
  return text.replace(/^([ \t]*)(?:(\d+)(?=[.)](?:\s|$))|(?=#{1,6}(?:\s|$)|[-+](?:\s|$)|-{2,}|={1,}\s*$|~{3,}|\|))/gm, (_, space, number) =>
    number ? `${space}${number}\\` : `${space}\\`,
  );
}

const SafeParagraph = Paragraph.extend({
  renderMarkdown(node, helpers, context) {
    return escapeLineStarts(Paragraph.config.renderMarkdown!.call(this as never, node, helpers, context));
  },
});

/** The only way that a Markdown table has to break a line inside a cell. */
const BreakTag = Extension.create({
  name: "breakTag",
  markdownTokenizer: {
    name: "br",
    level: "inline",
    start: (text: string) => text.search(/<br/i),
    tokenize(text: string) {
      const raw = /^<br\s*\/?>/i.exec(text)?.[0];
      return raw ? { type: "br", raw } : undefined;
    },
  },
});

const isEmpty = (row?: JSONContent) => !row?.content?.some((cell) => cell.content?.some((p) => p.content?.length));

const NoteTable = Table.extend({
  // The wrapper scrolls a wide table sideways. No style attributes: the content policy blocks them.
  addNodeView: () => null,
  renderHTML: () => ["div", { class: "table" }, ["table", ["tbody", 0]]],
  parseMarkdown(token, helpers) {
    const table = Table.config.parseMarkdown!.call(this as never, token, helpers) as JSONContent;
    // Markdown always writes a header; an empty one over text is how a table without header is saved.
    if (isEmpty(table.content?.[0]) && !table.content!.slice(1).every(isEmpty)) table.content!.shift();
    return table;
  },
});

/** Only what a Markdown table can hold: text, with its column's alignment. */
const asCell = (cell: typeof TableCell) =>
  cell.extend({
    content: "paragraph+",
    addAttributes() {
      const { align } = this.parent!() as Record<string, object>;
      return { colspan: { default: 1, parseHTML: () => 1 }, rowspan: { default: 1, parseHTML: () => 1 }, colwidth: { default: null, parseHTML: () => null }, align: { ...align, renderHTML: (attrs: { align?: string }) => (attrs.align ? { align: attrs.align } : {}) } };
    },
  });

export const MARKED = { gfm: true, breaks: true };

export const extensions: Extensions = [
  // Markdown has no underline.
  StarterKit.configure({ paragraph: false, underline: false, link: { openOnClick: false, defaultProtocol: "https" } }),
  SafeParagraph,
  TaskList,
  TaskItem.configure({ nested: true }),
  BreakTag,
  NoteTable,
  TableRow,
  asCell(TableHeader as never),
  asCell(TableCell),
  Image.configure({ inline: false }),
];

const manager = new MarkdownManager({ markedOptions: MARKED, extensions });

const letters = (text: string) => text.replace(/&(?:amp|lt|gt|quot|nbsp|#39);|<br\s*\/?>/gi, "").match(/[\p{L}\p{N}]/gu) ?? [];

/** False when the rich editor would drop text from this note; it is then edited as plain text. */
export function survivesEditor(markdown: string): boolean {
  const after = letters(manager.serialize(manager.parse(markdown)));
  let i = 0;
  for (const letter of letters(markdown)) {
    while (i < after.length && after[i] !== letter) i++;
    if (i++ >= after.length) return false;
  }
  return true;
}
