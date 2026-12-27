import { onBackButtonPress } from "@tauri-apps/api/app";
import { ask } from "./ask.ts";
import { fail } from "./dom.ts";
import { isAndroid } from "./platform.ts";

// Going back closes one thing at a time, the one on top. What is open is read from the page itself, so
// every dialog and every list of options is covered without registering it. Anything else is a layer here.

/** Closes what it is in charge of, or answers false if that is not open. The first one added is asked first. */
type Layer = () => boolean;
const layers: Layer[] = [];
export const onBack = (layer: Layer) => void layers.push(layer);

/** A second press this soon is the same one, not another step. */
const SAME_PRESS_MS = 200;
let last = -Infinity;

const lists = (where: ParentNode) => [...where.querySelectorAll<HTMLDetailsElement>("details.picker[open]")];

/** Closes the list of options or the dialog on top. */
function closeTop(): boolean {
  const dialog = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")].pop();
  const list = lists(dialog ?? document).pop();
  if (list) {
    list.open = false;
    list.querySelector("summary")!.focus();
  } else if (dialog) void leaveDialog(dialog).catch(fail);
  return Boolean(list ?? dialog);
}

async function leaveDialog(dialog: HTMLDialogElement) {
  const unsaved = dialog.dataset.start !== undefined && dialog.dataset.start !== contents(dialog);
  if (unsaved && !(await ask({ title: dialog.dataset.discard ?? "¿Descartar lo que escribiste?", actions: [{ value: "ok", label: "Descartar" }], cancel: "Seguir editando" }))) return;
  dialog.close("");
}

/** What a form says now, to know later if someone changed it. */
function contents(dialog: HTMLElement): string {
  const all = [...dialog.querySelectorAll<HTMLElement>("input, select, textarea, [aria-pressed]")];
  return JSON.stringify(all.map((n) => (n instanceof HTMLInputElement && n.type === "checkbox" ? n.checked : "value" in n && !n.ariaPressed ? n.value : `${n.textContent} ${n.ariaPressed}`)));
}
// `ask` announces its dialogs. The ones with nothing to accept apply their changes at once.
document.addEventListener("dialog-open", (event) => {
  const dialog = event.target as HTMLDialogElement;
  if (dialog.querySelector("button[value]")) dialog.dataset.start = contents(dialog);
});
document.addEventListener("dialog-leave", (event) => void leaveDialog(event.target as HTMLDialogElement).catch(fail));

function goBack(): boolean {
  if (performance.now() - last < SAME_PRESS_MS) return true;
  last = performance.now();
  return closeTop() || layers.some((layer) => layer());
}

document.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  // Escape only closes what is on top of the page; the back key also goes to the screen before.
  if (event.key === "Escape" ? closeTop() : event.key === "BrowserBack" && goBack()) event.preventDefault();
});

/** MainActivity.kt */
const android = (window as { AndroidBack?: { leave(): void } }).AndroidBack;
if (isAndroid) void onBackButtonPress(() => void (goBack() || android?.leave())).catch(fail);
