import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addMonths, balance, buckets, chartScale, END, inside, lastDay, lastMonths, limitHint, limitState, matching, monthlyAverage, monthOf, monthTitle, movementRows, movementsCsv, movePeriod, NO_FILTER, NONE,
  periodAt, periodTitle, pesos, previousPeriod, readPesos, shortPesos, signed, spentIn, totals, workbook,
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
const rows = (f: Partial<Filter> = {}, by: Parameters<typeof movementRows>[2]["by"] = "day", up = true) => movementRows(ledger, matching(ledger, { ...NO_FILTER, ...f }), f.accounts ?? [], { by, up });
const monthTotals = (month: string) => totals(ledger.movements.filter((m) => monthOf(m.day) === month));

test("balances carry over months and years, and leave out what is dated later", () => {
  assert.equal(balance(bank, ledger.movements, "2026-11-29"), 100_000);
  assert.equal(balance(bank, ledger.movements, "2026-12-31"), 100_000 + 2_000_000 - 30_000 - 200_000);
  assert.equal(balance(cash, ledger.movements, "2026-12-31"), 200_000 - 50_000 - 7_000);
  assert.equal(balance(cash, ledger.movements, "2027-01-01"), 133_000);
});

test("a month has its first and last day, without transfers or adjustments", () => {
  const { income, spending } = monthTotals("2026-12");
  assert.equal(income.total, 0);
  assert.equal(spending.total, 80_000);
  assert.deepEqual(spending.categories, [{ id: "com", total: 80_000, count: 2, percent: 100 }]);
  assert.equal(monthTotals("2026-11").income.total, 2_000_000);
  assert.deepEqual(monthTotals("2027-01").spending.categories.map((c) => c.id), [null]);
});

test("months cross the year and know their length", () => {
  assert.deepEqual([addMonths("2026-12", 1), addMonths("2027-01", -1), addMonths("2026-06", -18)], ["2027-01", "2026-12", "2024-12"]);
  assert.deepEqual(["2026-02", "2028-02", "2026-12"].map(lastDay), ["2026-02-28", "2028-02-29", "2026-12-31"]);
  assert.equal(monthTitle("2026-09"), "Septiembre 2026");
  const months = (month: string) => buckets(ledger.movements, periodAt("mes", `${month}-01`), "2027-01-15").map((b) => b.id);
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
  assert.deepEqual([99_999, 28_500, 0].map((spent) => [limitState(spent, 100_000).percent, limitState(spent, 100_000).text]), [[99, "Queda el 1 %, $1"], [28, "Queda el 72 %, $71.500"], [0, "Queda el 100 %, $100.000"]]);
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
  assert.deepEqual(titles(rows({ kinds: ["traslado"] })), ["Traslado"]);
  assert.deepEqual(titles(rows({ categories: [NONE] })), ["=1+1"]);
  assert.deepEqual(titles(rows({ min: 30_000, max: 50_000 })), ["Almuerzo", "Café; pan"]);
  assert.deepEqual(rows({}, "amount").map((r) => r.amount), ["-$50.000", "-$30.000", "-$10.000", "-$7.000", "$200.000", "+$2.000.000"]);
  assert.equal(rows({}, "account")[0].account, "Banco");
  assert.equal(rows({}, "category", false)[0].category, "Traslado");
  assert.equal(rows({}, "day", false)[0].title, "=1+1");
});

test("the total leaves out transfers and adjustments, except for one account", () => {
  const total = (f: Partial<Filter>) => rows(f).reduce((sum, r) => sum + r.counts, 0);
  assert.equal(total({}), 2_000_000 - 30_000 - 50_000 - 10_000);
  assert.equal(total({ accounts: ["efe"] }), balance(cash, ledger.movements, "9999-12-31"));
  assert.equal(rows({ accounts: ["efe"] })[0].amount, "+$200.000");
});

test("the CSV keeps every movement, quotes what it must and defuses formulas", () => {
  const lines = movementsCsv(ledger).split("\r\n");
  assert.equal(lines[0], "\ufeffFecha;Tipo;Detalle;Categoría;Cuenta;Cuenta de destino;Valor");
  assert.equal(lines[3], "2026-12-02;Traslado;Traslado;Traslado;Banco;Efectivo;200000");
  assert.equal(lines[4], '2026-12-31;Gasto;"Café; pan";Comida;Efectivo;;-50000');
  assert.equal(lines[6], "2027-01-01;Gasto;'=1+1;Sin categoría;Efectivo;;-10000");
  assert.equal(lines.length, 8);
});

test("filters combine, and each list takes any of its items", () => {
  const titles = (f: Partial<Filter>) => rows(f).map((r) => r.title);
  assert.deepEqual(titles({ categories: ["com", "sue"], accounts: ["ban"] }), ["Sueldo de noviembre", "Almuerzo"]);
  assert.deepEqual(titles({ categories: [NONE, "com"], from: "2026-12-31" }), ["Café; pan", "=1+1"]);
  assert.deepEqual(titles({ kinds: ["gasto", "ajuste"], accounts: ["efe"], max: 10_000 }), ["Ajuste", "=1+1"]);
  // Seen from both accounts, a transfer between them changes nothing.
  assert.deepEqual(rows({ accounts: ["ban", "efe"], kinds: ["traslado"] }).map((r) => [r.amount, r.counts]), [["$200.000", 0]]);
});

