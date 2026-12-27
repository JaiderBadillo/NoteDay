import "./theme.ts";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { addDays, dayOf, longDay, SPANS, widgetGroups, type Snapshot, type SnapshotItem, type Span } from "./agenda.ts";
import { $, el, fill, pressed } from "./dom.ts";
import type { Tick } from "./native.ts";

const SPAN = "widget-span";
let days: Snapshot["days"] = {};
let span = (localStorage.getItem(SPAN) ?? "hoy") as Span;
let drawn = "";

function row(item: SnapshotItem) {
  const box = el("input", {
    type: "checkbox", checked: item.done, key: `${item.id} ${item.day}`,
    onchange: () => {
      void emitTo("main", "widget-tick", { id: item.id, day: item.day, done: box.checked } satisfies Tick);
      // The item drawn may be a copy.
      for (const i of Object.values(days).flat()) if (i.id === item.id && i.day === item.day) [i.done, i.on] = [box.checked, box.checked ? dayOf(new Date()) : null];
      draw();
    },
  });
  return el("label", { className: `c${item.color < 0 ? "" : item.color}` }, box, el("span", { className: item.done ? "done" : "" }, item.title), el("small", {}, item.time));
}

function draw() {
  const today = (drawn = dayOf(new Date()));
  const groups = widgetGroups(days, span, today);
  const items = groups.flatMap((g) => g.items);
  const left = items.filter((i) => !i.done).length;
  $("today").textContent = `Hoy, ${longDay(today, today).toLowerCase()}`;
  $("left").textContent = !items.length ? "" : !left ? "Todo listo" : left === 1 ? "Queda 1" : `Quedan ${left}`;
  fill($("spans"), ...SPANS.map(([id, name]) => pressed(el("button", { key: id, onclick: () => { localStorage.setItem(SPAN, (span = id)); draw(); $("list").scrollTop = 0; } }, name), id === span)));
  // Today alone needs no heading, unless something overdue comes first.
  const plain = span === "hoy" && groups.length === 1 && groups[0].name === "Hoy";
  fill($("now"), ...groups.map((g) => el("section", {}, ...(plain ? [] : [el("h2", {}, g.name)]), ...g.items.map(row))), ...(items.length ? [] : [el("p", {}, SPANS.find(([id]) => id === span)![2])]));
  const tomorrow = span === "hoy" ? days[addDays(today, 1)] ?? [] : [];
  $("next").hidden = !tomorrow.length;
  $("next").querySelector("div")!.replaceChildren(...tomorrow.map((item) => el("p", {}, el("span", {}, item.title), el("small", {}, item.time))));
}

$("hide").addEventListener("click", () => getCurrentWindow().hide());
$("open").addEventListener("click", () => emitTo("main", "widget-open", "tareas"));
$("create").addEventListener("click", () => emitTo("main", "widget-open", "nueva"));
$("money").addEventListener("click", () => emitTo("main", "widget-open", "dinero"));
// A click between the tasks also opens the app.
$("list").addEventListener("click", (event) => {
  if (!(event.target as Element).closest("label")) void emitTo("main", "widget-open", "tareas");
});
await listen<Snapshot>("agenda", ({ payload }) => {
  days = payload.days;
  draw();
});
await emitTo("main", "widget-ready");
draw();
// Midnight.
setInterval(() => drawn === dayOf(new Date()) || draw(), 30_000);
