import {
  addDays, byTime, dayNumber, dayOf, DAYS, itemsBetween, longDay, moment, monday, noticeFor, notices, reminders, repeatText, snapshot, taskGroups, timeText, undated, weekTitle,
  type Item, type Notice, type Plan, type View,
} from "./agenda.ts";
import { ask } from "./ask.ts";
import { $, COLORS, el, fail, fill, freeColor, icon, labelled, more, pressed, run } from "./dom.ts";
import { askToNotify, canNotify, pendingTicks, publish, setStartup, showTasksWindow, startsWithWindows } from "./native.ts";
import { showWaiting } from "./dinero.ts";
import { DEFAULT_SETTINGS, type Account, type Category, type Note, type Notebook, type Payments, type Routine, type Settings } from "./notebook.ts";
import { openNote } from "./notes.ts";
import { announced, dueDays, keyOf as paymentKey, knownDays } from "./payments.ts";
import { pesos } from "./money.ts";
import { isAndroid, phone } from "./platform.ts";

const LOOP = icon("M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3");
const VIEWS: [View, string][] = [["todas", "Todas"], ["hoy", "Hoy"], ["man", "Mañana"], ["sem", "Esta semana"], ["prox", "Próxima semana"], ["mes", "Este mes"]];
const EMPTY = { hoy: null, man: null, days: {}, payments: [] };
const NO_PAYMENTS: Payments = { list: [], done: {} };

export type Section = "notas" | "tareas" | "agenda" | "dinero";

let book: Notebook | undefined;
let changed = () => {};
let plan: Plan = { tasks: [], routines: [], routineDays: [] };
let payments = NO_PAYMENTS;
let accounts: Account[] = [];
let categories: Category[] = [];
let settings: Settings = DEFAULT_SETTINGS;
let today = dayOf(new Date());
let view: View = "todas";
let filter: string | null = null;
let day = today;
let summary: Omit<Notice, "at"> | undefined;
let drawn = "";

// --- Sections ---

