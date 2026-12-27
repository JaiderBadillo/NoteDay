import { ask } from "./ask.ts";
import { el, icon, labelled } from "./dom.ts";
import { finishStroke, hasInk, INKS, MAX_POINTS, paint, paintStroke, SIZES, type Drawing, type Stroke } from "./drawing.ts";

const DRAFT = "drawing-draft";

/** One choice among several. Not buttons with a state: choosing a pen is not a change to save. */
function choice(name: string, label: string, options: (readonly [string, Node | string])[], checked: number, onChange: (i: number) => void) {
  const items = options.map(([text, content], i) => el("label", { title: text }, labelled(el("input", { type: "radio", name, value: String(i), checked: i === checked, onchange: () => onChange(i) }), text), content));
  return labelled(el("div", { className: `choice ${name}`, role: "radiogroup" }, ...items), label);
}

/** The place to draw or sign. `key` says what is being drawn, to recover it if the phone closes the app. */
export async function draw(key: string, before?: Drawing): Promise<Drawing | "remove" | undefined> {
  const draft = readDraft(key);
  const start = draft ?? before;
  const original = before?.strokes ?? [];
  let strokes: Stroke[] = [...(start?.strokes ?? [])];
  const undone: Stroke[] = [];
  let [paperWidth, paperHeight, signature] = [start?.width ?? 0, start?.height ?? 0, start?.signature ?? false];
  let [erasing, color, size] = [false, 0, 1];
  let scale = 1;
  let live: { id: number; type: string; stroke: Stroke } | undefined;
  let penSeen = false;

  const canvas = el("canvas", { tabIndex: 0 });
  canvas.setAttribute("role", "img");
  const line = el("div", { className: "line" });
  const paper = el("div", { className: "paper" }, canvas, line);
  const stage = el("div", { className: "stage" }, paper);
  // What tells the way back that there is something to lose.
  const changed = el("input", { type: "hidden", name: "changed" });
  const context = canvas.getContext("2d")!;
  const ink = () => getComputedStyle(canvas).color;
  const tool = (name: string, path: string, onclick: () => void) => labelled(el("button", { className: "outlined icon", title: name, innerHTML: icon(path), onclick }), name);

  const undo = tool("Deshacer", "M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3", () => {
    const last = strokes.pop();
    if (last) undone.push(last);
    update();
  });
  const redo = tool("Rehacer", "M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3", () => {
    const next = undone.pop();
    if (next) strokes.push(next);
    update();
  });
  const clear = tool("Borrar todo", "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13", () => add({ color: 0, size: 0, points: [], kind: "clear" }));
  const note = el("p", { className: "drawing-note" });
  note.setAttribute("role", "status");
  if (draft) note.textContent = "Recuperamos el dibujo que no alcanzaste a guardar.";

  const content = el(
    "div",
    { className: "draw" },
    el(
      "div",
      { className: "draw-tools" },
      choice("mode", "Qué vas a hacer", [["Dibujo", "Dibujo"], ["Firma", "Firma"]], signature ? 1 : 0, (i) => {
        signature = Boolean(i);
        layout();
      }),
      choice("tool", "Herramienta", [["Lápiz", "Lápiz"], ["Borrador", "Borrador"]], 0, (i) => (erasing = Boolean(i))),
      choice("pen-size", "Grosor", SIZES.map(([name, width]) => [name, el("i", { className: `dot s${width}` })] as const), 1, (i) => (size = i)),
      el("div", { className: "row" }, undo, redo, clear),
      choice("pen-color", "Color", INKS.map(([name], i) => [name, el("i", { className: `ink i${i}` })] as const), 0, (i) => (color = i)),
    ),
    stage,
    note,
    changed,
  );

  const answered = ask({ title: before ? "Editar dibujo" : "Dibujar o firmar", content, careful: true, actions: [{ value: "save", label: "Guardar" }, ...(before ? [{ value: "remove", label: "Quitar de la nota" }] : [])] });
  const dialog = content.closest("dialog")!;
  dialog.classList.add("drawing-panel");
  dialog.dataset.discard = "¿Descartar lo que dibujaste?";
  const save = dialog.querySelector<HTMLButtonElement>('button[value="save"]')!;

  function redraw() {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalCompositeOperation = "source-over";
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.setTransform(canvas.width / paperWidth, 0, 0, canvas.height / paperHeight, 0, 0);
    paint(context, strokes, ink());
  }

  function layout() {
    const [width, height] = [stage.clientWidth, stage.clientHeight];
    if (!width || !height) return;
    // The paper takes the size of the screen until something is on it; later it keeps its shape.
    if (!strokes.length && !undone.length) [paperWidth, paperHeight] = [width, signature ? Math.min(height, Math.round(width / 2)) : height];
    scale = Math.min(width / paperWidth, height / paperHeight);
    paper.style.width = `${paperWidth * scale}px`;
    paper.style.height = `${paperHeight * scale}px`;
    canvas.width = Math.round(paperWidth * scale * devicePixelRatio);
    canvas.height = Math.round(paperHeight * scale * devicePixelRatio);
    line.hidden = !signature;
    canvas.setAttribute("aria-label", signature ? "Área para firmar con el dedo, el mouse o un lápiz" : "Área para dibujar con el dedo, el mouse o un lápiz");
    redraw();
  }

  function state() {
    undo.disabled = !strokes.length;
    redo.disabled = !undone.length;
    save.disabled = clear.disabled = !hasInk(strokes);
    changed.value = strokes.length !== original.length || strokes.some((s, i) => s !== original[i]) ? "1" : "";
  }

  function update() {
    redraw();
    state();
  }

  function add(stroke: Stroke) {
    strokes.push(stroke);
    undone.length = 0;
    update();
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 && event.button !== 5) return;
    event.preventDefault();
    penSeen ||= event.pointerType === "pen";
    // With a stylus in use, fingers and the palm rest on the screen without drawing.
    if (penSeen && event.pointerType === "touch") return;
    if (live) {
      if (event.pointerType !== "pen" || live.type === "pen") return;
      live = undefined;
      redraw();
    }
    if (strokes.reduce((sum, s) => sum + s.points.length / 3, 0) > MAX_POINTS) {
      note.textContent = "Este dibujo ya está lleno. Guárdalo y sigue en otro.";
      return;
    }
    note.textContent = "";
    canvas.setPointerCapture(event.pointerId);
    // The other end of many styluses is a rubber.
    const rub = erasing || event.button === 5;
    live = { id: event.pointerId, type: event.pointerType, stroke: { color, size: SIZES[size][1], points: [], ...(rub ? { kind: "erase" as const } : {}) } };
    extend(event);
  });

  function extend(event: PointerEvent) {
    const { points } = live!.stroke;
    const { left, top } = canvas.getBoundingClientRect();
    const steps = event.getCoalescedEvents?.() ?? [];
    for (const step of steps.length ? steps : [event]) {
      const [x, y] = [(step.clientX - left) / scale, (step.clientY - top) / scale];
      const n = points.length;
      if (n && Math.hypot(x - points[n - 3], y - points[n - 2]) < 1) continue;
      // A mouse and a finger do not press; a stylus goes from half to one and a half times the size.
      // Lifted, it reports none, and the end keeps the thickness it had.
      points.push(x, y, step.pointerType !== "pen" ? 1 : step.pressure || !n ? 0.5 + step.pressure : points[n - 1]);
      paintStroke(context, live!.stroke, ink(), n / 3);
    }
  }

  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerId === live?.id) extend(event);
  });
  canvas.addEventListener("pointerup", (event) => {
    if (event.pointerId !== live?.id) return;
    // A fast stroke can end far from the last movement that was reported.
    extend(event);
    const { stroke } = live;
    live = undefined;
    finishStroke(context, stroke, ink());
    strokes.push(stroke);
    undone.length = 0;
    state();
  });
  canvas.addEventListener("pointercancel", (event) => {
    if (event.pointerId !== live?.id) return;
    // The system cancels a palm or its own gesture; from a stylus it is a real stroke.
    if (live.type === "pen") strokes.push(live.stroke);
    live = undefined;
    update();
  });
  dialog.addEventListener("keydown", (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    const button = { z: event.shiftKey ? redo : undo, y: redo }[event.key.toLowerCase()];
    if (!button) return;
    event.preventDefault();
    button.click();
  });

  const keep = () => {
    if (document.hidden && changed.value) writeDraft(key, { width: paperWidth, height: paperHeight, signature, strokes });
  };
  document.addEventListener("visibilitychange", keep);
  const resized = new ResizeObserver(layout);
  resized.observe(stage);
  layout();
  state();
  canvas.focus();

  const answer = await answered;
  resized.disconnect();
  document.removeEventListener("visibilitychange", keep);
  if (answer?.action !== "save") localStorage.removeItem(DRAFT);
  if (!answer) return;
  return answer.action === "remove" ? "remove" : { width: paperWidth, height: paperHeight, signature, strokes };
}

function readDraft(key: string): Drawing | undefined {
  const { [key]: drawing } = JSON.parse(localStorage.getItem(DRAFT) ?? "{}") as Record<string, Drawing>;
  return drawing;
}

export function writeDraft(key: string, drawing: Drawing) {
  try {
    localStorage.setItem(DRAFT, JSON.stringify({ [key]: drawing }));
  } catch (error) {
    // Too long for the browser's storage; it stays on screen.
    console.error(error);
  }
}

export const forgetDraft = () => localStorage.removeItem(DRAFT);
