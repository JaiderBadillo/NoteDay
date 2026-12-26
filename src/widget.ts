import "./theme.ts";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { addDays, dayOf, longDay, type Snapshot } from "./agenda.ts";
import type { Tick } from "./native.ts";

const $ = (id: string) => document.getElementById(id)!;
let days: Snapshot["days"] = {};

function draw() {
  const today = dayOf(new Date());
  const items = days[today] ?? [];
  const left = items.filter((i) => !i.done).length;
  $("today").textContent = `Hoy, ${longDay(today, today).toLowerCase()}`;
  $("left").textContent = !items.length ? "" : !left ? "Todo listo" : left === 1 ? "Queda 1" : `Quedan ${left}`;
  $("now").replaceChildren(
    ...items.map((item) => {
      const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: item.done });
      box.addEventListener("change", () => {
        item.done = box.checked;
        void emitTo("main", "widget-tick", { id: item.id, day: item.day, done: item.done } satisfies Tick);
        draw();
      });
      const label = document.createElement("label");
      label.className = `c${item.color < 0 ? "" : item.color}`;
      const title = Object.assign(document.createElement("span"), { textContent: item.title, className: item.done ? "done" : "" });
      label.append(box, title, Object.assign(document.createElement("small"), { textContent: item.time }));
      return label;
    }),
    ...(items.length ? [] : [Object.assign(document.createElement("p"), { textContent: "No tienes nada para hoy." })]),
  );
  const tomorrow = days[addDays(today, 1)] ?? [];
  $("next").hidden = !tomorrow.length;
  $("next").querySelector("div")!.replaceChildren(
    ...tomorrow.map((item) => {
      const line = document.createElement("p");
      line.append(Object.assign(document.createElement("span"), { textContent: item.title }), Object.assign(document.createElement("small"), { textContent: item.time }));
      return line;
    }),
  );
}

$("hide").addEventListener("click", () => getCurrentWindow().hide());
$("create").addEventListener("click", () => emitTo("main", "widget-create"));
await listen<Snapshot>("agenda", ({ payload }) => {
  days = payload.days;
  draw();
});
await emitTo("main", "widget-ready");
draw();
// Midnight.
setInterval(() => $("today").textContent?.endsWith(` ${new Date().getDate()}`) || draw(), 30_000);
