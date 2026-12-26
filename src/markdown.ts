import type { Extensions } from "@tiptap/core";
import { Image } from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Paragraph } from "@tiptap/extension-paragraph";
import { TableKit } from "@tiptap/extension-table";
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

export const MARKED = { gfm: true, breaks: true };

export const extensions: Extensions = [
  // Markdown has no underline.
  StarterKit.configure({ paragraph: false, underline: false, link: { openOnClick: false, defaultProtocol: "https" } }),
  SafeParagraph,
  TaskList,
  TaskItem.configure({ nested: true }),
  TableKit,
  Image.configure({ inline: false }),
];

const manager = new MarkdownManager({ markedOptions: MARKED, extensions });

const letters = (text: string) => text.replace(/&(?:amp|lt|gt|quot|nbsp|#39);/g, "").match(/[\p{L}\p{N}]/gu) ?? [];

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
