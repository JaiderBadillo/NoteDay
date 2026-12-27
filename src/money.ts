import { addDays, dayNumber, MONTHS } from "./agenda.ts";
import type { Account, MoneyCategory, Movement } from "./notebook.ts";

/** Every amount here is a whole number of pesos. Only percentages and bar lengths are ever divided. */
export interface Ledger {
  /** Deleted ones too. */
  accounts: Account[];
  categories: MoneyCategory[];
  movements: Movement[];
}

export const pesos = (n: number) => `${n < 0 ? "-" : ""}$${String(Math.abs(n)).replace(/\B(?=(\d{3})+$)/g, ".")}`;
export const signed = (n: number) => (n > 0 ? "+" : "") + pesos(n);

/** What someone typed or pasted, or null if it has no digits. Pasted cents are dropped, not read as thousands. */
export function readPesos(text: string, pasted = false): number | null {
  const digits = (pasted ? text.trim().replace(/[.,]\d{1,2}$/, "") : text).replace(/\D/g, "").slice(0, 12);
  if (!digits) return null;
  return /^\s*\$?\s*-/.test(text) && Number(digits) ? -Number(digits) : Number(digits);
}

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

// --- Months, as "YYYY-MM" ---

export const monthOf = (day: string) => day.slice(0, 7);
export function addMonths(month: string, n: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 + n;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
}
export const lastDay = (month: string) => `${month}-${new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate()}`;
const monthName = (month: string) => MONTHS[Number(month.slice(5)) - 1];
export const monthTitle = (month: string) => `${monthName(month)[0].toUpperCase()}${monthName(month).slice(1)} ${month.slice(0, 4)}`;
export const shortMonth = (month: string) => monthTitle(month).slice(0, 3);
export const shortDay = (day: string) => `${dayNumber(day)} ${monthName(monthOf(day)).slice(0, 3)}`;

// --- Balances ---

/** What a movement adds to an account, or takes from it. */
export function effect(m: Movement, account: string): number {
  if (m.kind === "traslado") return (m.to_account_id === account ? m.amount : 0) - (m.account_id === account ? m.amount : 0);
  if (m.account_id !== account) return 0;
  return m.kind === "gasto" ? -m.amount : m.amount;
}

/** Up to `today`: what is dated later has not happened yet. */
export const balance = (account: Account, movements: Movement[], today: string) =>
  account.opening + sum(movements.filter((m) => m.day <= today).map((m) => effect(m, account.id)));

export const inUse = (a: Account) => !a.archived_at && !a.deleted_at;

// --- Months in numbers ---

export interface CategoryTotal {
  /** Null for movements without a category. */
  id: string | null;
  total: number;
  count: number;
  /** Rounded, over all the movements of its kind. */
  percent: number;
}

/** Transfers and adjustments are neither income nor spending. */
export function totals(movements: Movement[]) {
  const of = (kind: MoneyCategory["kind"]) => {
    const list = movements.filter((m) => m.kind === kind);
    const total = sum(list.map((m) => m.amount));
    const groups = new Map<string | null, { total: number; count: number }>();
    for (const m of list) {
      const group = groups.get(m.category_id) ?? { total: 0, count: 0 };
      groups.set(m.category_id, { total: group.total + m.amount, count: group.count + 1 });
    }
    const categories: CategoryTotal[] = [...groups].map(([id, g]) => ({ id, ...g, percent: Math.round((g.total * 100) / total) }));
    return { total, categories: categories.sort((a, b) => b.total - a.total) };
  };
  return { income: of("ingreso"), spending: of("gasto") };
}

// --- Periods ---

export const END = "9999-12-31";
export type Unit = "mes" | "año" | "todo" | "otro";
/** `from` and `to` are both inside. Without a start it is empty, without an end it is END. */
export interface Period {
  unit: Unit;
  from: string;
  to: string;
}

