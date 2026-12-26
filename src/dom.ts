export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const icon = (path: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const MORE = icon("M5 12h.01M12 12h.01M19 12h.01");

export const COLORS = ["Ámbar", "Azul", "Verde", "Rosa", "Violeta", "Naranja", "Celeste"];
/** One that no other has yet, if there is any left. */
export function freeColor(used: { color: number }[]) {
  const free = COLORS.findIndex((_, i) => !used.some((c) => c.color === i));
  return free < 0 ? used.length % COLORS.length : free;
}

export function status(text: string) {
  $("status").textContent = text;
}

export function fail(error: unknown) {
  console.error(error);
  status(`Error: ${error instanceof Error ? error.message : String(error)}`);
}

/** Runs a button's work and shows what went wrong. */
export const run = (work: () => unknown) => async () => {
  try {
    await work();
  } catch (error) {
    fail(error);
  }
};

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> & { key?: string } = {}, ...children: (Node | string)[]) {
  const { key, ...rest } = props;
  const node = document.createElement(tag);
  Object.assign(node, rest);
  if (key) node.dataset.key = key;
  if (tag === "button" && !props.type) (node as HTMLButtonElement).type = "button";
  node.append(...children);
  return node;
}

/** Replaces the children and keeps the keyboard focus on the same control. */
export function fill(parent: HTMLElement, ...children: (Node | string)[]) {
  const key = parent.contains(document.activeElement) && (document.activeElement as HTMLElement).dataset.key;
  parent.replaceChildren(...children);
  if (key) [...parent.querySelectorAll<HTMLElement>("[data-key]")].find((n) => n.dataset.key === key)?.focus();
}

export const pressed = <T extends HTMLElement>(node: T, on: boolean) => {
  node.setAttribute("aria-pressed", String(on));
  return node;
};
export const labelled = <T extends HTMLElement>(node: T, label: string) => {
  node.setAttribute("aria-label", label);
  return node;
};
export const more = (label: string, key: string, work: () => unknown) => labelled(el("button", { className: "more", innerHTML: MORE, onclick: run(work), key }), label);