export function go(section: Section) {
  document.body.dataset.section = section;
  for (const part of document.querySelectorAll<HTMLElement>("[data-in]")) part.hidden = part.dataset.in !== section;
  for (const button of document.querySelectorAll<HTMLElement>("nav [data-go]")) {
    if (button.dataset.go === section) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
}
for (const button of document.querySelectorAll<HTMLElement>("nav [data-go]")) button.addEventListener("click", () => go(button.dataset.go as Section));

let waiting: "tareas" | "nueva" | undefined;

/** Opens the tasks, or a new one, now or as soon as the account is open. */
export function showTasks(create: boolean) {
  waiting = create ? "nueva" : "tareas";
  if (!book) return;
  go("tareas");
  if (create) {
    if (phone.matches) void run(() => createPlan(today))();
    else quick.title.focus();
  }
  waiting = undefined;
}

// --- Data ---

export async function openAgenda(notebook: Notebook, onChanged: () => void) {
  book = notebook;
  changed = onChanged;
  view = "todas";
  filter = null;
  summary = undefined;
  go("notas");
  const shown = await refreshAgenda();
  if (book !== notebook) return;
  // Windows drops a notice whose time passed while the computer was off.
  const missed = !isAndroid && settings.notices && settings.windows && settings.today && Date.now() > moment(today, settings.today_at);
  const notice = missed && localStorage.getItem("summary-seen") !== today && noticeFor(plan.tasks, "hoy", today, announced(payments, today));
  if (notice && !shown.includes(notice.tag)) {
    summary = notice;
    draw();
    go("tareas");
  }
  if (waiting) showTasks(waiting === "nueva");
}

export async function closeAgenda() {
  if (!book) return;
  await refreshAgenda();
  book = undefined;
  plan = { tasks: [], routines: [], routineDays: [] };
  payments = NO_PAYMENTS;
  categories = [];
  settings = DEFAULT_SETTINGS;
  draw();
  await publish({ ...EMPTY, dark: isDark() }, [], [], []);
}

const isDark = () => document.documentElement.dataset.theme !== "dia";

let running: Promise<string[]> | undefined;
/** Reads everything again, redraws what changed, and updates the widget and the notices. Returns the notices already shown. */
export async function refreshAgenda(): Promise<string[]> {
  // One at a time, or two of them would apply the same ticks.
  while (running) await running.catch(() => {});
  running = readAll();
  try {
    return await running;
  } finally {
    running = undefined;
  }
}

async function readAll(): Promise<string[]> {
  const from = book;
  if (!from) return [];
  const ticks = pendingTicks();
  for (const tick of ticks) await setDone(from, tick, tick.done);
  const next: Plan = { tasks: await from.list("tasks"), routines: await from.list("routines"), routineDays: await from.routineDays() };
  const cats = (await from.list("categories")).sort((a, b) => a.name.localeCompare(b.name, "es"));
  const prefs = await from.settings();
  const now = new Date();
  const pays = await from.payments(knownDays(dayOf(now))), places = await from.list("accounts");
  if (from !== book) return [];
  if (dayOf(now) !== today) {
    if (day === today) day = dayOf(now);
    today = dayOf(now);
  }
  [plan, categories, settings, payments, accounts] = [next, cats, prefs, pays, places];
  if (!categories.some((c) => c.id === filter)) filter = null;
  const state = JSON.stringify([plan, categories, settings, payments, accounts, today]);
  if (state !== drawn) draw();
  drawn = state;
  paintNotices();
  if (ticks.length) changed();
  const on = Boolean(settings.notices && (isAndroid ? settings.android : settings.windows));
  const due = announced(payments, today);
  if (on && due.length) askOnce();
  const { shown } = await publish(
    { dark: isDark(), hoy: on && settings.today ? settings.today_at : null, man: on && settings.tomorrow ? settings.tomorrow_at : null, days: snapshot(plan, categories, today), payments: on ? due : [] },
    on ? notices(plan.tasks, settings, now, due) : [],
    on ? reminders(plan.tasks, settings, now, due) : [],
    ticks,
  );
  paintNotices();
  return shown;
}

async function edited() {
  await refreshAgenda();
  changed();
}

const setDone = (to: Notebook, item: { id: string; day: string | null }, done: boolean) => {
  const done_at = done ? new Date().toISOString() : null;
  return item.day ? to.editRoutineDay(item.id, item.day, { done_at }) : to.edit("tasks", item.id, { done_at });
};

/** Android only lets the app ask a couple of times, so it asks when a notice first makes sense. */
function askOnce() {
  if (!isAndroid || !settings.notices || !settings.android || canNotify() || localStorage.getItem("asked-to-notify")) return;
  localStorage.setItem("asked-to-notify", "1");
  askToNotify();
}

/** Ticking a payment records it in Dinero, today if it is still to come. */
async function togglePayment(item: Item) {
  const payment = payments.list.find((p) => p.id === item.id)!;
  if (item.done_at) await book!.undoPayment(payment, item.day!);
  else if (accounts.some((a) => a.id === payment.account_id && !a.archived_at)) await book!.recordPayment(payment, item.day!, { amount: payment.amount, day: item.day! < today ? item.day! : today });
  else openPayments();
}
function openPayments() {
  go("dinero");
  showWaiting();
}

async function toggle(item: Item) {
  await (item.payment ? togglePayment(item) : setDone(book!, item, !item.done_at));
  await edited();
}

// A new day, a change of time zone, or a tick in Android's widget while the app stayed open.
setInterval(() => void (document.hidden || refreshAgenda().catch(fail)), 30_000);
window.addEventListener("focus", () => void refreshAgenda().catch(fail));
document.addEventListener("visibilitychange", () => void (document.hidden || refreshAgenda().catch(fail)));
document.addEventListener("click", (event) => {
  if ((event.target as Element).closest("button.theme")) void refreshAgenda().catch(fail);
});
phone.addEventListener("change", () => draw());

// --- Forms ---

interface Draft {
  title: string;
  category_id: string | null;
  date: string | null;
  start_time: string | null;
  end_time: string | null;
  repeat: "" | Routine["repeat"];
  weekdays: number;
  ends_on: string | null;
}

/** The controls to create or edit a task or a routine. `short` leaves out times and repetition. */
function planFields(kind: "short" | "new" | "task" | "routine") {
  const wrap = (text: string, input: HTMLElement) => el("label", {}, text, input);
  const title = labelled(el("input", { required: true, maxLength: 300, placeholder: kind === "short" ? "¿Qué tienes pendiente?" : "¿Qué quieres planificar?", className: "wide" }), kind === "short" ? "Tarea nueva" : "Tarea o rutina");
  const category = labelled(el("select"), "Clasificación");
  const date = labelled(el("input", { type: "date" }), "Fecha");
  const start = el("input", { type: "time" }), end = el("input", { type: "time" });
  const repeat = labelled(el("select"), "Repetición");
  for (const [value, text] of [["", "No se repite"], ["daily", "Todos los días"], ["lv", "Lunes a viernes"], ["weekly", "Elegir días"], ["monthly", "Cada mes"]])
    if (value || kind !== "routine") repeat.append(new Option(text, value));
  const picks = DAYS.map((name) => labelled(el("input", { type: "checkbox" }), name));
  const week = el("fieldset", { className: "picks" }, ...picks.map((box, i) => el("label", {}, box, DAYS[i].slice(0, 3))));
  labelled(week, "Días de la semana");
  const until = el("input", { type: "date" });
  const untilLabel = wrap("Hasta", until);
  const dateLabel = wrap("Fecha", date);
  dateLabel.className = "whole";
  const check = () => {
    week.hidden = repeat.value !== "weekly";
    untilLabel.hidden = !repeat.value;
    until.min = date.value;
    end.setCustomValidity(!end.value ? "" : !start.value ? "Pon también la hora en que empieza." : end.value <= start.value ? "Tiene que terminar después de empezar." : "");
    picks[0].setCustomValidity(!week.hidden && !picks.some((p) => p.checked) ? "Elige al menos un día." : "");
    // A repetition needs a first day.
    date.required = Boolean(repeat.value);
  };
  const box = el("div", { className: "fields", oninput: check }, title, category);
  if (kind === "short") box.append(date);
  else box.append(...(kind === "routine" ? [] : [dateLabel]), wrap("De", start), wrap("a", end), ...(kind === "task" ? [] : [repeat, week, untilLabel]));

  const paintCategories = () => {
    const value = category.value;
    category.replaceChildren(new Option("Sin clasificación", ""), ...categories.map((c) => new Option(c.name, c.id)));
    category.value = categories.some((c) => c.id === value) ? value : "";
  };
  const set = (d: Partial<Draft>) => {
    paintCategories();
    if ("title" in d) title.value = d.title!;
    if ("category_id" in d) category.value = categories.some((c) => c.id === d.category_id) ? d.category_id! : "";
    if ("date" in d) date.value = d.date ?? "";
    if ("start_time" in d) start.value = d.start_time ?? "";
    if ("end_time" in d) end.value = d.end_time ?? "";
    if ("ends_on" in d) until.value = d.ends_on ?? "";
    if ("repeat" in d) {
      repeat.value = d.repeat === "weekly" && d.weekdays === 31 ? "lv" : d.repeat!;
      picks.forEach((p, i) => (p.checked = Boolean((d.weekdays ?? 0) & (1 << i))));
    }
    check();
  };
  const read = (): Draft => ({
    title: title.value.trim(),
    category_id: category.value || null,
    date: date.value || null,
    start_time: start.value || null,
    end_time: end.value || null,
    repeat: (repeat.value === "lv" ? "weekly" : repeat.value) as Draft["repeat"],
    weekdays: repeat.value === "lv" ? 31 : repeat.value === "weekly" ? picks.reduce((bits, p, i) => bits | (p.checked ? 1 << i : 0), 0) : 0,
    ends_on: until.value || null,
  });
  set({ repeat: kind === "routine" ? "daily" : "" });
  return { box, title, set, read, paintCategories };
}

async function save(d: Draft, note_id: string | null = null) {
  if (!d.title || !book) return;
  const { title, category_id, start_time, end_time } = d;
  if (d.repeat) await book.add("routines", { title, category_id, start_time, end_time, repeat: d.repeat, weekdays: d.weekdays, starts_on: d.date ?? today, ends_on: d.ends_on });
  else {
    await book.add("tasks", { title, category_id, start_time, end_time, due_date: d.date, note_id });
    if (d.date) askOnce();
  }
  await edited();
}

function inlineForm(id: string, kind: "short" | "new") {
  const fields = planFields(kind);
  const form = $<HTMLFormElement>(id);
  form.append(fields.box);
  fields.title.after(el("button", { type: "submit", className: "primary" }, kind === "short" ? "Crear tarea" : "Crear"));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void run(async () => {
      await save(fields.read());
      fields.set({ title: "", start_time: null, end_time: null, repeat: "", weekdays: 0, ends_on: null });
      fields.title.focus();
    })();
  });
  return fields;
}
const quick = inlineForm("quick", "short");
const planner = inlineForm("planner", "new");
quick.set({ date: today });
planner.set({ date: today });

