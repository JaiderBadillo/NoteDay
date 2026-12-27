import { addDays, dayNumber, MONTHS, type PaymentDue } from "./agenda.ts";
import { addMonths, lastDay, monthOf, pesos } from "./money.ts";
import type { Payment, Payments } from "./notebook.ts";

export const REPEATS: [Payment["repeat"], string][] = [["semanal", "Cada semana"], ["quincenal", "Cada 15 días"], ["mensual", "Cada mes"], ["anual", "Cada año"]];

/** The nth date, always counted from the first one: that is how a 31 or a 29 February comes back after a shorter month. */
function dueDay(p: Pick<Payment, "repeat" | "starts_on">, n: number): string {
  if (p.repeat === "semanal" || p.repeat === "quincenal") return addDays(p.starts_on, n * (p.repeat === "semanal" ? 7 : 15));
  const month = addMonths(monthOf(p.starts_on), n * (p.repeat === "anual" ? 12 : 1));
  const day = `${month}-${p.starts_on.slice(8)}`, end = lastDay(month);
  return day < end ? day : end;
}

/** Its dates from `from` to `to`, both included. */
export function dueDays(p: Pick<Payment, "repeat" | "starts_on">, from: string, to: string): string[] {
  const days: string[] = [];
  for (let n = 0, day = p.starts_on; day <= to; day = dueDay(p, ++n)) if (day >= from) days.push(day);
  return days;
}

export const keyOf = (payment: { id: string }, day: string) => `${payment.id} ${day}`;

/** Its first date that is neither recorded nor skipped. */
export function nextDay({ done }: Payments, p: Payment): string {
  let n = 0;
  while (keyOf(p, dueDay(p, n)) in done) n++;
  return dueDay(p, n);
}

export interface Due {
  payment: Payment;
  day: string;
}
const byDay = (a: Due, b: Due) => a.day.localeCompare(b.day) || a.payment.title.localeCompare(b.payment.title, "es");

/** The dates between two that wait for an answer, oldest first. */
export const waiting = (payments: Payments, from: string, to: string): Due[] =>
  payments.list.flatMap((payment) => dueDays(payment, from, to).filter((day) => !(keyOf(payment, day) in payments.done)).map((day) => ({ payment, day }))).sort(byDay);

/** What the notices announce from today on. */
export const announced = (payments: Payments, today: string): PaymentDue[] =>
  // shortcut: after 100 days without opening the app its payments are no longer announced; ask the phone to repeat them if that matters.
  waiting(payments, today, addDays(today, 100)).filter((d) => d.payment.notice).map(({ payment: p, day }) => ({ title: p.title, day, income: p.kind === "ingreso", link: `pago/${p.id}/${day}` }));

/** What goes out and comes in on an average month. */
export function perMonth(list: Payment[]) {
  const times = { semanal: 52 / 12, quincenal: 365 / 180, mensual: 1, anual: 1 / 12 };
  const of = (kind: Payment["kind"]) => Math.round(list.filter((p) => p.kind === kind).reduce((n, p) => n + p.amount * times[p.repeat], 0));
  return { out: of("gasto"), in: of("ingreso") };
}

const daysTo = (day: string, today: string) => Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000);
const longDate = (day: string, today: string) => `${dayNumber(day)} de ${MONTHS[Number(day.slice(5, 7)) - 1]}${day.slice(0, 4) === today.slice(0, 4) ? "" : ` de ${day.slice(0, 4)}`}`;

export function dueText({ payment, day }: Due, today: string): string {
  const income = payment.kind === "ingreso", n = daysTo(day, today);
  if (n === 0) return income ? "Llega hoy" : "Vence hoy";
  if (n < 0) return `${income ? "Llegaba" : "Venció"} ${n === -1 ? "ayer" : `el ${longDate(day, today)}`}`;
  return n === 1 ? "Mañana" : `En ${n} días`;
}
export const skipText = (p: Payment) => (p.repeat === "mensual" ? "Saltar este mes" : p.repeat === "anual" ? "Saltar este año" : "Saltar esta vez");
export const nextText = (day: string, today: string) => (day <= today ? "" : ` ${daysTo(day, today) === 1 ? "El próximo es mañana" : `El próximo es el ${longDate(day, today)}`}.`);

/** Warns when it takes its category over the limit. */
export function overLimit(name: string, spent: number, limit: number | null | undefined, amount: number): string {
  const over = limit ? spent + amount - limit : 0;
  return over > 0 ? `Con este pago te pasas ${pesos(over)} del límite de ${name}.` : "";
}

/** The dates whose state is read. shortcut: one paid more than 400 days ahead still shows as waiting; read more if someone does that. */
export const knownDays = (today: string) => (p: Payment) => dueDays(p, p.starts_on, addDays(today, 400));
