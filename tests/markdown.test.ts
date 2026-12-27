import assert from "node:assert/strict";
import { test } from "node:test";
import { MarkdownManager } from "@tiptap/markdown";
import { extensions, MARKED, survivesEditor } from "../src/markdown.ts";

const manager = new MarkdownManager({ markedOptions: MARKED, extensions });

test("text typed in the editor comes back as the same text", () => {
  for (const text of [
    "# no es título", "#", "- guion", "+ más", "-", "1. uno", "12) doce", "---", "===", "~~~", "| a | b |", "|---|---|",
    "a * b * c", "<b>x</b>", "[x](y)", "a_b_ c", "`c`", "\\", "&amp;", "- [ ] falsa", "> x", "5 < 6", "2026. fin", "3.5 kg", "-5 grados", "#etiqueta",
  ]) {
    for (const lines of [[text], ["antes", text], [text, text]]) {
      const content = lines.flatMap((line, i) => [...(i ? [{ type: "hardBreak" }] : []), { type: "text", text: line }]);
      const back = manager.parse(manager.serialize({ type: "doc", content: [{ type: "paragraph", content }] }));
      const read = back.content!.map((n) => [n.type, (n.content ?? []).map((c) => (c.type === "hardBreak" ? "\n" : c.text)).join("")]);
      assert.deepEqual(read, [["paragraph", lines.join("\n")]]);
    }
  }
});

test("saving a note twice does not change it further", () => {
  for (const markdown of [
    "una\ndos\n\ntres", "# A\n\n### B", "- a\n  - b\n- c", "5. a\n6. b", "- [ ] a\n- [x] b\n  - [ ] c", "ver [x](https://a.co)",
    "![alt](images/a.jpg)\n\nfin", "```js\nlet a = \"<b>\"\n```", "| a | b |\n| --- | --- |\n| 1 | 2 |", "> cita\n> dos",
  ]) {
    const once = manager.serialize(manager.parse(markdown));
    assert.equal(manager.serialize(manager.parse(once)), once);
    assert.ok(survivesEditor(markdown), markdown);
  }
});

test("notes the editor cannot hold are detected", () => {
  assert.equal(survivesEditor("hola\n\n[ref]: https://a.co"), false);
});

test("a table comes back with the same text in every cell", () => {
  const text = (value: string, ...marks: string[]) => ({ type: "text", text: value, ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}) });
  const br = { type: "hardBreak" };
  const cell = (type: string, content: object[], align?: string) => ({ type, attrs: align ? { align } : {}, content: [{ type: "paragraph", content }] });
  const read = (doc: object) => JSON.stringify(doc, (key, value) => (key === "attrs" ? (value.align ? value : undefined) : value));
  for (const inside of [
    [text("a|b")], [text("a|b", "code")], [text("\\|")], [text("a\\")], [text("x"), br, text("y | z")], [text("x"), br, br, text("- y")], [text("| --- |")], [text("<br>")],
    [text("1. a")], [text("# a")], [text("n", "bold"), text(" | "), text("k", "italic")], [text("a||b`c")], [text("&amp;")], [text("`")], [text("\\", "code")], [],
  ]) {
    const doc = { type: "doc", content: [{ type: "table", content: [
      { type: "tableRow", content: [cell("tableHeader", [text("h")], "right"), cell("tableHeader", inside)] },
      { type: "tableRow", content: [cell("tableCell", inside, "right"), cell("tableCell", [text("z")])] },
    ] }] };
    const markdown = manager.serialize(doc);
    assert.equal(read(manager.parse(markdown)), read(doc), markdown);
    assert.ok(survivesEditor(markdown), markdown);
  }
});

test("a table without header stays without it, and a new empty one keeps its header", () => {
  const rows = (markdown: string) => manager.parse(markdown).content![0].content!.map((r) => r.content![0].type);
  assert.deepEqual(rows("|  |  |\n| --- | --- |\n| 1 | 2 |"), ["tableCell"]);
  assert.deepEqual(rows("|  |  |\n| --- | --- |\n|  |  |"), ["tableHeader", "tableCell"]);
  const markdown = manager.serialize(manager.parse("|  |  |\n| --- | --- |\n| 1 | 2 |"));
  assert.equal(manager.serialize(manager.parse(markdown)), markdown);
});