export async function createPlan(date: string | null, note?: Note) {
  const fields = planFields("new");
  fields.set({ date, category_id: filter, title: note?.title ?? "" });
  const answer = await ask({ title: "Tarea nueva", content: fields.box, actions: [{ value: "ok", label: "Crear" }] });
  if (answer) await save(fields.read(), note?.id ?? null);
}

async function editTask(id: string) {
  const task = plan.tasks.find((t) => t.id === id);
  if (!task || !book) return;
  const fields = planFields("task");
  fields.set({ ...task, date: task.due_date });
  const actions = [{ value: "ok", label: "Guardar" }, { value: "delete", label: "Eliminar" }, ...(task.note_id ? [{ value: "note", label: "Abrir su nota" }] : [])];
  const answer = await ask({ title: "Editar tarea", content: fields.box, actions });
  if (answer?.action === "note") {
    go("notas");
    return openNote(task.note_id!);
  }
  const { title, category_id, start_time, end_time, date } = fields.read();
  if (answer?.action === "delete") await book.remove("tasks", id);
  else if (answer && title) await book.edit("tasks", id, { title, category_id, start_time, end_time, due_date: date });
  else return;
  await edited();
}

async function editRoutine(id: string) {
  const routine = plan.routines.find((r) => r.id === id);
  if (!routine || !book) return;
  const fields = planFields("routine");
  fields.set({ ...routine, date: routine.starts_on });
  const answer = await ask({ title: "Editar rutina", text: "El cambio se aplica a todos sus días.", content: fields.box, actions: [{ value: "ok", label: "Guardar" }, { value: "delete", label: "Quitar" }] });
  if (answer?.action === "delete") return dropRoutine(routine);
  const { title, category_id, start_time, end_time, repeat, weekdays, ends_on } = fields.read();
  if (!answer || !title || !repeat) return;
  await book.edit("routines", id, { title, category_id, start_time, end_time, repeat, weekdays, ends_on });
  await edited();
}

