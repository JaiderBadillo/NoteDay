import { addDays } from "./agenda.ts";
import { addMonths, END, inside, lastDay, monthOf, previousPeriod, totals, type Bucket, type CategoryTotal, type Period } from "./money.ts";
import type { Movement } from "./notebook.ts";

/** Two periods to put side by side. If one of them is still going, both end on the same day of theirs. */
export interface Comparison {
  now: Period;
  then: Period;
  partial: boolean;
}

const months = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
const whole = (p: Period) => p.from.endsWith("-01") && p.to === lastDay(monthOf(p.to));

/** The day of `other` that is as far in as `day` is in `p`. A shorter month gives its last day. */
function sameDay(p: Period, other: Period, day: string): string {
  if (whole(p) && whole(other)) {
    const last = lastDay(addMonths(monthOf(other.from), months(day) - months(p.from)));
    const same = last.slice(0, 8) + day.slice(8);
    return same < last ? same : last;
  }
  return addDays(other.from, Math.round((Date.parse(day) - Date.parse(p.from)) / 86_400_000));
}

export function comparison(p: Period, today: string, then = previousPeriod(p)): Comparison | undefined {
  if (!then) return;
  const going = (x: Period) => x.to !== END && inside(x, today) && today < x.to;
  const cut = (x: Period, to: string) => ({ ...x, to: to < x.to ? to : x.to });
  if (going(p)) return { now: cut(p, today), then: cut(then, sameDay(p, then, today)), partial: true };
  if (going(then)) return { now: cut(p, sameDay(then, p, today)), then: cut(then, today), partial: true };
  return { now: p, then, partial: false };
}

export const within = (movements: Movement[], p: Pick<Period, "from" | "to">) => movements.filter((m) => inside(p, m.day));

export interface Change extends CategoryTotal {
  /** What it had in the other period, and how much more there is now. Both up to the same day. */
  before: number;
  more: number;
}
/** Each category with spending in either period. The totals are those of the whole period, as in the Excel file. */
export function changes(movements: Movement[], p: Period, c?: Comparison): Change[] {
  const spending = (x: Period) => totals(within(movements, x)).spending.categories;
  const all = new Map(spending(p).map((t) => [t.id, t]));
  const by = (x?: Period) => new Map(x ? spending(x).map((t) => [t.id, t.total]) : []);
  const now = by(c?.now), then = by(c?.then);
  for (const id of then.keys()) if (!all.has(id)) all.set(id, { id, total: 0, count: 0, percent: 0 });
  return [...all.values()]
    .map((t) => ({ ...t, before: then.get(t.id) ?? 0, more: c ? (now.get(t.id) ?? 0) - (then.get(t.id) ?? 0) : 0 }))
    .sort((a, b) => b.total - a.total || b.before - a.before);
}

/** Every day of a month, with nothing where nothing happened. */
export function daily(movements: Movement[], month: string): Bucket[] {
  const days = Array.from({ length: Number(lastDay(month).slice(8)) }, (_, i): Bucket => ({ id: `${month}-${String(i + 1).padStart(2, "0")}`, income: 0, spending: 0 }));
  for (const m of movements) {
    if (monthOf(m.day) !== month) continue;
    if (m.kind === "ingreso") days[Number(m.day.slice(8)) - 1].income += m.amount;
    if (m.kind === "gasto") days[Number(m.day.slice(8)) - 1].spending += m.amount;
  }
  return days;
}

/** Adds each day to the ones before it, and stops at `to`. */
export function running(days: Bucket[], what: "income" | "spending", to = END): number[] {
  let total = 0;
  return days.filter((d) => d.id <= to).map((d) => (total += d[what]));
}

/** What each category spent in each month or year of `ids`, the biggest category first. */
export function categoryGrid(movements: Movement[], ids: string[]) {
  const place = new Map(ids.map((id, i) => [id, i])), letters = ids[0]?.length ?? 7;
  const rows = new Map<string | null, number[]>();
  for (const m of movements) {
    const at = place.get(m.day.slice(0, letters));
    if (m.kind !== "gasto" || at === undefined) continue;
    const row = rows.get(m.category_id) ?? ids.map(() => 0);
    row[at] += m.amount;
    rows.set(m.category_id, row);
  }
  return [...rows].map(([id, values]) => ({ id, values, total: values.reduce((a, b) => a + b, 0) })).sort((a, b) => b.total - a.total);
}

/** Over the columns that have income or spending. */
export function average(list: Bucket[]) {
  const used = list.filter((b) => b.income || b.spending);
  return used.length ? Math.round(used.reduce((n, b) => n + b.spending, 0) / used.length) : 0;
}

/** For a small space: "1,2 M", "350 mil". */
export function roundPesos(n: number): string {
  const size = Math.abs(n), sign = n < 0 ? "-" : "";
  const [unit, name] = size >= 999_950_000_000 ? [1e12, "B"] : size >= 999_500 ? [1e6, "M"] : [1e3, "mil"];
  if (size < 1000) return String(n);
  return `${sign}${String(name === "mil" ? Math.round(size / unit) : Math.round((size / unit) * 10) / 10).replace(".", ",")} ${name}`;
}
