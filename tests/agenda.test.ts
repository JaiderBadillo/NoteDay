import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, dayOf, itemsBetween, moment, notices, occurs, reminders, repeatText, snapshot, taskGroups, timeText, weekday, weekTitle, widgetGroups, type Plan, type Span } from "../src/agenda.ts";
import { DEFAULT_SETTINGS, type Routine, type RoutineDay, type Task } from "../src/notebook.ts";

const task = (title: string, due_date: string | null, more: Partial<Task> = {}): Task =>
  ({ id: title, title, due_date, start_time: null, end_time: null, category_id: null, note_id: null, done_at: null, ...more });
const routine = (more: Partial<Routine>): Routine =>
  ({ id: "r", title: "Rutina", category_id: null, start_time: "06:00", end_time: "06:30", repeat: "daily", weekdays: 0, starts_on: "2026-12-01", ends_on: null, ...more });
const change = (day: string, more: Partial<RoutineDay>): RoutineDay =>
  ({ routine_id: "r", day, done_at: null, skipped: 0, moved_to: null, start_time: null, end_time: null, ...more });
const plan = (tasks: Task[] = [], routines: Routine[] = [], routineDays: RoutineDay[] = []): Plan => ({ tasks, routines, routineDays });
const names = (p: Plan, today: string) => Object.fromEntries(taskGroups(p, today).todas.map((g) => [g.name, g.items.map((i) => i.title)]));
const days = (r: Routine, from: string, to: string) => {
  const found: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (occurs(r, d)) found.push(d);
  return found;
};