async function dropRoutine(routine: Routine) {
  if (!(await ask({ title: `¿Quitar ${routine.title}?`, text: "Deja de aparecer desde hoy. Lo que ya hiciste se conserva.", actions: [{ value: "ok", label: "Quitar rutina" }] })) || !book) return;
  if (routine.starts_on >= today) await book.remove("routines", routine.id);
  else await book.edit("routines", routine.id, { ends_on: addDays(today, -1) });
  await edited();
}

async function routineMenu(item: Item) {
  const answer = await ask({
    title: item.title,
    text: `${longDay(item.date!, today)}, ${timeText(item.start, item.end)}`,
    actions: [{ value: "move", label: "Mover solo este día" }, { value: "skip", label: "Saltar solo este día" }, { value: "edit", label: "Editar o quitar la rutina" }],
  });
  if (answer?.action === "edit") return editRoutine(item.id);
  if (answer?.action === "skip") await book?.editRoutineDay(item.id, item.day!, { skipped: 1 });
  else if (answer?.action === "move") {
    const fields = planFields("task");
    fields.set({ title: item.title, date: item.date, start_time: item.start, end_time: item.end });
    fields.box.classList.add("move");
    const reply = await ask({ title: `Mover ${item.title}`, content: fields.box, actions: [{ value: "ok", label: "Mover" }] });
    const { date, start_time, end_time } = fields.read();
    if (!reply || !date) return;
    await book?.editRoutineDay(item.id, item.day!, { moved_to: date, start_time, end_time });
  } else return;
  await edited();
}

