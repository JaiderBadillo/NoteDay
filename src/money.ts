import { dayNumber, MONTHS } from "./agenda.ts";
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
export function monthTotals(movements: Movement[], month: string) {
  const of = (kind: MoneyCategory["kind"]) => {
    const list = movements.filter((m) => m.kind === kind && monthOf(m.day) === month);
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

/** The six months that end today, or others if they would leave out the chosen one. */
export function sixMonths(movements: Movement[], month: string, now: string) {
  const last = month > now || month < addMonths(now, -5) ? month : now;
  return [5, 4, 3, 2, 1, 0].map((n) => {
    const { income, spending } = monthTotals(movements, addMonths(last, -n));
    return { month: addMonths(last, -n), income: income.total, spending: spending.total };
  });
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
  state: "bien" | "cerca" | "pasado";
  text: string;
}
/** Near the limit from 80 %. */
export function limitState(spent: number, limit: number): LimitState {
  const left = limit - spent;
  const near = spent * 5 >= limit * 4;
  const text = left < 0 ? `Te pasaste por ${pesos(-left)}` : left === 0 ? "Llegaste al límite" : near ? `Cerca del límite, te quedan ${pesos(left)}` : `Te quedan ${pesos(left)}`;
  return { spent, limit, left, state: left < 0 ? "pasado" : near ? "cerca" : "bien", text };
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
export interface Filter {
  from: string;
  to: string;
  text: string;
  /** An id, or a kind for the movements of it that have no category; empty for all. */
  category: string;
  account: string;
  min: number | null;
  max: number | null;
}
export interface MovementRow {
  movement: Movement;
  title: string;
  category: string;
  /** Undefined without one. */
  color: number | undefined;
  account: string;
  /** The number in the table. A transfer has no sign until one account is chosen. */
  value: number;
  amount: string;
  /** What it adds to the total: transfers and adjustments only count when looking at one account. */
  counts: number;
}

const NAMES = { gasto: "Gasto", ingreso: "Ingreso", traslado: "Traslado", ajuste: "Ajuste" };
const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export const categoryKey = (m: Movement) => m.category_id ?? m.kind;

export function movementRows(ledger: Ledger, filter: Filter, sort: { by: Column; up: boolean }): MovementRow[] {
  const accounts = new Map(ledger.accounts.map((a) => [a.id, a.name]));
  const categories = new Map(ledger.categories.map((c) => [c.id, c]));
  const name = (id: string) => accounts.get(id) ?? "Otra cuenta";
  const words = plain(filter.text).split(/\s+/).filter(Boolean);
  const rows = ledger.movements
    .filter((m) => m.day >= filter.from && m.day <= filter.to
      && (!filter.category || categoryKey(m) === filter.category)
      && (!filter.account || m.account_id === filter.account || m.to_account_id === filter.account)
      && Math.abs(m.amount) >= (filter.min ?? 0) && Math.abs(m.amount) <= (filter.max ?? Infinity))
    .map((movement): MovementRow => {
      const m = movement, real = m.kind === "gasto" || m.kind === "ingreso";
      const found = m.category_id ? categories.get(m.category_id) : undefined;
      const category = real ? found?.name ?? "Sin categoría" : NAMES[m.kind];
      const bare = m.kind === "traslado" && !filter.account;
      const value = bare ? m.amount : effect(m, filter.account || m.account_id);
      return {
        movement, category, color: real ? found?.color : undefined,
        title: m.detail || (real && !found ? NAMES[m.kind] : category),
        account: m.to_account_id ? `${name(m.account_id)} a ${name(m.to_account_id)}` : name(m.account_id),
        value, amount: bare ? pesos(value) : signed(value),
        counts: real || filter.account ? value : 0,
      };
    })
    .filter((r) => words.every((w) => plain(r.title).includes(w)));
  const order: Record<Column, (a: MovementRow, b: MovementRow) => number> = {
    day: () => 0,
    detail: (a, b) => collator.compare(a.title, b.title),
    category: (a, b) => collator.compare(a.category, b.category),
    account: (a, b) => collator.compare(a.account, b.account),
    amount: (a, b) => a.value - b.value,
  };
  const byDay = (a: MovementRow, b: MovementRow) =>
    a.movement.day.localeCompare(b.movement.day) || a.movement.created_at.localeCompare(b.movement.created_at) || a.movement.id.localeCompare(b.movement.id);
  // Equal ones go by date, the newest first unless the dates themselves go up.
  return rows.sort((a, b) => order[sort.by](a, b) * (sort.up ? 1 : -1) || byDay(a, b) * (sort.by === "day" && sort.up ? 1 : -1));
}

/** Every movement, for a spreadsheet in Spanish: semicolons, and a mark so that Excel reads the accents. */
export function movementsCsv(ledger: Ledger): string {
  const names = new Map(ledger.accounts.map((a) => [a.id, a.name]));
  const cell = (text: string) => {
    // A spreadsheet would run a text that starts like a formula.
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[;"\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const all = movementRows(ledger, { from: "", to: "9999-12-31", text: "", category: "", account: "", min: null, max: null }, { by: "day", up: true });
  const lines = all.map(({ movement: m, title, category }) => [
    m.day, NAMES[m.kind], cell(title), cell(category), cell(names.get(m.account_id) ?? "Otra cuenta"), cell(m.to_account_id ? names.get(m.to_account_id) ?? "Otra cuenta" : ""),
    m.kind === "gasto" ? -m.amount : m.amount,
  ].join(";"));
  return `\ufeff${["Fecha;Tipo;Detalle;Categoría;Cuenta;Cuenta de destino;Valor", ...lines].join("\r\n")}\r\n`;
}
