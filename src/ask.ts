export interface Field {
  name: string;
  label: string;
  value?: string;
  options?: { value: string; label: string }[];
}

/** Shows a dialog; resolves to the chosen action and the field values, or undefined if cancelled. */
export function ask(options: {
  title: string;
  text?: string;
  fields?: Field[];
  /** Controls of the caller's own, which it reads itself. */
  content?: HTMLElement;
  cancel?: string;
  /** Cancelling asks first when there is something to lose, like going back does. */
  careful?: boolean;
  actions: { value: string; label: string }[];
}): Promise<{ action: string; values: Record<string, string> } | undefined> {
  const dialog = document.createElement("dialog");
  const form = document.createElement("form");
  form.method = "dialog";
  const title = document.createElement("h2");
  title.textContent = options.title;
  dialog.setAttribute("aria-label", options.title);
  form.append(title);
  if (options.text) {
    const text = document.createElement("p");
    text.textContent = options.text;
    form.append(text);
  }
  for (const field of options.fields ?? []) {
    const label = document.createElement("label");
    const input = document.createElement(field.options ? "select" : "input");
    input.name = field.name;
    if (input instanceof HTMLSelectElement) input.append(...field.options!.map((o) => new Option(o.label, o.value)));
    else input.required = true;
    input.value = field.value ?? "";
    label.append(field.label, input);
    form.append(label);
  }
  if (options.content) form.append(options.content);
  const buttons = document.createElement("div");
  buttons.className = options.actions.length > 2 ? "menu" : "row";
  buttons.append(
    ...options.actions.map(({ value, label }, i) => {
      const button = Object.assign(document.createElement("button"), { value, textContent: label });
      button.className = options.actions.length > 2 || i ? "outlined" : "primary";
      return button;
    }),
    Object.assign(document.createElement("button"), { type: "button", textContent: options.cancel ?? "Cancelar", className: options.actions.length ? "outlined" : "primary", onclick: () => (options.careful ? dialog.dispatchEvent(new Event("dialog-leave", { bubbles: true })) : dialog.close("")) }),
  );
  form.append(buttons);
  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();
  dialog.dispatchEvent(new Event("dialog-open", { bubbles: true }));
  return new Promise((resolve) =>
    dialog.addEventListener("close", () => {
      dialog.remove();
      const values = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v).trim()]));
      resolve(dialog.returnValue ? { action: dialog.returnValue, values } : undefined);
    }),
  );
}
