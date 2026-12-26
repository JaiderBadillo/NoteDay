import { Editor } from "@tiptap/core";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ask } from "./ask.ts";
import { extensions, IMAGE, MARKED, survivesEditor } from "./markdown.ts";

interface Options {
  body: string;
  editable: boolean;
  onChange(): void;
  loadImage(src: string): Promise<string | undefined>;
  onImages(files: File[], position?: number): void;
}

export interface NoteEditor {
  markdown(): string;
  insertImage(src: string, position?: number): void;
  focus(): void;
  destroy(): void;
}

const TOOLS: [string, string, (e: Editor) => unknown, (e: Editor) => boolean][] = [
  ["Título", "M6 5v14M18 5v14M6 12h12", (e) => e.chain().focus().toggleHeading({ level: 2 }).run(), (e) => e.isActive("heading")],
  ["Negrita", "M7 5h6a3.500 3.500 0 0 1 0 7H7zM7 12h7a3.500 3.500 0 0 1 0 7H7z", (e) => e.chain().focus().toggleBold().run(), (e) => e.isActive("bold")],
  ["Lista", "M9 6h11M9 12h11M9 18h11M4.500 6h.01M4.500 12h.01M4.500 18h.01", (e) => e.chain().focus().toggleBulletList().run(), (e) => e.isActive("bulletList")],
  ["Lista numerada", "M10 6h10M10 12h10M10 18h10M4 4.500l1.500-1V9M3.500 14.500c2-2 3.500 0 2 1.500l-2 2.500h3", (e) => e.chain().focus().toggleOrderedList().run(), (e) => e.isActive("orderedList")],
  ["Casillas", "M4 5h6v6H4zM5.500 17l1.500 1.500L10 15.500M14 8h6M14 17h6", (e) => e.chain().focus().toggleTaskList().run(), (e) => e.isActive("taskList")],
  ["Enlace", "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1", (e) => editLink(e), (e) => e.isActive("link")],
];

const isWeb = (url: string) => /^(https?|mailto|tel):/i.test(url);

async function editLink(editor: Editor) {
  const current: string = editor.getAttributes("link").href ?? "";
  const answer = await ask({
    title: "Enlace",
    fields: [{ name: "url", label: "Dirección", value: current || "https://" }],
    actions: [{ value: "save", label: "Guardar" }, ...(current ? [{ value: "open", label: "Abrir" }, { value: "remove", label: "Quitar enlace" }] : [])],
  });
  if (!answer || editor.isDestroyed) return;
  const typed = answer.values.url;
  const url = isWeb(typed) ? typed : `https://${typed}`;
  const chain = editor.chain().focus().extendMarkRange("link");
  if (answer.action === "open") await openUrl(url);
  else if (answer.action === "remove") chain.unsetLink().run();
  else if (current || !editor.state.selection.empty) chain.setLink({ href: url }).run();
  else chain.insertContent({ type: "text", text: url, marks: [{ type: "link", attrs: { href: url } }] }).run();
}

export function createEditor(element: HTMLElement, tools: HTMLElement, options: Options): NoteEditor {
  tools.replaceChildren();
  element.replaceChildren();
  return survivesEditor(options.body) ? richEditor(element, tools, options) : plainEditor(element, options);
}

/** For notes with Markdown that the rich editor would lose. */
function plainEditor(element: HTMLElement, options: Options): NoteEditor {
  const area = document.createElement("textarea");
  area.value = options.body;
  area.readOnly = !options.editable;
  area.setAttribute("aria-label", "Contenido de la nota");
  area.addEventListener("input", options.onChange);
  element.append(area);
  return {
    markdown: () => area.value,
    insertImage(src) {
      area.setRangeText(`\n\n![](${src})\n\n`, area.selectionEnd, area.selectionEnd, "end");
      options.onChange();
    },
    focus: () => area.focus(),
    destroy: () => element.replaceChildren(),
  };
}

function richEditor(element: HTMLElement, tools: HTMLElement, options: Options): NoteEditor {
  const images = (list?: FileList | null) => [...(list ?? [])].filter((f) => f.type.startsWith("image/"));
  const editor = new Editor({
    element,
    editable: options.editable,
    injectCSS: false, // The content policy blocks it; styles.css has the rules.
    extensions: [
      ...extensions.map((extension) =>
        extension.name !== "image"
          ? extension
          : extension.extend({
              // Pasted pages bring images from the network, which the app does not load.
              parseHTML: () => [{ tag: "img[src]", getAttrs: (img: HTMLElement) => (IMAGE.test(img.getAttribute("src")!) ? null : false) }],
              addNodeView: () => ({ node }: { node: { attrs: Record<string, string> } }) => imageView(node.attrs, options.loadImage),
            } as never),
      ),
      Markdown.configure({ markedOptions: MARKED }),
      Placeholder.configure({ placeholder: "Escribe aquí" }),
    ],
    content: options.body,
    contentType: "markdown",
    editorProps: {
      attributes: { "aria-label": "Contenido de la nota", role: "textbox", "aria-multiline": "true" },
      handlePaste(_view, event) {
        const files = images(event.clipboardData?.files);
        // Office programs add a picture of the copied text; the text is what matters.
        if (!files.length || event.clipboardData?.getData("text/plain")) return false;
        options.onImages(files);
        return true;
      },
      handleDrop(view, event) {
        const files = images(event.dataTransfer?.files);
        if (!files.length) return false;
        options.onImages(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
        return true;
      },
      handleClick(_view, _pos, event) {
        const href = (event.target as HTMLElement).closest("a")?.getAttribute("href");
        if (!href || !event.ctrlKey || !isWeb(href)) return false;
        void openUrl(href);
        return true;
      },
    },
    onUpdate: options.onChange,
  });

  if (options.editable) {
    const buttons = TOOLS.map(([name, path, run, active]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.title = name;
      button.setAttribute("aria-label", name);
      button.innerHTML = `<svg viewBox="0 0 24 24"><path d="${path}"/></svg>`;
      // Keeps the selection, and the keyboard open on a phone.
      button.addEventListener("pointerdown", (event) => event.preventDefault());
      button.addEventListener("click", () => run(editor));
      return { button, active };
    });
    const paint = () => buttons.forEach(({ button, active }) => button.setAttribute("aria-pressed", String(active(editor))));
    editor.on("transaction", paint);
    paint();
    tools.append(...buttons.map(({ button }) => button));
  }

  return {
    // The editor always ends with an empty line to click on.
    markdown: () => editor.getMarkdown().replace(/\n+$/, ""),
    insertImage(src, position) {
      const at = Math.min(position ?? editor.state.selection.to, editor.state.doc.content.size);
      editor.chain().insertContentAt(at, { type: "image", attrs: { src } }).focus().run();
    },
    focus: () => editor.commands.focus(),
    destroy: () => editor.destroy(),
  };
}

function imageView(attrs: Record<string, string>, load: Options["loadImage"]) {
  const dom = document.createElement("figure");
  const image = document.createElement("img");
  image.alt = attrs.alt ?? "";
  const missing = (text: string) => dom.replaceChildren(Object.assign(document.createElement("span"), { textContent: text }));
  if (!IMAGE.test(attrs.src)) missing(`Imagen de internet: ${attrs.src}`);
  else
    load(attrs.src).then(
      (url) => {
        if (!url) return missing("Esta imagen aún no está en este dispositivo.");
        image.src = url;
        dom.replaceChildren(image);
      },
      () => missing("Esta imagen se descargará cuando haya conexión."),
    );
  return { dom };
}