test("each task is in one group, the nearest one", () => {
  const dates = ["2026-12-01", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-28", "2027-01-03", "2027-01-04", "2027-06-01", null];
  const tasks = dates.map((d) => task(String(d), d));
  // Wednesday. Next week ends after the month does, so "Este mes" is empty.
  assert.deepEqual(names(plan(tasks), "2026-12-23"), {
    Atrasadas: ["2026-12-01"], Hoy: ["2026-12-23"], Mañana: ["2026-12-24"], "Esta semana": ["2026-12-25", "2026-12-26"],
    "Próxima semana": ["2026-12-28", "2027-01-03"], "Este mes": [], "Más adelante": ["2027-01-04", "2027-06-01"], "Sin fecha": ["null"],
  });
  // On Sunday, tomorrow is already next week and must not appear twice.
  const sunday = names(plan([task("lunes", "2026-12-07"), task("martes", "2026-12-08"), task("fin", "2026-12-31"), task("enero", "2027-01-01")]), "2026-12-06");
  assert.deepEqual(sunday, { Hoy: [], Mañana: ["lunes"], "Esta semana": [], "Próxima semana": ["martes"], "Este mes": ["fin"], "Más adelante": ["enero"] });
  for (let d = "2026-12-01"; d < "2027-03-05"; d = addDays(d, 1)) {
    const seen = Object.values(names(plan(tasks), d)).flat();
    assert.deepEqual([...seen].sort(), dates.map(String).sort(), d);
  }
});

test("finished tasks leave the overdue and undated groups the next day", () => {
  const at = new Date(2026, 11, 26, 9).toISOString();
  const p = plan([task("vieja", "2026-12-20", { done_at: at }), task("suelta", null, { done_at: at })]);
  assert.deepEqual([names(p, "2026-12-26").Atrasadas, names(p, "2026-12-26")["Sin fecha"]], [["vieja"], ["suelta"]]);
  assert.deepEqual([names(p, "2026-12-27").Atrasadas, names(p, "2026-12-27")["Sin fecha"]], [undefined, undefined]);
  assert.equal(taskGroups(p, "2026-12-26").todas[0].pending, 0);
});

test("routines are only in today and tomorrow, sorted by hour", () => {
  const p = plan([task("temprano", "2026-12-26", { start_time: "05:00" }), task("día", "2026-12-26")], [routine({})]);
  const g = names(p, "2026-12-26");
  assert.deepEqual([g.Hoy, g.Mañana, g["Próxima semana"]], [["día", "temprano", "Rutina"], ["Rutina"], []]);
  assert.equal(taskGroups(p, "2026-12-26").sem[0].items.length, 4);
});

test("repetition: weekdays, start, end and month ends", () => {
  const mwf = routine({ repeat: "weekly", weekdays: 1 | 4 | 16, starts_on: "2026-12-02", ends_on: "2026-12-11" });
  assert.deepEqual(days(mwf, "2026-11-25", "2026-12-31"), ["2026-12-02", "2026-12-04", "2026-12-07", "2026-12-09", "2026-12-11"]);
  const last = routine({ repeat: "monthly", starts_on: "2027-10-31" });
  assert.deepEqual(days(last, "2027-10-01", "2028-05-01"), ["2027-10-31", "2027-11-30", "2027-12-31", "2028-01-31", "2028-02-29", "2028-03-31", "2028-04-30"]);
  assert.deepEqual(days(routine({ repeat: "monthly", starts_on: "2027-01-30" }), "2027-02-01", "2027-03-31"), ["2027-02-28", "2027-03-30"]);
  assert.deepEqual([repeatText(mwf), repeatText(routine({})), repeatText(routine({ repeat: "weekly", weekdays: 31 })), repeatText(last)],
    ["Lun, Mié, Vie", "Todos los días", "Lunes a viernes", "Cada mes, el día 31"]);
});

test("a day of a routine can be done, skipped or moved without touching the others", () => {
  const p = plan([], [routine({ starts_on: "2026-12-21" })], [
    change("2026-12-21", { done_at: "2026-12-21T12:00:00.000Z" }), change("2026-12-22", { skipped: 1 }),
    change("2026-12-23", { moved_to: "2026-12-24", start_time: "18:00" }), change("2026-12-27", { moved_to: "2026-12-29", start_time: "09:00" }),
  ]);
  const view = (from: string, to: string) => itemsBetween(p, from, to).map((i) => `${i.date} ${i.start} ${i.day} ${Boolean(i.done_at)}`);
  assert.deepEqual(view("2026-12-21", "2026-12-24"), ["2026-12-21 06:00 2026-12-21 true", "2026-12-24 06:00 2026-12-24 false", "2026-12-24 18:00 2026-12-23 false"]);
  assert.deepEqual(view("2026-12-29", "2026-12-29"), ["2026-12-29 06:00 2026-12-29 false", "2026-12-29 09:00 2026-12-27 false"], "moved in from outside the range");
});

test("notices: one per time, grouped, only for open tasks, never for routines", () => {
  const now = new Date(2026, 11, 26, 12);
  const tasks = [task("a", "2026-12-27", { start_time: "10:00" }), task("b", "2026-12-27"), task("hecha", "2026-12-28", { done_at: now.toISOString() }), task("hoy", "2026-12-26"), task("vieja", "2026-12-01")];
  const list = notices(tasks, DEFAULT_SETTINGS, now);
  assert.deepEqual(list.map((n) => [n.tag, n.at, n.title, n.body]), [
    ["man-2026-12-27", new Date(2026, 11, 26, 19).getTime(), "2 tareas vencen mañana", "b, a"],
    ["hoy-2026-12-27", new Date(2026, 11, 27, 8).getTime(), "2 tareas vencen hoy", "b, a"],
  ]);
  assert.deepEqual(notices(tasks, { ...DEFAULT_SETTINGS, tomorrow: 0, today_at: "13:30" }, now).map((n) => n.tag), ["hoy-2026-12-26", "hoy-2026-12-27"]);
  assert.deepEqual(reminders(tasks, DEFAULT_SETTINGS, now).map((n) => n.tag), ["hoy-2026-12-26", "man-2026-12-27"]);
  assert.deepEqual(reminders(tasks.map((t) => ({ ...t, done_at: "x" })), DEFAULT_SETTINGS, now), []);
  const many = notices(["1", "2", "3", "4", "5", "6"].map((t) => task(t, "2026-12-27")), DEFAULT_SETTINGS, now)[0];
  assert.equal(many.body, "1, 2, 3, 4 y 2 más");
});

test("a time zone change moves notices, not days", () => {
  const before = process.env.TZ;
  const tasks = [task("a", "2027-03-14", { start_time: "02:30" })];
  const zones = ["America/Bogota", "America/New_York", "Europe/Madrid", "Pacific/Auckland", "Asia/Kolkata"];
  try {
    for (const zone of zones) {
      process.env.TZ = zone;
      const now = new Date(2027, 2, 13, 12);
      assert.equal(dayOf(now), "2027-03-13");
      // New York skips 2:00 to 3:00 on the 14th: days and hours must hold anyway.
      const at = notices(tasks, DEFAULT_SETTINGS, now).map((n) => { const d = new Date(n.at); return [dayOf(d), d.getHours(), d.getMinutes()]; });
      assert.deepEqual(at, [["2027-03-13", 19, 0], ["2027-03-14", 8, 0]], zone);
      assert.deepEqual(names(plan(tasks), "2027-03-13").Mañana, ["a"]);
      assert.equal(new Date(moment("2027-03-14", "08:00")).getHours(), 8);
    }
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
});

test("texts and widget snapshot", () => {
  assert.deepEqual([timeText(null), timeText("00:05"), timeText("06:00", "06:30"), timeText("11:00", "13:00"), timeText("12:00", "11:00")],
    ["Todo el día", "12:05 am", "6:00 a 6:30 am", "11:00 am a 1:00 pm", "12:00 pm"]);
  assert.deepEqual([weekTitle("2026-12-21"), weekTitle("2026-12-28"), weekday("2026-12-26")], ["21 al 27 de diciembre", "28 de diciembre al 3 de enero", 5]);
  const s = snapshot(plan([task("lejos", "2027-09-01", { category_id: "c" }), task("ayer", "2026-12-25")], [routine({})]), [{ id: "c", name: "Casa", color: 2 }], "2026-12-26");
  assert.deepEqual(s["2026-12-25"].map((i) => i.title), ["ayer"]);
  assert.deepEqual(s["2027-09-01"].map((i) => [i.title, i.color, i.time]), [["lejos", 2, ""]]);
  assert.equal(s["2026-12-26"][0].time, "6:00 a 6:30 am");
});

test("the widget groups today, the week and the month", () => {
  const at = (day: number) => new Date(2026, 11, day, 9).toISOString();
  const p = plan(
    [
      task("vieja", "2026-12-20"), task("vieja hecha hoy", "2026-12-21", { done_at: at(30) }), task("vieja hecha", "2026-12-22", { done_at: at(29) }),
      task("hoy hecha", "2026-12-30", { done_at: at(30) }), task("jueves", "2026-12-31"), task("domingo", "2027-01-03"), task("lunes", "2027-01-04"),
    ],
    [routine({ starts_on: "2026-12-28" })],
  );
  const see = (days: ReturnType<typeof snapshot>, span: Span, today: string) => widgetGroups(days, span, today).map((g) => [g.name, ...g.items.map((i) => i.title)].join(": "));
  const days = snapshot(p, [], "2026-12-30");
  const late = "Atrasadas: vieja: vieja hecha hoy";
  // Wednesday: the week crosses into the next year and the month does not.
  assert.deepEqual(see(days, "hoy", "2026-12-30"), [late, "Hoy: hoy hecha: Rutina"]);
  assert.deepEqual(see(days, "sem", "2026-12-30"), [late, "Hoy: hoy hecha", "Mañana: jueves", "Domingo 3 de enero de 2027: domingo"]);
  assert.deepEqual(see(days, "mes", "2026-12-30"), [late, "Hoy: hoy hecha", "Mañana: jueves"]);
  assert.equal(widgetGroups(days, "hoy", "2026-12-30")[0].items[0].time, "20 dic");
  // The same snapshot after midnight, with the app closed: yesterday's routine is not overdue and what was done leaves.
  assert.deepEqual(see(days, "hoy", "2026-12-31"), ["Atrasadas: vieja", "Hoy: jueves: Rutina"]);
  assert.deepEqual(see(days, "mes", "2027-01-01"), ["Atrasadas: vieja: jueves", "Domingo 3: domingo", "Lunes 4: lunes"]);
  assert.deepEqual(see(days, "sem", "2027-01-05"), ["Atrasadas: vieja: jueves: domingo: lunes"]);
});