const menu = (item: Item) => (item.payment ? openPayments() : item.day ? routineMenu(item) : editTask(item.id));

async function editCategory(category: Category) {
  const answer = await ask({
    title: "Editar clasificación",
    fields: [{ name: "name", label: "Nombre", value: category.name }, { name: "color", label: "Color", value: String(category.color), options: COLORS.map((label, i) => ({ value: String(i), label })) }],
    actions: [{ value: "ok", label: "Guardar" }, { value: "delete", label: "Eliminar" }],
  });
  if (answer?.action === "delete") {
    if (!(await ask({ title: `¿Eliminar ${category.name}?`, text: "Sus tareas y rutinas se conservan, sin clasificación.", actions: [{ value: "ok", label: "Eliminar clasificación" }] }))) return;
    await book?.remove("categories", category.id);
  } else if (answer?.values.name) await book?.edit("categories", category.id, { name: answer.values.name, color: Number(answer.values.color) });
  else return;
  await edited();
}

$("new-category").addEventListener("submit", (event) => {
  event.preventDefault();
  void run(async () => {
    const input = $("new-category").querySelector("input")!;
    const name = input.value.trim();
    if (!name || !book) return;
    await book.add("categories", { name, color: freeColor(categories) });
    input.value = "";
    await edited();
  })();
});

// --- Drawing ---

const shown = (item: Item) => !filter || item.category_id === filter;
const categoryOf = (item: { category_id: string | null }) => categories.find((c) => c.id === item.category_id);
const colorOf = (item: { category_id: string | null }) => `c${categoryOf(item)?.color ?? ""}`;
const keyOf = (item: Item) => `${item.id} ${item.day}`;

function draw() {
  const visible: Plan = { ...plan, tasks: plan.tasks.filter((t) => !filter || t.category_id === filter), routines: plan.routines.filter((r) => !filter || r.category_id === filter) };
  quick.paintCategories();
  planner.paintCategories();
  drawTasks(visible);
  drawAgenda(visible);
}

function checkbox(item: Item) {
  return el("input", { type: "checkbox", checked: Boolean(item.done_at), onchange: run(() => toggle(item)), key: `${keyOf(item)} box` });
}

function row(item: Item, when: string, chip = true) {
  const category = categoryOf(item);
  const text = el("span", { className: "what" }, el("span", { className: item.done_at ? "done" : "" }, item.title), ...(when ? [el("small", {}, when)] : []));
  return el(
    "div", { className: "task" },
    el("label", {}, checkbox(item), text, ...(chip && category ? [el("span", { className: `chip ${colorOf(item)}` }, category.name)] : [])),
    more(`Opciones de ${item.title}`, `${keyOf(item)} more`, () => menu(item)),
  );
}

const details = (item: Item) => item.payment?.full ?? [timeText(item.start, item.end), item.repeat].filter(Boolean).join(", ");

