import type { Category, Routine, RoutineDay, Settings, Task } from "./notebook.ts";

// Days are "YYYY-MM-DD" and times "HH:MM", always on the user's own clock. The arithmetic
// uses UTC only because every UTC day has 24 hours.

export const DAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
export const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const DAY_MS = 86_400_000;
const EVERY_DAY = 127;
const MONDAY_TO_FRIDAY = 31;

const two = (n: number) => String(n).padStart(2, "0");
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const dayOf = (date: Date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
export const addDays = (day: string, n: number) => new Date(ms(day) + n * DAY_MS).toISOString().slice(0, 10);
/** 0 is Monday. */
export const weekday = (day: string) => (new Date(ms(day)).getUTCDay() + 6) % 7;
export const monday = (day: string) => addDays(day, -weekday(day));
export const dayNumber = (day: string) => Number(day.slice(8));
const month = (day: string) => MONTHS[Number(day.slice(5, 7)) - 1];
const monthEnd = (day: string) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).toISOString().slice(0, 10);
/** The moment a wall-clock time happens in this device's current time zone. */
export const moment = (day: string, time: string) => new Date(`${day}T${time}:00`).getTime();

export function longDay(day: string, today: string) {
  const sameMonth = day.slice(0, 7) === today.slice(0, 7);
  const year = day.slice(0, 4) === today.slice(0, 4) ? "" : ` de ${day.slice(0, 4)}`;
  return `${DAYS[weekday(day)]} ${dayNumber(day)}${sameMonth ? "" : ` de ${month(day)}${year}`}`;
}

export function weekTitle(start: string) {
  const end = addDays(start, 6);
  return `${dayNumber(start)}${month(start) === month(end) ? "" : ` de ${month(start)}`} al ${dayNumber(end)} de ${month(end)}`;
}

const clock = (time: string) => `${Number(time.slice(0, 2)) % 12 || 12}${time.slice(2)}`;
const half = (time: string) => (time < "12:00" ? " am" : " pm");
export function timeText(start: string | null, end: string | null = null) {
  if (!start) return "Todo el día";
  if (!end || end <= start) return clock(start) + half(start);
  return `${clock(start)}${half(start) === half(end) ? "" : half(start)} a ${clock(end)}${half(end)}`;
}

export function repeatText(r: Pick<Routine, "repeat" | "weekdays" | "starts_on">) {
  if (r.repeat === "monthly") return `Cada mes, el día ${dayNumber(r.starts_on)}`;
  if (r.repeat === "daily" || r.weekdays === EVERY_DAY) return "Todos los días";
  if (r.weekdays === MONDAY_TO_FRIDAY) return "Lunes a viernes";
  return DAYS.filter((_, i) => r.weekdays & (1 << i)).map((d) => d.slice(0, 3)).join(", ");
}

export function occurs(r: Routine, day: string) {
  if (day < r.starts_on || (r.ends_on && day > r.ends_on)) return false;
  if (r.repeat === "daily") return true;
  if (r.repeat === "weekly") return Boolean(r.weekdays & (1 << weekday(day)));
  // The 31st falls on the last day of shorter months.
  return dayNumber(day) === Math.min(dayNumber(r.starts_on), dayNumber(monthEnd(day)));
}

/** A task, or a routine on one day, ready to draw. */
export interface Item {
  id: string;
  /** For a routine, the day it belongs to, even if it was moved. Null for tasks. */
  day: string | null;
  /** The day it is shown on. */
  date: string | null;
  title: string;
  start: string | null;
  end: string | null;
  category_id: string | null;
  done_at: string | null;
  repeat: string;
  /** For a payment, what to say with its name, and where there is little room; `id` and `day` tell which date it is. */
  payment?: { full: string; short: string };
}

const taskItem = (t: Task): Item => ({
  id: t.id, day: null, date: t.due_date, title: t.title, start: t.start_time, end: t.end_time, category_id: t.category_id, done_at: t.done_at, repeat: "",
});

export const byTime = (a: Item, b: Item) =>
  (a.date ?? "9").localeCompare(b.date ?? "9") || (a.start ?? "").localeCompare(b.start ?? "") || a.title.localeCompare(b.title, "es");

export interface Plan {
  tasks: Task[];
  routines: Routine[];
  routineDays: RoutineDay[];
}

export function routineItems({ routines, routineDays }: Plan, from: string, to: string): Item[] {
  const changes = new Map(routineDays.map((d) => [`${d.routine_id} ${d.day}`, d]));
  const items: Item[] = [];
  for (const r of routines) {
    const add = (day: string, change?: RoutineDay) => {
      const date = change?.moved_to ?? day;
      if (change?.skipped || date < from || date > to) return;
      const [start, end] = change?.moved_to ? [change.start_time, change.end_time] : [r.start_time, r.end_time];
      items.push({ id: r.id, day, date, title: r.title, start, end, category_id: r.category_id, done_at: change?.done_at ?? null, repeat: repeatText(r).toLowerCase() });
    };
    for (let day = from; day <= to; day = addDays(day, 1)) if (occurs(r, day)) add(day, changes.get(`${r.id} ${day}`));
    // Moved here from a day outside the range.
    for (const d of routineDays) if (d.routine_id === r.id && d.moved_to && (d.day < from || d.day > to) && occurs(r, d.day)) add(d.day, d);
  }
  return items;
}

