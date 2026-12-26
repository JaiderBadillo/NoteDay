import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addMonths, balance, chartScale, lastDay, limitHint, limitState, monthTitle, monthTotals, movementRows, movementsCsv, pesos, readPesos, shortPesos, signed, sixMonths, spentIn,
  type Filter, type Ledger,
} from "../src/money.ts";
import type { Movement } from "../src/notebook.ts";

const account = (id: string, name: string, opening = 0) => ({ id, name, opening, archived_at: null, deleted_at: null });
const category = (id: string, name: string, kind: "gasto" | "ingreso", color = 0) => ({ id, name, kind, color, monthly_limit: null, deleted_at: null });
let n = 0;
const move = (kind: Movement["kind"], day: string, amount: number, rest: Partial<Movement> = {}): Movement =>
  ({ id: `m${++n}`, kind, day, detail: "", amount, account_id: "ban", to_account_id: null, category_id: null, created_at: `2026-01-01T00:00:${String(n).padStart(2, "0")}Z`, ...rest });

const ledger: Ledger = {
  accounts: [account("ban", "Banco", 100_000), account("efe", "Efectivo")],
  categories: [category("com", "Comida", "gasto"), category("sue", "Sueldo", "ingreso")],
  movements: [
    move("ingreso", "2026-11-30", 2_000_000, { category_id: "sue", detail: "Sueldo de noviembre" }),
    move("gasto", "2026-12-01", 30_000, { category_id: "com", detail: "Almuerzo" }),
    move("traslado", "2026-12-02", 200_000, { to_account_id: "efe" }),
    move("gasto", "2026-12-31", 50_000, { category_id: "com", account_id: "efe", detail: "Café; pan" }),
    move("ajuste", "2026-12-31", -7_000, { account_id: "efe" }),
    move("gasto", "2027-01-01", 10_000, { account_id: "efe", detail: "=1+1" }),
  ],
};
const [bank, cash] = ledger.accounts;
const all: Filter = { from: "", to: "9999-12-31", text: "", category: "", account: "", min: null, max: null };
const rows = (f: Partial<Filter> = {}, by: Parameters<typeof movementRows>[2]["by"] = "day", up = true) => movementRows(ledger, { ...all, ...f }, { by, up });

test("balances carry over months and years, and leave out what is dated later", () => {
  assert.equal(balance(bank, ledger.movements, "2026-11-29"), 100_000);
  assert.equal(balance(bank, ledger.movements, "2026-12-31"), 100_000 + 2_000_000 - 30_000 - 200_000);
  assert.equal(balance(cash, ledger.movements, "2026-12-31"), 200_000 - 50_000 - 7_000);
  assert.equal(balance(cash, ledger.movements, "2027-01-01"), 133_000);
});

test("a month has its first and last day, without transfers or adjustments", () => {
  const { income, spending } = monthTotals(ledger.movements, "2026-12");
  assert.equal(income.total, 0);
  assert.equal(spending.total, 80_000);
  assert.deepEqual(spending.categories, [{ id: "com", total: 80_000, count: 2, percent: 100 }]);
  assert.equal(monthTotals(ledger.movements, "2026-11").income.total, 2_000_000);
  assert.deepEqual(monthTotals(ledger.movements, "2027-01").spending.categories.map((c) => c.id), [null]);
});