function paymentItems(from: string, to: string): Item[] {
  if (filter) return [];
  return payments.list.flatMap((p) => dueDays(p, from, to).flatMap((day): Item[] => {
    const recorded = payments.done[paymentKey(p, day)], account = accounts.find((a) => a.id === (recorded ?? p).account_id)?.name ?? "otra cuenta";
    if (recorded === null) return [];
    const short = `${p.kind === "gasto" ? "Pago" : "Ingreso"} de ${pesos((recorded ?? p).amount)}`;
    const full = recorded ? `${pesos(recorded.amount)} ${p.kind === "gasto" ? "de" : "en"} ${account}, registrado en Dinero` : `${short} ${p.kind === "gasto" ? "con" : "a"} ${account}`;
    return [{ id: p.id, day, date: day, title: p.title, start: null, end: null, category_id: null, done_at: recorded ? recorded.created_at : null, repeat: "", payment: { full, short } }];
  }));
}

function drawTasks(visible: Plan) {
  const views = taskGroups(visible, today);
  fill(
    $("periods"),
    ...VIEWS.map(([id, name]) =>
      pressed(
        el("button", { key: id, onclick: () => { view = id; draw(); } }, el("span", {}, name), el("span", {}, String(views[id].reduce((n, g) => n + g.pending, 0)))),
        id === view,
      )),
  );
  fill($("task-categories"), ...(categories.length ? categoryButtons(false) : [el("p", {}, "Crea la primera en la Agenda.")]));
  fill(
    $("groups"),
    ...views[view].map((g) =>
      el(
        "section", {},
        el("h2", {}, el("span", {}, g.name), el("span", {}, String(g.pending))),
        ...g.items.map((i) => row(i, g.near ? details(i) : [i.date && longDay(i.date, today), i.start || i.repeat ? details(i) : ""].filter(Boolean).join(", "))),
        ...(g.items.length ? [] : [el("p", {}, g.empty)]),
      )),
  );
  $("summary").hidden = !summary;
  if (summary) fill($("summary").querySelector("div")!, el("strong", {}, summary.title), el("span", {}, summary.body));
}

function closeSummary() {
  localStorage.setItem("summary-seen", today);
  summary = undefined;
}
$("summary-open").addEventListener("click", () => {
  const money = summary?.open === "dinero";
  closeSummary();
  view = "hoy";
  draw();
  if (money) openPayments();
});
$("summary-close").addEventListener("click", () => { closeSummary(); draw(); });

function categoryButtons(full: boolean) {
  return categories.map((c) => {
    const pick = () => { filter = filter === c.id ? null : c.id; draw(); };
    const count = plan.tasks.filter((t) => t.category_id === c.id && !t.done_at).length;
    const button = pressed(el("button", { className: `category c${c.color}`, onclick: pick, key: c.id }, el("span", {}, c.name), ...(full ? [el("span", {}, String(count))] : [])), filter === c.id);
    return full ? el("div", { className: "with-more" }, button, more(`Opciones de ${c.name}`, `${c.id} more`, () => editCategory(c))) : button;
  });
}

