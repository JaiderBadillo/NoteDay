import assert from "node:assert/strict";
import { test } from "node:test";
import { noticeFor, notices, dayOf } from "../src/agenda.ts";
import { DEFAULT_SETTINGS, type Payment, type Payments, type Task } from "../src/notebook.ts";
import { announced, dueDays, dueText, nextDay, nextText, overLimit, perMonth, skipText, waiting } from "../src/payments.ts";

const pay = (fields: Partial<Payment> = {}): Payment => ({ id: "p", title: "Arriendo", kind: "gasto", amount: 100, varies: 0, account_id: "a", category_id: null, repeat: "mensual", starts_on: "2026-01-31", notice: 1, ...fields });

test("dates of a payment", () => {
  assert.deepEqual(dueDays(pay(), "2026-01-01", "2026-05-31"), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31"]);
  assert.deepEqual(dueDays(pay({ starts_on: "2027-12-31" }), "2028-01-01", "2028-03-31"), ["2028-01-31", "2028-02-29", "2028-03-31"], "leap year");
  assert.deepEqual(dueDays(pay({ repeat: "anual", starts_on: "2028-02-29" }), "2028-01-01", "2032-12-31"), ["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  assert.deepEqual(dueDays(pay({ repeat: "semanal", starts_on: "2026-12-25" }), "2026-12-26", "2027-01-08"), ["2027-01-01", "2027-01-08"]);
  assert.deepEqual(dueDays(pay({ repeat: "quincenal", starts_on: "2026-12-15" }), "2026-12-01", "2027-01-14"), ["2026-12-15", "2026-12-30", "2027-01-14"]);
  assert.deepEqual(dueDays(pay(), "2025-01-01", "2026-01-30"), []);
});

test("what waits, oldest first, and what comes next", () => {
  const list = [pay({ starts_on: "2026-10-31" }), pay({ id: "q", title: "Agua", repeat: "semanal", starts_on: "2026-12-20" })];
  const payments: Payments = { list, done: { "p 2026-11-30": null } };
  assert.deepEqual(waiting(payments, "", "2026-12-27").map((d) => [d.payment.id, d.day]), [["p", "2026-10-31"], ["q", "2026-12-20"], ["q", "2026-12-27"]]);
  assert.equal(nextDay(payments, list[0]), "2026-10-31");
  assert.equal(nextDay({ list, done: { "p 2026-10-31": null, "p 2026-11-30": null } }, list[0]), "2026-12-31");
});

test("texts of payments", () => {
  const say = (day: string, kind: Payment["kind"] = "gasto") => dueText({ payment: pay({ kind }), day }, "2026-12-27");
  assert.deepEqual(["2026-12-27", "2026-12-26", "2026-11-30", "2025-12-31", "2026-12-28", "2027-01-01"].map((d) => say(d)), ["Vence hoy", "Venció ayer", "Venció el 30 de noviembre", "Venció el 31 de diciembre de 2025", "Mañana", "En 5 días"]);
  assert.deepEqual([say("2026-12-27", "ingreso"), say("2026-12-20", "ingreso")], ["Llega hoy", "Llegaba el 20 de diciembre"]);
  assert.deepEqual((["semanal", "quincenal", "mensual", "anual"] as const).map((repeat) => skipText(pay({ repeat }))), ["Saltar esta vez", "Saltar esta vez", "Saltar este mes", "Saltar este año"]);
  assert.deepEqual([nextText("2027-01-26", "2026-12-27"), nextText("2026-12-28", "2026-12-27"), nextText("2026-12-20", "2026-12-27")], [" El próximo es el 26 de enero de 2027.", " El próximo es mañana.", ""]);
  assert.deepEqual([overLimit("Casa", 80, 100, 20), overLimit("Casa", 80, 100, 25), overLimit("Casa", 80, null, 25)], ["", "Con este pago te pasas $5 del límite de Casa.", ""]);
  assert.deepEqual(perMonth([pay({ amount: 1200, repeat: "anual" }), pay({ amount: 300 }), pay({ amount: 120, repeat: "semanal" }), pay({ kind: "ingreso", amount: 1000 })]), { out: 920, in: 1000 });
});

test("notices of payments go with the tasks, without amounts", () => {
  const task = { id: "t", title: "Llamar", due_date: "2026-12-28", start_time: null, end_time: null, category_id: null, note_id: null, done_at: null } as Task;
  const list = [pay({ starts_on: "2026-12-28", amount: 45_000 }), pay({ id: "s", title: "Sueldo", kind: "ingreso", starts_on: "2026-12-28" }), pay({ id: "n", title: "Callado", starts_on: "2026-12-28", notice: 0 })];
  const due = announced({ list, done: {} }, "2026-12-27").filter((d) => d.day === "2026-12-28");
  assert.deepEqual(due.map((d) => d.title), ["Arriendo", "Sueldo"]);
  const one = noticeFor([], "hoy", "2026-12-28", [due[0]])!;
  assert.deepEqual([one.title, one.open, one.buttons], ["Arriendo vence hoy", "dinero", [{ link: "pago/p/2026-12-28", label: "Ya lo pagué" }]]);
  assert.deepEqual(noticeFor([], "man", "2026-12-28", [due[1]])!.buttons, [{ link: "dinero", label: "Ver en Dinero" }]);
  assert.equal(noticeFor([], "man", "2026-12-28", [due[1]])!.title, "Sueldo llega mañana");
  const all = noticeFor([task], "hoy", "2026-12-28", due)!;
  assert.deepEqual([all.title, all.body, all.open, all.buttons.map((b) => b.label)], ["1 tarea, 1 pago y 1 ingreso para hoy", "Llamar, Arriendo, Sueldo", "tareas", ["Ver tareas", "Ver en Dinero"]]);
  assert.ok(!JSON.stringify([one, all]).includes("45"));
  // Each at 8:00 am and 7:00 pm of the clock on the wall, also where the clocks change.
  const zone = process.env.TZ;
  for (const place of ["America/Bogota", "Europe/Madrid", "Pacific/Auckland", "America/Santiago"]) {
    process.env.TZ = place;
    for (const start of ["2026-12-31", "2026-03-29", "2026-10-25", "2026-09-06"]) {
      const now = new Date(`${start.slice(0, 7)}-01T12:00:00`);
      const at = notices([], DEFAULT_SETTINGS, now, announced({ list: [pay({ starts_on: start })], done: {} }, dayOf(now))).slice(0, 2).map((n) => new Date(n.at));
      assert.deepEqual(at.map((d) => [d.getHours(), d.getMinutes()]), [[19, 0], [8, 0]], `${place} ${start}`);
      assert.equal(dayOf(at[1]), start);
    }
  }
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});