/** The month or year that `day` is in. */
export function periodAt(unit: Unit, day: string): Period {
  if (unit === "mes") return { unit, from: `${monthOf(day)}-01`, to: lastDay(monthOf(day)) };
  if (unit === "año") return { unit, from: `${day.slice(0, 4)}-01-01`, to: `${day.slice(0, 4)}-12-31` };
  return { unit, from: "", to: END };
}
export const movePeriod = (p: Period, n: number) => periodAt(p.unit, `${addMonths(monthOf(p.from), p.unit === "año" ? 12 * n : n)}-01`);
/** This month and the ones before it. */
export const lastMonths = (n: number, today: string): Period => ({ unit: "otro", from: `${addMonths(monthOf(today), 1 - n)}-01`, to: lastDay(monthOf(today)) });
export const inside = (p: Pick<Period, "from" | "to">, day: string) => day >= p.from && day <= p.to;

export function periodTitle(p: Period): string {
  if (p.unit === "mes") return monthTitle(monthOf(p.from));
  if (p.unit === "año") return p.from.slice(0, 4);
  const date = (day: string) => `${shortDay(day)} ${day.slice(0, 4)}`;
  if (p.from && p.to !== END) return `${date(p.from)} a ${date(p.to)}`;
  return p.from ? `Desde el ${date(p.from)}` : p.to !== END ? `Hasta el ${date(p.to)}` : "Todo";
}

/** The one just before, as long: whole months go with whole months. None if it has no start or no end. */
export function previousPeriod(p: Period): Period | undefined {
  if (p.unit === "mes" || p.unit === "año") return movePeriod(p, -1);
  if (!p.from || p.to === END || p.from > p.to) return;
  const first = monthOf(p.from), last = monthOf(p.to);
  if (p.from.endsWith("-01") && p.to === lastDay(last)) return { unit: "otro", from: `${addMonths(first, -monthsBetween(first, last).length)}-01`, to: lastDay(addMonths(first, -1)) };
  const days = Math.round((Date.parse(p.to) - Date.parse(p.from)) / 86_400_000) + 1;
  return { unit: "otro", from: addDays(p.from, -days), to: addDays(p.from, -1) };
}

/** Both included. */
function monthsBetween(first: string, last: string) {
  const index = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5));
  return Array.from({ length: Math.max(0, index(last) - index(first) + 1) }, (_, i) => addMonths(first, i));
}

export interface Bucket {
  /** "YYYY-MM" or "YYYY". */
  id: string;
  income: number;
  spending: number;
}
export const isReal = (m: Movement) => m.kind === "gasto" || m.kind === "ingreso";

/** Income and spending added up by the first letters of the date: 7 for months, 4 for years. */
function groupBy(movements: Movement[], letters: 4 | 7) {
  const groups = new Map<string, Bucket>();
  for (const m of movements) {
    if (!isReal(m)) continue;
    const id = m.day.slice(0, letters);
    const group = groups.get(id) ?? { id, income: 0, spending: 0 };
    group[m.kind === "ingreso" ? "income" : "spending"] += m.amount;
    groups.set(id, group);
  }
  return groups;
}

/** The columns of the chart. One month is shown among six: the ones that end today, or others if they would leave it out. */
export function buckets(movements: Movement[], p: Period, today: string): Bucket[] {
  const now = monthOf(today), month = monthOf(p.from);
  const wanted = (ids: string[], groups: Map<string, Bucket>) => ids.map((id) => groups.get(id) ?? { id, income: 0, spending: 0 });
  if (p.unit === "mes") {
    const last = month > now || month < addMonths(now, -5) ? month : now;
    return wanted(monthsBetween(addMonths(last, -5), last), groupBy(movements, 7));
  }
  const here = movements.filter((m) => inside(p, m.day));
  const months = groupBy(here, 7), years = groupBy(here, 4);
  if (p.unit === "año") return wanted(monthsBetween(`${month.slice(0, 4)}-01`, `${month.slice(0, 4)}-12`), months);
  const used = [...months.keys()].sort();
  if (!used.length) return [];
  if (p.unit === "todo" && years.size === 1) return wanted(monthsBetween(`${used[0].slice(0, 4)}-01`, `${used[0].slice(0, 4)}-12`), months);
  const first = p.from ? month : used[0], last = p.to === END ? used[used.length - 1] : monthOf(p.to);
  if (p.unit === "otro" && last < addMonths(first, 12)) return wanted(monthsBetween(first, last), months);
  const list = [...years.keys()].sort(), span = Number(list[list.length - 1]) - Number(list[0]);
  // A mistyped year would ask for hundreds of empty columns.
  return wanted(span < 12 ? Array.from({ length: span + 1 }, (_, i) => String(Number(list[0]) + i)) : list.slice(-12), years);
}

