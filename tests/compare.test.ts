import assert from "node:assert/strict";
import { test } from "node:test";
import { average, categoryGrid, changes, comparison, daily, roundPesos, running } from "../src/compare.ts";
import { buckets, END, periodAt, totals, type Period } from "../src/money.ts";
import type { Movement } from "../src/notebook.ts";

let n = 0;
const move = (kind: Movement["kind"], day: string, amount: number, category_id: string | null = null): Movement =>
  ({ id: `m${++n}`, kind, day, detail: "", amount, account_id: "ban", to_account_id: kind === "traslado" ? "efe" : null, category_id, created_at: `${day}T00:00:00Z` });
const ends = (p: Period, today: string, then?: Period) => {
  const c = comparison(p, today, then);
  return c && [c.now.to, `${c.then.from} ${c.then.to}`, c.partial];
};
const month = (day: string) => periodAt("mes", day);

test("a period that is still going is compared up to the same day", () => {
  assert.deepEqual(ends(month("2026-12-01"), "2026-12-27"), ["2026-12-27", "2026-11-01 2026-11-27", true]);
  assert.deepEqual(ends(month("2027-01-01"), "2027-01-05"), ["2027-01-05", "2026-12-01 2026-12-05", true]);
  assert.deepEqual(ends(periodAt("año", "2026-01-01"), "2026-12-27"), ["2026-12-27", "2025-01-01 2025-12-27", true]);
  assert.deepEqual(ends({ unit: "otro", from: "2026-10-01", to: "2026-12-31" }, "2026-11-15"), ["2026-11-15", "2026-07-01 2026-08-15", true]);
  assert.deepEqual(ends({ unit: "otro", from: "2026-12-10", to: "2026-12-19" }, "2026-12-12"), ["2026-12-12", "2026-11-30 2026-12-02", true]);
});

test("months of other lengths and leap days end where they can", () => {
  assert.deepEqual(ends(month("2027-03-01"), "2027-03-30"), ["2027-03-30", "2027-02-01 2027-02-28", true]);
  assert.deepEqual(ends(month("2028-03-01"), "2028-03-30"), ["2028-03-30", "2028-02-01 2028-02-29", true]);
  assert.deepEqual(ends(month("2027-02-01"), "2027-02-27"), ["2027-02-27", "2027-01-01 2027-01-27", true]);
  assert.deepEqual(ends(periodAt("año", "2028-01-01"), "2028-02-29"), ["2028-02-29", "2027-01-01 2027-02-28", true]);
  // On its last day, or once it is over, the whole period counts.
  assert.deepEqual(ends(month("2027-02-01"), "2027-02-28"), ["2027-02-28", "2027-01-01 2027-01-31", false]);
  assert.deepEqual(ends(month("2026-11-01"), "2026-12-27"), ["2026-11-30", "2026-10-01 2026-10-31", false]);
});

test("a finished month against the one still going stops on the same day too", () => {
  assert.deepEqual(ends(month("2026-10-01"), "2026-12-27", month("2026-12-01")), ["2026-10-27", "2026-12-01 2026-12-27", true]);
  assert.deepEqual(ends(month("2027-02-01"), "2027-03-30", month("2027-03-01")), ["2027-02-28", "2027-03-01 2027-03-30", true]);
  assert.equal(ends(periodAt("todo", ""), "2026-12-27"), undefined);
  assert.equal(ends({ unit: "otro", from: "2026-12-01", to: END }, "2026-12-27"), undefined);
});

const movements = [
  move("gasto", "2026-11-05", 100, "com"), move("gasto", "2026-11-30", 900, "com"), move("gasto", "2026-11-10", 50, "gym"), move("ingreso", "2026-11-01", 5000, "sue"),
  move("gasto", "2026-12-05", 130, "com"), move("gasto", "2026-12-29", 1000, "com"), move("gasto", "2026-12-06", 70), move("ingreso", "2026-12-01", 5000, "sue"),
  move("traslado", "2026-12-05", 9999), move("ajuste", "2026-12-05", -9999),
];

test("what went up and down: totals as in Excel, differences up to today, and what is no longer spent", () => {
  const december = month("2026-12-01"), list = changes(movements, december, comparison(december, "2026-12-27"));
  assert.deepEqual(list.map((c) => [c.id, c.total, c.before, c.more]), [["com", 1130, 100, 30], [null, 70, 0, 70], ["gym", 0, 50, -50]]);
  assert.equal(list.reduce((sum, c) => sum + c.total, 0), totals(movements.filter((m) => m.day > "2026-12")).spending.total);
  assert.deepEqual(changes(movements, december).map((c) => [c.id, c.more]), [["com", 0], [null, 0]]);
  assert.deepEqual(changes([], december, comparison(december, "2026-12-27")), []);
});

test("days add up to the month, without transfers or adjustments", () => {
  const days = daily(movements, "2026-12");
  assert.equal(days.length, 31);
  assert.equal(daily([], "2028-02").length, 29);
  assert.deepEqual([running(days, "spending").pop(), running(days, "income").pop()], [1200, 5000]);
  const now = running(days, "spending", "2026-12-27");
  assert.deepEqual([now.length, now[3], now[4], now[26]], [27, 0, 130, 200]);
});

test("the calendar of a year has the same totals as its months", () => {
  const list = buckets(movements, periodAt("año", "2026-01-01"), "2026-12-27");
  const grid = categoryGrid(movements, list.map((b) => b.id));
  assert.deepEqual(grid.map((r) => [r.id, r.total, r.values[10], r.values[11]]), [["com", 2130, 1000, 1130], [null, 70, 0, 70], ["gym", 50, 50, 0]]);
  list.forEach((b, i) => assert.equal(grid.reduce((sum, r) => sum + r.values[i], 0), b.spending));
  assert.equal(average(list), 1125);
  assert.deepEqual(categoryGrid(movements, ["2025", "2026"])[0].values, [0, 2130]);
  assert.deepEqual([categoryGrid(movements, []), average([])], [[], 0]);
});

test("short amounts never say a thousand thousands", () => {
  assert.deepEqual([0, 999, 1000, 35_499, 999_499, 999_500, 1_250_000, 12_000_000, 999_960_000_000, -45_000].map(roundPesos), ["0", "999", "1 mil", "35 mil", "999 mil", "1 M", "1,3 M", "12 M", "1 B", "-45 mil"]);
});

test("ten thousand movements are compared in a moment", () => {
  const many = Array.from({ length: 10_000 }, (_, i) => move(i % 9 ? "gasto" : "ingreso", `2026-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`, i + 1, `c${i % 20}`));
  const start = performance.now(), p = periodAt("año", "2026-01-01");
  changes(many, p, comparison(p, "2026-12-27"));
  categoryGrid(many, buckets(many, p, "2026-12-27").map((b) => b.id));
  daily(many, "2026-12");
  assert.ok(performance.now() - start < 300, `${performance.now() - start} ms`);
});
