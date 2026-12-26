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