/** Per month, over the months that have income or spending. */
export function monthlyAverage(movements: Movement[]) {
  const list = [...groupBy(movements, 7).values()];
  const per = (total: number) => (list.length ? Math.round(total / list.length) : 0);
  return { months: list.length, income: per(sum(list.map((b) => b.income))), spending: per(sum(list.map((b) => b.spending))) };
}

/** The distance between the lines of a chart with at most five of them, and how many there are. */
export function chartScale(max: number): { step: number; lines: number } {
  let step = 50_000;
  for (let i = 0; max > step * 4; i++) step = i % 3 === 1 ? (step / 2) * 5 : step * 2;
  return { step, lines: Math.max(1, Math.ceil(max / step)) };
}
export function shortPesos(n: number): string {
  for (const [size, name] of [[1e12, "B"], [1e6, "M"], [1e3, "mil"]] as const) if (n >= size) return `${String(n / size).replace(".", ",")} ${name}`;
  return String(n);
}

// --- Limits ---

export interface LimitState {
  spent: number;
  limit: number;
  left: number;
  /** Spent, rounded so that 100 is only said when all of it is. */
  percent: number;
  state: "bien" | "cerca" | "pasado";
  text: string;
}
/** Near the limit from 80 %. */
export function limitState(spent: number, limit: number): LimitState {
  const left = limit - spent;
  const near = spent * 5 >= limit * 4;
  const percent = Math[left < 0 ? "ceil" : "floor"]((spent * 100) / limit);
  const text = left < 0 ? `Te pasaste por ${pesos(-left)}` : left === 0 ? "Llegaste al límite" : `Queda el ${100 - percent} %, ${pesos(left)}`;
  return { spent, limit, left, percent, state: left < 0 ? "pasado" : near ? "cerca" : "bien", text };
}
export const spentIn = (movements: Movement[], category: string, month: string) =>
  sum(movements.filter((m) => m.kind === "gasto" && m.category_id === category && monthOf(m.day) === month).map((m) => m.amount));

/** What a new expense would do to its category's limit. */
export function limitHint(name: string, spent: number, limit: number, amount: number): LimitState {
  const s = limitState(spent + amount, limit);
  const text = !amount
    ? s.left < 0 ? `Ya pasaste el límite de ${name} por ${pesos(-s.left)}.` : `Te quedan ${pesos(s.left)} en ${name}.`
    : s.left < 0 ? `Con este gasto te pasas por ${pesos(-s.left)} del límite de ${name}.` : `Después de este gasto te quedan ${pesos(s.left)} en ${name}.`;
  return { ...s, text };
}

// --- The table ---

export type Column = "day" | "detail" | "category" | "account" | "amount";
/** Empty lists and texts leave everything in. */
export interface Filter {
  from: string;
  to: string;
  text: string;
  kinds: Movement["kind"][];
  /** Ids, or NONE for expenses and income without a category. */
  categories: string[];
  accounts: string[];
  min: number | null;
  max: number | null;
}
export const NONE = "sin";
export const NO_FILTER: Filter = { from: "", to: END, text: "", kinds: [], categories: [], accounts: [], min: null, max: null };
export interface MovementRow {
  movement: Movement;
  title: string;
  category: string;
  /** Undefined without one. */
  color: number | undefined;
  account: string;
  /** The number in the table. A transfer has no sign unless it changes what the chosen accounts have. */
  value: number;
  amount: string;
  /** What it adds to the total: transfers and adjustments only count when looking at some accounts. */
  counts: number;
}