export const itemsBetween = (plan: Plan, from: string, to: string): Item[] =>
  [...plan.tasks.filter((t) => t.due_date && t.due_date >= from && t.due_date <= to).map(taskItem), ...routineItems(plan, from, to)].sort(byTime);

export const undated = (plan: Plan, today: string): Item[] => plan.tasks.filter((t) => !t.due_date && isCurrent(t, today)).map(taskItem);

/** Pending, or finished today: what was finished before leaves the list. */
const isCurrent = (t: { done_at: string | null }, today: string) => !t.done_at || dayOf(new Date(t.done_at)) >= today;

export type View = "todas" | "hoy" | "man" | "sem" | "prox" | "mes";
export interface Group {
  name: string;
  items: Item[];
  pending: number;
  empty: string;
  /** The heading already says the day. */
  near: boolean;
}

/** Every view of the task list. Each task is in the nearest group only; routines are in today and tomorrow only. */
export function taskGroups(plan: Plan, today: string): Record<View, Group[]> {
  const tomorrow = addDays(today, 1), weekEnd = addDays(monday(today), 6), nextEnd = addDays(weekEnd, 7), end = monthEnd(today);
  const all = [...plan.tasks.map(taskItem), ...routineItems(plan, today, tomorrow)].sort(byTime);
  const group = (name: string, test: (date: string) => boolean, empty = "No tienes nada pendiente.", near = false): Group => {
    const items = all.filter((i) => i.date && test(i.date));
    return { name, items, pending: items.filter((i) => !i.done_at).length, empty, near };
  };
  const late = group("Atrasadas", (d) => d < today);
  late.items = late.items.filter((i) => isCurrent(i, today));
  const loose = undated(plan, today);
  const some = (g: Group) => g.items.length > 0;
  const hoy = group("Hoy", (d) => d === today, undefined, true), man = group("Mañana", (d) => d === tomorrow, undefined, true);
  const later = nextEnd > end ? nextEnd : end;
  return {
    todas: [
      ...[late].filter(some), hoy, man,
      group("Esta semana", (d) => d > tomorrow && d <= weekEnd, "No queda nada más esta semana."),
      group("Próxima semana", (d) => d > tomorrow && d > weekEnd && d <= nextEnd),
      group("Este mes", (d) => d > nextEnd && d <= end, "No queda nada más este mes."),
      ...[group("Más adelante", (d) => d > later), { name: "Sin fecha", items: loose, pending: loose.filter((i) => !i.done_at).length, empty: "", near: false }].filter(some),
    ],
    hoy: [hoy],
    man: [man],
    sem: [group("Esta semana", (d) => d >= today && d <= weekEnd)],
    prox: [group("Próxima semana", (d) => d > weekEnd && d <= nextEnd)],
    mes: [group("Este mes", (d) => d >= today && d <= end)],
  };
}

export interface Notice {
  /** "hoy" or "man" and the day the tasks are due. */
  tag: string;
  at: number;
  title: string;
  body: string;
  /** What pressing it opens, read by src/links.ts. */
  open: string;
  buttons: { link: string; label: string }[];
}

/** One date of a payment that nobody has recorded yet. */
export interface PaymentDue {
  title: string;
  day: string;
  income: boolean;
  link: string;
}