function drawAgenda(visible: Plan) {
  const start = monday(day);
  const week = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const items = [...itemsBetween(visible, start, week[6]).filter(shown), ...paymentItems(start, week[6])].sort(byTime);
  const isToday = (d: string) => d === today;
  $("week-name").textContent = weekTitle(start);
  $("agenda-title").textContent = !phone.matches ? weekTitle(start) : isToday(day) ? `Hoy, ${longDay(day, day).toLowerCase()}` : longDay(day, today);
  if (phone.matches) {
    const now = items.filter((i) => i.date === day);
    fill(
      $("week"),
      el("div", { className: "strip" }, ...week.map((d, i) =>
        labelled(pressed(el("button", { onclick: () => { day = d; draw(); }, key: d }, el("span", {}, DAYS[i].slice(0, 3)), el("b", {}, String(dayNumber(d)))), d === day), longDay(d, today)))),
      ...now.map((i) => {
        const node = row(i, i.payment || i.repeat || !categoryOf(i) ? details(i) : `${details(i)}, ${categoryOf(i)!.name}`, false);
        node.classList.add("card", colorOf(i));
        return node;
      }),
      ...(now.length ? [] : [el("p", {}, "No tienes nada este día. Toca + para crear una tarea.")]),
    );
  } else {
    fill(
      $("week"),
      ...week.map((d, i) =>
        el(
          "section", { className: isToday(d) ? "today" : "" },
          el("h2", {}, isToday(d) ? `Hoy, ${DAYS[i].toLowerCase()}` : DAYS[i], el("b", {}, String(dayNumber(d)))),
          ...items.filter((item) => item.date === d).map((item) =>
            el(
              "div", { className: `card ${colorOf(item)}${item.done_at ? " finished" : ""}` },
              pressed(
                el(
                  "button", { onclick: run(() => toggle(item)), key: keyOf(item) },
                  el("small", { innerHTML: item.day ? LOOP : "" }, item.payment?.short ?? timeText(item.start, item.end)),
                  el("span", { className: item.done_at ? "done" : "" }, item.title),
                ),
                Boolean(item.done_at),
              ),
              more(`Opciones de ${item.title}`, `${keyOf(item)} more`, () => menu(item)),
            )),
        )),
    );
  }

  fill($("categories"), ...categoryButtons(true));
  const live = plan.routines.filter((r) => !r.ends_on || r.ends_on >= today).sort((a, b) => a.title.localeCompare(b.title, "es"));
  fill(
    $("routines"),
    ...live.map((r) =>
      el(
        "div", { className: "routine" },
        el("span", { className: "what" }, el("strong", {}, r.title), el("small", {}, `${repeatText(r)}, ${timeText(r.start_time, r.end_time).toLowerCase()}`)),
        labelled(el("button", { className: "outlined", onclick: run(() => editRoutine(r.id)), key: r.id }, "Editar"), `Editar la rutina ${r.title}`),
      )),
    ...(live.length ? [] : [el("p", {}, "Crea un evento y elige cada cuánto se repite.")]),
  );
  const loose = undated(visible, today);
  fill($("loose"), ...loose.map((i) => row(i, "", false)), ...(loose.length ? [] : [el("p", {}, "No hay tareas sin fecha.")]));
}

function moveTo(next: string) {
  day = next;
  // The day the next task is created on follows the week on screen.
  planner.set({ date: day });
  draw();
}
$("week-before").addEventListener("click", () => moveTo(addDays(day, -7)));
$("week-after").addEventListener("click", () => moveTo(addDays(day, 7)));
$("week-today").addEventListener("click", () => moveTo(today));
$("new-task").addEventListener("click", run(() => createPlan(today)));
$("new-plan").addEventListener("click", run(() => createPlan(day)));

// --- Notices ---