export const NAMES = { gasto: "Gasto", ingreso: "Ingreso", traslado: "Traslado", ajuste: "Ajuste" };
const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The movements that pass every filter. */
export function matching(ledger: Ledger, filter: Filter): Movement[] {
  const categories = new Map(ledger.categories.map((c) => [c.id, c.name]));
  const words = plain(filter.text).split(/\s+/).filter(Boolean);
  const title = (m: Movement) => m.detail || (m.category_id && categories.get(m.category_id)) || NAMES[m.kind];
  return ledger.movements.filter((m) => inside(filter, m.day)
    && (!filter.kinds.length || filter.kinds.includes(m.kind))
    && (!filter.categories.length || (isReal(m) && filter.categories.includes(m.category_id ?? NONE)))
    && (!filter.accounts.length || filter.accounts.includes(m.account_id) || (m.to_account_id !== null && filter.accounts.includes(m.to_account_id)))
    && Math.abs(m.amount) >= (filter.min ?? 0) && Math.abs(m.amount) <= (filter.max ?? Infinity)
    && (!words.length || words.every((w) => plain(title(m)).includes(w))));
}

/** How to show these movements, seen from the chosen accounts if there are any. */
export function movementRows(ledger: Ledger, movements: Movement[], chosen: string[], sort: { by: Column; up: boolean }): MovementRow[] {
  const accounts = new Map(ledger.accounts.map((a) => [a.id, a.name]));
  const categories = new Map(ledger.categories.map((c) => [c.id, c]));
  const name = (id: string) => accounts.get(id) ?? "Otra cuenta";
  const rows = movements
    .map((movement): MovementRow => {
      const m = movement, real = isReal(m);
      const found = m.category_id ? categories.get(m.category_id) : undefined;
      const category = real ? found?.name ?? "Sin categoría" : NAMES[m.kind];
      const change = sum((chosen.length ? chosen : [m.account_id]).map((id) => effect(m, id)));
      const bare = m.kind === "traslado" && (!chosen.length || !change);
      return {
        movement, category, color: real ? found?.color : undefined,
        title: m.detail || (real && !found ? NAMES[m.kind] : category),
        account: m.to_account_id ? `${name(m.account_id)} a ${name(m.to_account_id)}` : name(m.account_id),
        value: bare ? m.amount : change, amount: bare ? pesos(m.amount) : signed(change),
        counts: real || chosen.length ? change : 0,
      };
    });
  const order: Record<Column, (a: MovementRow, b: MovementRow) => number> = {
    day: () => 0,
    detail: (a, b) => collator.compare(a.title, b.title),
    category: (a, b) => collator.compare(a.category, b.category),
    account: (a, b) => collator.compare(a.account, b.account),
    amount: (a, b) => a.value - b.value,
  };
  const less = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const byDay = (a: MovementRow, b: MovementRow) =>
    less(a.movement.day, b.movement.day) || less(a.movement.created_at, b.movement.created_at) || less(a.movement.id, b.movement.id);
  // Equal ones go by date, the newest first unless the dates themselves go up.
  return rows.sort((a, b) => order[sort.by](a, b) * (sort.up ? 1 : -1) || byDay(a, b) * (sort.by === "day" && sort.up ? 1 : -1));
}