/** Tasks and payments of a day together, without amounts: a notice can be read by anyone. Agenda.kt says the same: change both. */
export function noticeFor(tasks: Task[], kind: "hoy" | "man", due: string, payments: PaymentDue[] = []): Omit<Notice, "at"> | undefined {
  const open = tasks.filter((t) => t.due_date === due && !t.done_at).map(taskItem).sort(byTime).map((i) => i.title);
  const pays = payments.filter((p) => p.day === due), names = [...open, ...pays.map((p) => p.title)];
  if (!names.length) return;
  const when = kind === "hoy" ? "hoy" : "mañana", count = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 ? "" : "s"}`] : []);
  const incomes = pays.filter((p) => p.income).length;
  const parts = [...count(open.length, "tarea"), ...count(pays.length - incomes, "pago"), ...count(incomes, "ingreso")];
  const alone = names.length === 1 && pays[0];
  const title = alone ? `${alone.title} ${alone.income ? "llega" : "vence"} ${when}`
    : pays.length ? `${parts.join(", ").replace(/, (?=[^,]*$)/, " y ")} para ${when}`
    : open.length === 1 ? `1 tarea vence ${when}` : `${open.length} tareas vencen ${when}`;
  const body = alone ? "Regístralo en Dinero cuando pase." : names.slice(0, 4).join(", ") + (names.length > 4 ? ` y ${names.length - 4} más` : "");
  const buttons = [
    ...(open.length ? [{ link: "tareas", label: "Ver tareas" }] : []),
    ...(!pays.length ? [] : pays.length === 1 && kind === "hoy" ? [{ link: pays[0].link, label: pays[0].income ? "Ya llegó" : "Ya lo pagué" }] : [{ link: "dinero", label: "Ver en Dinero" }]),
  ];
  return { tag: `${kind}-${due}`, title, body, open: open.length ? "tareas" : "dinero", buttons };
}

/** The notices still to come, soonest first. */
export function notices(tasks: Task[], s: Settings, now: Date, payments: PaymentDue[] = []): Notice[] {
  const today = dayOf(now);
  const days = [...new Set([...tasks.flatMap((t) => (t.due_date && t.due_date >= today && !t.done_at ? [t.due_date] : [])), ...payments.map((p) => p.day)])];
  return days
    .flatMap((due) => [
      ...(s.today ? [{ at: moment(due, s.today_at), notice: noticeFor(tasks, "hoy", due, payments) }] : []),
      ...(s.tomorrow ? [{ at: moment(addDays(due, -1), s.tomorrow_at), notice: noticeFor(tasks, "man", due, payments) }] : []),
    ])
    .flatMap(({ at, notice }) => (notice && at > now.getTime() ? [{ ...notice, at }] : []))
    .sort((a, b) => a.at - b.at);
}

/** What a reminder asked for earlier can still say now: nothing if those tasks are done. */
export function reminders(tasks: Task[], s: Settings, now: Date, payments: PaymentDue[] = []): Omit<Notice, "at">[] {
  const today = dayOf(now);
  return [s.today && noticeFor(tasks, "hoy", today, payments), s.tomorrow && noticeFor(tasks, "man", addDays(today, 1), payments)].filter((n) => !!n);
}

export interface Snapshot {
  dark: boolean;
  /** Notice times of this device, or null when that notice is off. */
  hoy: string | null;
  man: string | null;
  days: Record<string, SnapshotItem[]>;
  /** For the notices. The widgets show only tasks. */
  payments: PaymentDue[];
}
export interface SnapshotItem {
  id: string;
  day: string | null;
  title: string;
  time: string;
  color: number;
  done: boolean;
  /** The day it was done. */
  on: string | null;
}

const ROUTINE_DAYS = 35;

/** What widgets and Android notices need while the app is closed. */
export function snapshot(plan: Plan, categories: Category[], today: string): Snapshot["days"] {
  const color = new Map(categories.map((c) => [c.id, c.color]));
  const days: Snapshot["days"] = {};
  const items = [
    ...plan.tasks.filter((t) => t.due_date && (t.due_date >= today || isCurrent(t, today))).map(taskItem),
    // shortcut: after 35 days without opening the app the widget stops showing routines; expand them natively if that matters.
    ...routineItems(plan, today, addDays(today, ROUTINE_DAYS)),
  ];
  for (const i of items.sort(byTime))
    (days[i.date!] ??= []).push({ id: i.id, day: i.day, title: i.title, time: i.start ? timeText(i.start, i.end) : "", color: color.get(i.category_id ?? "") ?? -1, done: Boolean(i.done_at), on: i.done_at && dayOf(new Date(i.done_at)) });
  return days;
}

export type Span = "hoy" | "sem" | "mes";
export const SPANS: [Span, string, string][] = [["hoy", "Hoy", "No tienes nada para hoy."], ["sem", "Semana", "No queda nada esta semana."], ["mes", "Mes", "No queda nada este mes."]];

/** What the Windows window shows. Days.kt does the same for the Android widget: change both. */
export function widgetGroups(days: Snapshot["days"], span: Span, today: string): { name: string; items: SnapshotItem[] }[] {
  const last = span === "hoy" ? today : span === "sem" ? addDays(monday(today), 6) : monthEnd(today);
  const dates = Object.keys(days).sort();
  // The snapshot may be from days ago, so it can hold past routines and tasks finished on another day.
  const late = dates.filter((d) => d < today).flatMap((d) => days[d].filter((i) => !i.day && (!i.done || i.on === today)).map((i) => ({ ...i, time: shortDate(d) })));
  const name = (d: string) => (d === today ? "Hoy" : d === addDays(today, 1) ? "Mañana" : longDay(d, today));
  return [
    { name: "Atrasadas", items: late },
    ...dates.filter((d) => d >= today && d <= last).map((d) => ({ name: name(d), items: days[d].filter((i) => span === "hoy" || !i.day) })),
  ].filter((g) => g.items.length);
}
const shortDate = (day: string) => `${dayNumber(day)} ${month(day).slice(0, 3)}`;