/** The notice settings, in the side panel and in the phone's dialog. */
function noticePanel() {
  const set = (fields: Partial<Settings>) => run(async () => {
    await book?.editSettings(fields);
    await edited();
  })();
  const paints: (() => void)[] = [];
  const box = (name: "notices" | "today" | "tomorrow" | "windows" | "android", text: string, note = "") => {
    const input = el("input", { type: "checkbox", onchange: () => void set({ [name]: Number(input.checked) }) });
    paints.push(() => (input.checked = Boolean(settings[name])));
    return el("label", {}, input, el("span", {}, el("strong", {}, text), ...(note ? [el("small", {}, note)] : [])));
  };
  const time = (name: "today_at" | "tomorrow_at", label: string) => {
    const input = labelled(el("input", { type: "time", required: true, onchange: () => { if (input.value) void set({ [name]: input.value }); } }), label);
    // Not while it is being typed.
    paints.push(() => { if (document.activeElement !== input) input.value = settings[name]; });
    return input;
  };
  const example = el("div", { className: "example" });
  const options = el(
    "div", { className: "options" },
    el("div", {}, box("today", "Vencen hoy", "Ese mismo día"), time("today_at", "Hora del aviso para las que vencen hoy")),
    el("div", {}, box("tomorrow", "Vencen mañana", "El día anterior"), time("tomorrow_at", "Hora del aviso para las que vencen mañana")),
    el("div", {}, box("windows", "En Windows"), box("android", "En Android")),
    example,
    ...(isAndroid ? [el("small", {}, "Android puede entregarlos un poco más tarde, sobre todo si ahorra batería.")] : []),
  );
  const blocked = el("div", { className: "blocked" });
  blocked.setAttribute("role", "status");
  if (isAndroid)
    blocked.append(
      el("strong", {}, "Android tiene bloqueados los avisos de esta app."),
      el("p", {}, "Ábrelos en los ajustes del celular para saber qué vence hoy y mañana."),
      el("button", { className: "outlined", onclick: () => askToNotify() }, "Abrir ajustes del celular"),
    );
  else
    blocked.append(
      el("strong", {}, "Windows no puede mostrar los avisos de esta app."),
      el("p", {}, "Instálala con su instalador y revisa que sus notificaciones estén activadas en la configuración de Windows."),
    );
  const all = el("div", {}, box("notices", "Recibir avisos"), options);
  const node = el("div", { className: "notices" }, blocked, all, ...(isAndroid ? [] : [windowPanel()]));
  const paint = () => {
    for (const p of paints) p();
    options.hidden = !settings.notices;
    blocked.hidden = canNotify();
    all.hidden = isAndroid && !canNotify();
    const [when, title, body] = exampleNotice();
    example.replaceChildren(el("small", {}, when), el("strong", {}, title), el("span", {}, body));
  };
  paint();
  return { node, paint };
}

/** The floating window of Windows. The switch belongs to this computer, so Windows itself keeps it. */
function windowPanel() {
  const input = el("input", { type: "checkbox", disabled: true });
  const read = async () => {
    input.checked = await startsWithWindows();
    input.disabled = false;
  };
  input.addEventListener("change", run(async () => {
    try {
      await setStartup(input.checked);
    } finally {
      await read();
    }
  }));
  // It can also be turned off in the Task Manager.
  window.addEventListener("focus", () => void read().catch(fail));
  void read().catch(fail);
  return el(
    "div", { className: "options" }, el("h2", {}, "Ventana de tareas"),
    el("label", {}, input, el("span", {}, el("strong", {}, "Abrirla al encender el PC"), el("small", {}, "También sigue a la vista cuando cierras la app. Para salir del todo, usa el icono de la app junto al reloj."))),
    el("button", { className: "outlined", onclick: run(showTasksWindow) }, "Mostrar ventana"),
  );
}

function exampleNotice(): [string, string, string] {
  if (!settings.today && !settings.tomorrow) return ["Sin avisos", "Elige cuándo avisarte", "Marca las que vencen hoy, mañana o ambas."];
  if (!settings.windows && !settings.android) return ["Sin avisos", "Elige dónde avisarte", "Marca Windows, Android o ambos."];
  const [next] = notices(plan.tasks, settings, new Date(), announced(payments, today));
  if (!next) return ["Próximo aviso", "No hay avisos pendientes", "Si no vence nada, no te avisa."];
  const at = new Date(next.at), date = dayOf(at);
  const when = date === today ? "Hoy" : date === addDays(today, 1) ? "Mañana" : longDay(date, today);
  return [`${when}, cerca de las ${timeText(`${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`)}`, next.title, next.body];
}

const panels = [noticePanel()];
$("avisos").append(panels[0].node);
function paintNotices() {
  for (const panel of panels) panel.paint();
}
$("bell").addEventListener("click", run(async () => {
  const panel = noticePanel();
  panels.push(panel);
  await ask({ title: "Avisos", content: panel.node, actions: [], cancel: "Listo" });
  panels.pop();
}));