/** Every movement unless told which, for a spreadsheet in Spanish: semicolons, and a mark so that Excel reads the accents. */
export function movementsCsv(ledger: Ledger, movements = ledger.movements): string {
  const names = new Map(ledger.accounts.map((a) => [a.id, a.name]));
  const cell = (text: string) => {
    // A spreadsheet would run a text that starts like a formula.
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[;"\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const all = movementRows(ledger, movements, [], { by: "day", up: true });
  const lines = all.map(({ movement: m, title, category }) => [
    m.day, NAMES[m.kind], cell(title), cell(category), cell(names.get(m.account_id) ?? "Otra cuenta"), cell(m.to_account_id ? names.get(m.to_account_id) ?? "Otra cuenta" : ""),
    m.kind === "gasto" ? -m.amount : m.amount,
  ].join(";"));
  return `\ufeff${["Fecha;Tipo;Detalle;Categoría;Cuenta;Cuenta de destino;Valor", ...lines].join("\r\n")}\r\n`;
}

// --- The Excel file: excel.rs writes these numbers next to formulas that must give the same ---

export function workbook(ledger: Ledger, movements: Movement[], today: string, texts: { title: string; notes: string[] }, limits: boolean) {
  /** Excel tells names apart by their text, without looking at capitals. */
  const unique = (list: { id: string; name: string }[], taken: string) => {
    const used = new Set([taken.toLowerCase()]);
    return new Map(list.map(({ id, name }) => {
      let text = name;
      for (let n = 2; used.has(text.toLowerCase()); n++) text = `${name} (${n})`;
      used.add(text.toLowerCase());
      return [id, text];
    }));
  };
  const accounts = unique(ledger.accounts, "Otra cuenta");
  const categories = new Map((["gasto", "ingreso"] as const).flatMap((kind) => [...unique(ledger.categories.filter((c) => c.kind === kind), "Sin categoría")]));
  const nameOf = (id: string | null) => categories.get(id ?? "") ?? "Sin categoría";
  const list = movementRows(ledger, movements, [], { by: "day", up: true }).map((r) => r.movement);
  const { income, spending } = totals(list);
  const by = (part: { categories: CategoryTotal[] }) => part.categories.map((c) => ({ name: nameOf(c.id), count: c.count, total: c.total, limit: (limits && ledger.categories.find((x) => x.id === c.id)?.monthly_limit) || null }));

  const groups = groupBy(list, 7), used = [...groups.keys()].sort();
  const wide = used.length > 0 && used[used.length - 1] >= addMonths(used[0], 240);
  const months = (used.length && !wide ? monthsBetween(used[0], used[used.length - 1]) : used.length ? used : [monthOf(today)])
    .map((id) => ({ day: `${id}-01`, income: groups.get(id)?.income ?? 0, spending: groups.get(id)?.spending ?? 0 }));

  const past = list.filter((m) => m.day <= today);
  const present = new Set(list.flatMap((m) => [m.account_id, m.to_account_id]));
  return {
    ...texts, today, income: income.total, spending: spending.total, average: monthlyAverage(list).spending,
    rows: list.map((m) => ({
      day: m.day, kind: NAMES[m.kind], detail: m.detail, category: isReal(m) ? nameOf(m.category_id) : "", account: accounts.get(m.account_id) ?? "Otra cuenta",
      target: m.to_account_id ? accounts.get(m.to_account_id) ?? "Otra cuenta" : "", amount: m.amount,
    })),
    limits, spending_by: by(spending), income_by: by(income), months,
    accounts: ledger.accounts.filter((a) => inUse(a) || present.has(a.id)).map((a) => {
      const add = (kind: Movement["kind"], end: "account_id" | "to_account_id" = "account_id") => sum(past.filter((m) => m.kind === kind && m[end] === a.id).map((m) => m.amount));
      const parts = { income: add("ingreso"), spending: add("gasto"), received: add("traslado", "to_account_id"), sent: add("traslado"), adjusted: add("ajuste") };
      const total = balance(a, ledger.movements, today);
      return { name: accounts.get(a.id)!, before: total - parts.income + parts.spending - parts.received + parts.sent - parts.adjusted, ...parts, balance: total };
    }),
  };
}