test("months cross the year and know their length", () => {
  assert.deepEqual([addMonths("2026-12", 1), addMonths("2027-01", -1), addMonths("2026-06", -18)], ["2027-01", "2026-12", "2024-12"]);
  assert.deepEqual(["2026-02", "2028-02", "2026-12"].map(lastDay), ["2026-02-28", "2028-02-29", "2026-12-31"]);
  assert.equal(monthTitle("2026-09"), "Septiembre 2026");
  const months = (month: string) => sixMonths(ledger.movements, month, "2027-01").map((m) => m.month);
  assert.deepEqual(months("2027-01"), ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01"]);
  assert.deepEqual(months("2026-08"), months("2027-01"));
  assert.equal(months("2026-07").at(-1), "2026-07");
  assert.equal(months("2027-02").at(-1), "2027-02");
});

test("limits warn from 80 % and when passed, only for that category and month", () => {
  assert.equal(spentIn(ledger.movements, "com", "2026-12"), 80_000);
  assert.deepEqual([79_999, 80_000, 100_000, 100_001].map((spent) => limitState(spent, 100_000).state), ["bien", "cerca", "cerca", "pasado"]);
  assert.equal(limitState(100_001, 100_000).text, "Te pasaste por $1");
  assert.equal(limitState(100_000, 100_000).text, "Llegaste al límite");
  assert.equal(limitHint("Comida", 80_000, 100_000, 30_000).text, "Con este gasto te pasas por $10.000 del límite de Comida.");
  assert.equal(limitHint("Comida", 0, 100_000, 0).text, "Te quedan $100.000 en Comida.");
});

test("pesos are written and read as whole numbers", () => {
  assert.deepEqual([0, 999, 1000, 1234567, -45000].map(pesos), ["$0", "$999", "$1.000", "$1.234.567", "-$45.000"]);
  assert.equal(signed(5000), "+$5.000");
  assert.deepEqual(["$1.500", "1500", "", "$", "-$2.000", "$-2.000"].map((t) => readPesos(t)), [1500, 1500, null, null, -2000, -2000]);
  assert.deepEqual(["15.000,50", "1.500.000", "$ 20,000.00"].map((t) => readPesos(t, true)), [15000, 1500000, 20000]);
  // Not when typing: "$1.000" becomes "$1.00" after one backspace.
  assert.equal(readPesos("$1.00"), 100);
  for (const max of [0, 1, 50_000, 200_001, 2_800_000, 999_999_999_999]) {
    const { step, lines } = chartScale(max);
    assert.ok(step * lines >= max && lines <= 4 && Number.isInteger(step), `${max}: ${step} x ${lines}`);
  }
  assert.deepEqual([0, 250_000, 2_500_000].map(shortPesos), ["0", "250 mil", "2,5 M"]);
});

test("the table filters and sorts by every column", () => {
  const titles = (list: ReturnType<typeof rows>) => list.map((r) => r.title);
  assert.deepEqual(titles(rows({ from: "2026-12-01", to: "2026-12-31" })), ["Almuerzo", "Traslado", "Café; pan", "Ajuste"]);
  assert.deepEqual(titles(rows({ text: "cafe" })), ["Café; pan"]);
  assert.deepEqual(titles(rows({ category: "traslado" })), ["Traslado"]);
  assert.deepEqual(titles(rows({ category: "gasto" })), ["=1+1"]);
  assert.deepEqual(titles(rows({ min: 30_000, max: 50_000 })), ["Almuerzo", "Café; pan"]);
  assert.deepEqual(rows({}, "amount").map((r) => r.amount), ["-$50.000", "-$30.000", "-$10.000", "-$7.000", "$200.000", "+$2.000.000"]);
  assert.equal(rows({}, "account")[0].account, "Banco");
  assert.equal(rows({}, "category", false)[0].category, "Traslado");
  assert.equal(rows({}, "day", false)[0].title, "=1+1");
});

test("the total leaves out transfers and adjustments, except for one account", () => {
  const total = (f: Partial<Filter>) => rows(f).reduce((sum, r) => sum + r.counts, 0);
  assert.equal(total({}), 2_000_000 - 30_000 - 50_000 - 10_000);
  assert.equal(total({ account: "efe" }), balance(cash, ledger.movements, "9999-12-31"));
  assert.equal(rows({ account: "efe" })[0].amount, "+$200.000");
});

test("the CSV keeps every movement, quotes what it must and defuses formulas", () => {
  const lines = movementsCsv(ledger).split("\r\n");
  assert.equal(lines[0], "\ufeffFecha;Tipo;Detalle;Categoría;Cuenta;Cuenta de destino;Valor");
  assert.equal(lines[3], "2026-12-02;Traslado;Traslado;Traslado;Banco;Efectivo;200000");
  assert.equal(lines[4], '2026-12-31;Gasto;"Café; pan";Comida;Efectivo;;-50000');
  assert.equal(lines[6], "2027-01-01;Gasto;'=1+1;Sin categoría;Efectivo;;-10000");
  assert.equal(lines.length, 8);
});