test("periods know their neighbours, across years and leap days", () => {
  const span = (p?: { from: string; to: string }) => p && `${p.from} ${p.to}`;
  assert.equal(span(periodAt("mes", "2028-02-10")), "2028-02-01 2028-02-29");
  assert.equal(span(movePeriod(periodAt("mes", "2026-12-31"), 1)), "2027-01-01 2027-01-31");
  assert.equal(span(movePeriod(periodAt("año", "2026-06-01"), -1)), "2025-01-01 2025-12-31");
  assert.equal(span(lastMonths(3, "2027-01-31")), "2026-11-01 2027-01-31");
  assert.equal(span(previousPeriod(lastMonths(3, "2027-01-31"))), "2026-08-01 2026-10-31");
  assert.equal(span(previousPeriod({ unit: "otro", from: "2028-03-01", to: "2028-03-07" })), "2028-02-23 2028-02-29");
  assert.equal(previousPeriod(periodAt("todo", "2026-12-01")), undefined);
  assert.equal(previousPeriod({ unit: "otro", from: "2026-12-01", to: END }), undefined);
  assert.equal(previousPeriod({ unit: "otro", from: "2026-12-02", to: "2026-12-01" }), undefined);
  assert.ok(previousPeriod({ unit: "otro", from: "9999-12-01", to: "9999-12-30" }), "the last month there is does not loop");
  assert.deepEqual(["2026-12-01", "2026-12-31", "2027-01-01"].map((d) => inside(periodAt("mes", "2026-12-15"), d)), [true, true, false]);
  assert.deepEqual([periodAt("mes", "2026-12-01"), periodAt("año", "2026-12-01"), periodAt("todo", ""), lastMonths(2, "2027-01-05")].map(periodTitle), ["Diciembre 2026", "2026", "Todo", "1 dic 2026 a 31 ene 2027"]);
});

test("the chart goes by month or by year, and the average only counts months with movements", () => {
  const ids = (p: Parameters<typeof buckets>[1], list = ledger.movements) => buckets(list, p, "2027-01-15").map((b) => b.id);
  assert.deepEqual([ids(periodAt("año", "2026-05-05")).length, ids(periodAt("año", "2026-05-05"))[11]], [12, "2026-12"]);
  assert.deepEqual(ids(periodAt("todo", "")), ["2026", "2027"]);
  assert.equal(ids(periodAt("todo", ""), ledger.movements.slice(0, 5)).length, 12);
  assert.deepEqual(ids({ unit: "otro", from: "2026-11-15", to: "2027-01-31" }), ["2026-11", "2026-12", "2027-01"]);
  assert.deepEqual(ids(periodAt("todo", ""), []), []);
  assert.ok(ids(periodAt("todo", ""), [...ledger.movements, move("gasto", "0202-01-01", 1)]).length <= 12);
  assert.deepEqual(buckets(ledger.movements, periodAt("año", "2026-01-01"), "2027-01-15")[11], { id: "2026-12", income: 0, spending: 80_000 });
  assert.deepEqual(monthlyAverage(ledger.movements), { months: 3, income: 666_667, spending: 30_000 });
});

test("the Excel numbers add up to those of the app, whatever was filtered", () => {
  const today = "2026-12-31";
  const twins: Ledger = {
    accounts: [...ledger.accounts, { ...account("old", "banco"), deleted_at: "x" }],
    categories: [...ledger.categories, category("dup", "COMIDA", "gasto")],
    movements: [...ledger.movements, move("gasto", "2026-12-03", 1_000, { account_id: "old", category_id: "dup" })],
  };
  for (const f of [{}, { from: "2026-12-01", to: "2026-12-31" }, { accounts: ["efe"] }, { kinds: ["traslado" as const] }, { text: "nada" }]) {
    const list = matching(twins, { ...NO_FILTER, ...f });
    const book = workbook(twins, list, today, { title: "", notes: [] }, false);
    const t = totals(list);
    assert.deepEqual([book.income, book.spending], [t.income.total, t.spending.total]);
    assert.equal(book.months.reduce((n, m) => n + m.spending, 0), t.spending.total);
    assert.equal(book.spending_by.reduce((n, c) => n + c.total, 0), t.spending.total);
    for (const a of book.accounts) assert.equal(a.before + a.income - a.spending + a.received - a.sent + a.adjusted, a.balance);
    assert.equal(book.accounts.find((a) => a.name === "Efectivo")!.balance, balance(cash, twins.movements, today));
  }
  const book = workbook(twins, twins.movements, today, { title: "", notes: [] }, false);
  assert.equal(book.accounts[0].before, 100_000, "with everything in, only the opening balance is left");
  // Excel does not tell capitals apart.
  assert.deepEqual([book.accounts[2].name, ...book.spending_by.map((c) => c.name)], ["banco (2)", "Comida", "Sin categoría", "COMIDA (2)"]);
});

test("ten thousand movements are filtered and sorted in a moment", () => {
  const many = Array.from({ length: 10_000 }, (_, i) => move("gasto", `20${20 + (i % 7)}-${String((i % 12) + 1).padStart(2, "0")}-10`, i + 1, { detail: `Compra número ${i}`, category_id: "com" }));
  const big = { ...ledger, movements: many }, start = performance.now();
  assert.equal(movementRows(big, matching(big, { ...NO_FILTER, text: "número compra" }), [], { by: "detail", up: true }).length, 10_000);
  assert.ok(performance.now() - start < 1500);
});
