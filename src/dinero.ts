import { invoke } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { addDays, dayNumber, dayOf, DAYS, weekday } from "./agenda.ts";
import { ask } from "./ask.ts";
import { onBack } from "./back.ts";
import { average, categoryGrid, changes, comparison, daily, roundPesos, running, within, type Comparison } from "./compare.ts";
import { $, COLORS, el, fail, fill, freeColor, icon, labelled, more, pressed, run, status } from "./dom.ts";
import { fileName } from "./export.ts";
import {
  addMonths, balance, buckets, chartScale, END, inside, inUse, isReal, lastMonths, limitHint, limitState, matching, monthlyAverage, monthOf, monthTitle, movementRows, movementsCsv, movePeriod, NAMES,
  NO_FILTER, NONE, periodAt, periodTitle, pesos, previousPeriod, readPesos, shortDay, shortMonth, shortPesos, signed, spentIn, totals, workbook,
  type Bucket, type CategoryTotal, type Column, type Filter, type Ledger, type MovementRow, type Period, type Unit,
} from "./money.ts";
import { publishMoney, quickMovements } from "./native.ts";
import type { Account, MoneyCategory, Movement, Notebook, Payment, Payments } from "./notebook.ts";
import { type Due, dueText, keyOf, knownDays, nextDay, nextText, overLimit, perMonth, REPEATS, skipText, waiting } from "./payments.ts";
import { phone } from "./platform.ts";

const WARNING = icon("M12 4L2.5 20h19zM12 10v4M12 17v.1");
const EMPTY: Ledger = { accounts: [], categories: [], movements: [] };
const COLUMNS: [Column, string][] = [["day", "Fecha"], ["detail", "Detalle"], ["category", "Categoría"], ["account", "Cuenta"], ["amount", "Valor"]];
const KINDS = [["gasto", "Gasto"], ["ingreso", "Ingreso"], ["traslado", "Traslado"]] as const;
const UNITS: [Unit, string][] = [["mes", "Mes"], ["año", "Año"], ["todo", "Todo"], ["otro", "Fechas"]];
const COMPARE = [["mes", "Mes a mes"], ["flujo", "Ingresos y gastos"]] as const;
const CHARTS = [["linea", "Línea", "M3 17l6-7 4 4 8-9"], ["barras", "Barras", "M5 20v-8M12 20V5M19 20v-11"], ["calendario", "Calendario", "M4 5h16v16H4zM4 10h16M8 3v4M16 3v4"]] as const;
/** The movements shown until someone asks for all of them. */
const SHORT = 5;
/** Rows drawn at once: thousands of them would make every tap slow. */
const PAGE = 200;
const LAST_PERIOD = "money-period";
const HIDDEN = "money-hidden";
const LOOK = "money-look";
const NO_PAYMENTS: Payments = { list: [], done: {} };
/** Dates waiting for an answer that are shown until someone asks for all of them. */
const FEW = 3;

let book: Notebook | undefined;
let changed = () => {};
let ledger = EMPTY;
let payments = NO_PAYMENTS;
/** Amounts typed for dates that still wait, by `keyOf`. */
let typed: Record<string, number | null> = {};
let allWaiting = false;
/** What was just answered, and how to take it back. */
let answered: { text: string; undo?: () => Promise<void> } | undefined;
let today = dayOf(new Date());
let period = periodAt("mes", today);
/** Its dates stay open: the period has them. */
let filter = NO_FILTER;
let page = PAGE;
/** Of this device only, and read before anything is drawn. */
let hidden = localStorage.getItem(HIDDEN) !== null;
let sort: { by: Column; up: boolean } = { by: "day", up: false };
/** What takes more room until it is closed, the last one opened at the end. */
let opened: ("filters" | "all")[] = [];
let drawn = "";

const categoryOf = (id: string | null) => ledger.categories.find((c) => c.id === id);
const nameOf = (id: string | null) => categoryOf(id)?.name ?? "Sin categoría";
const byName = <T extends { name: string }>(list: T[]) => list.sort((a, b) => a.name.localeCompare(b.name, "es"));
const liveCategories = (kind: Movement["kind"]) => byName(ledger.categories.filter((c) => c.kind === kind && !c.deleted_at));

/** What an account has. Hidden, it shows neither its length nor its sign. */
const secret = (n: number) => (hidden ? "$ *****" : pesos(n));
$("hide-balances").addEventListener("click", () => {
  hidden = !hidden;
  if (hidden) localStorage.setItem(HIDDEN, "");
  else localStorage.removeItem(HIDDEN);
  draw();
});

// --- Data ---

export async function openMoney(notebook: Notebook, onChanged: () => void) {
  book = notebook;
  changed = onChanged;
  period = savedPeriod();
  filter = NO_FILTER;
  await notebook.addFirstCategories();
  await refreshMoney();
}

export function closeMoney() {
  book = undefined;
  ledger = EMPTY;
  payments = NO_PAYMENTS;
  typed = {};
  answered = undefined;
  opened = [];
  draw();
  publishMoney(null);
}

export async function refreshMoney() {
  const from = book;
  if (!from) return;
  const quick = quickMovements(from.uid);
  for (const { id, created_at, ...fields } of quick) await from.addOnce("movements", id, created_at, fields);
  const now = dayOf(new Date());
  const next = await from.money(), nextPayments = await from.payments(knownDays(now));
  if (from !== book) return;
  if (now !== today) {
    if ((period.unit === "mes" || period.unit === "año") && period.from === periodAt(period.unit, today).from) period = periodAt(period.unit, now);
    today = now;
  }
  ledger = next;
  payments = nextPayments;
  const state = JSON.stringify([ledger, payments, today]);
  if (state !== drawn) draw();
  drawn = state;
  const month = monthOf(today);
  publishMoney({
    user: from.uid,
    accounts: byName(ledger.accounts.filter(inUse)).map(({ id, name }) => ({ id, name })),
    last: lastAccount(),
    categories: byName(ledger.categories.filter((c) => !c.deleted_at)).map(({ id, name, kind, color, monthly_limit }) => ({ id, name, kind, color, limit: monthly_limit })),
    month,
    spent: Object.fromEntries(ledger.categories.filter((c) => c.monthly_limit).map((c) => [c.id, spentIn(ledger.movements, c.id, month)])),
  }, quick);
  if (quick.length) changed();
}

const lastAccount = () => ledger.movements.reduce<Movement | undefined>((a, b) => (a && a.created_at > b.created_at ? a : b), undefined)?.account_id ?? "";

async function edited() {
  await refreshMoney();
  changed();
}

setInterval(() => void (document.hidden || refreshMoney().catch(fail)), 30_000);
phone.addEventListener("change", () => draw());

// --- Forms ---

const wrap = (text: string, input: HTMLElement) => el("label", {}, text, input);

/** A field that writes the dots of the thousands while someone types. */
function moneyInput(value: number | null, { negative = false, ...props }: { negative?: boolean } & Record<string, unknown> = {}) {
  const input = el("input", { inputMode: negative ? "text" : "numeric", autocomplete: "off", placeholder: "$0", value: value === null ? "" : pesos(value), ...props });
  const read = () => {
    const n = readPesos(input.value);
    return n === null || negative ? n : Math.abs(n);
  };
  input.addEventListener("input", (event) => {
    const after = input.value.slice(input.selectionStart ?? input.value.length).replace(/\D/g, "").length;
    const typed = readPesos(input.value, (event as InputEvent).inputType === "insertFromPaste");
    const n = typed === null || negative ? typed : Math.abs(typed);
    input.value = n !== null ? pesos(n) : negative && input.value.includes("-") ? "-" : "";
    // The dots move the text: leave the cursor before the same digits.
    let at = input.value.length;
    for (let digits = 0; at > 0 && (digits < after || !/\d/.test(input.value[at - 1])); at--) if (/\d/.test(input.value[at - 1])) digits++;
    if (document.activeElement === input) input.setSelectionRange(...([Math.max(at, input.value.search(/\d|$/)), Math.max(at, input.value.search(/\d|$/))] as const));
  });
  return { input, read };
}

/** The controls to register or edit a movement; `old` is the one being edited. */
function movementFields(old?: Movement, first: Movement["kind"] = "gasto") {
  let kind = old?.kind ?? first;
  let category = old?.category_id ?? null;
  const amount = moneyInput(old ? Math.abs(old.amount) : null, { className: "amount" });
  const account = el("select"), target = el("select");
  const detail = el("input", { maxLength: 300, placeholder: "Almuerzo, recibo de agua", value: old?.detail ?? "" });
  const day = el("input", { type: "date", required: true, value: old?.day ?? today });
  const accountLabel = el("span"), accountBox = el("label", {}, accountLabel, account), targetBox = wrap("Entra a", target);
  const other = labelled(el("input", { maxLength: 60, placeholder: "Otra categoría" }), "Nombre de la categoría nueva");
  const chips = el("div", { className: "chips" });
  const hint = el("p", { className: "hint" });
  hint.setAttribute("role", "status");
  const kinds = el("div", { className: "tabs" });
  const repeat = el("select", {}, new Option("No se repite", ""), ...REPEATS.map(([id, name]) => new Option(name, id)));
  const repeatBox = el("label", {}, "Se repite", repeat, el("small", {}, "Cada vez te preguntamos antes de registrarlo."));
  const create = run(async () => {
    const name = other.value.trim();
    if (!name || !book || (kind !== "gasto" && kind !== "ingreso")) return;
    category = await book.add("money_categories", { name, kind, color: freeColor(ledger.categories.filter((c) => !c.deleted_at)) });
    other.value = "";
    await edited();
    paint();
  });
  other.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    void create();
  });
  const manage = el("button", { className: "link", onclick: run(async () => { await editCategories(kind); paint(); }) }, "Editar categorías");
  const categories = el(
    "div", { className: "categories" }, el("div", { className: "title" }, el("span", {}, "Categoría"), manage), chips,
    el("div", { className: "add" }, other, el("button", { className: "outlined", onclick: create }, "Crear")),
  );

  const options = (select: HTMLSelectElement, keep: string | null, skip = "") => {
    const value = select.value || keep || lastAccount();
    // An archived account still shows in the movements that already use it.
    const list = byName(ledger.accounts.filter((a) => a.id !== skip && (inUse(a) || a.id === keep)));
    select.replaceChildren(...list.map((a) => new Option(a.name, a.id)));
    select.value = list.some((a) => a.id === value) ? value : list[0]?.id ?? "";
  };
  const check = () => {
    amount.input.setCustomValidity(amount.read() ? "" : "Escribe un valor mayor que cero.");
    account.setCustomValidity(account.value ? "" : "Agrega primero una cuenta.");
    target.setCustomValidity(kind === "traslado" && !target.value ? "Para un traslado necesitas dos cuentas." : "");
    const chosen = kind === "gasto" ? categoryOf(category) : undefined;
    const limit = chosen?.monthly_limit;
    repeatBox.querySelector("small")!.hidden = !repeat.value;
    hint.hidden = !limit || !day.value;
    if (hint.hidden) return hint.replaceChildren();
    const spent = spentIn(ledger.movements.filter((m) => m.id !== old?.id), chosen!.id, monthOf(day.value));
    const s = limitHint(chosen!.name, spent, limit!, amount.read() ?? 0);
    hint.className = `hint ${s.state}`;
    if (hint.textContent !== s.text) hint.replaceChildren(...(s.state === "bien" ? [] : [el("i", { innerHTML: WARNING })]), s.text);
  };
  const paint = () => {
    fill(kinds, ...KINDS.map(([id, name]) => pressed(el("button", { key: id, onclick: () => { kind = id; paint(); } }, name), kind === id)));
    accountLabel.textContent = kind === "gasto" ? "Lo pagaste con" : kind === "traslado" ? "Sale de" : "Entró a";
    options(account, old?.account_id ?? null);
    options(target, old?.to_account_id ?? null, account.value);
    targetBox.hidden = kind !== "traslado";
    categories.hidden = kind !== "gasto" && kind !== "ingreso";
    repeatBox.hidden = Boolean(old) || categories.hidden;
    const list = liveCategories(kind);
    const kept = categoryOf(old?.category_id ?? null);
    if (kept?.deleted_at && kept.kind === kind) list.push(kept);
    if (!list.some((c) => c.id === category)) category = null;
    fill(chips, ...list.map((c) =>
      pressed(el("button", { className: `category c${c.color}`, key: c.id, onclick: () => { category = category === c.id ? null : c.id; paint(); } }, c.name), category === c.id)));
    manage.hidden = !list.length;
    check();
  };
  account.addEventListener("change", paint);
  const node = el("div", { className: "movement", oninput: check });
  // Only the sign tells an adjustment apart, so its value and account stay as they are.
  if (kind === "ajuste") node.append(wrap("Detalle", detail), wrap("Fecha", day));
  else node.append(kinds, wrap("Valor", amount.input), accountBox, targetBox, wrap("Detalle", detail), categories, hint, wrap("Fecha", day), repeatBox);
  paint();
  if (kind === "ajuste") for (const field of [amount.input, account, target]) field.setCustomValidity("");
  return {
    node,
    repeat: () => (repeatBox.hidden ? "" : repeat.value) as Payment["repeat"] | "",
    read: (): Partial<Movement> => old?.kind === "ajuste" ? { detail: detail.value.trim(), day: day.value } : {
      kind, amount: amount.read()!, detail: detail.value.trim(), day: day.value,
      account_id: account.value, to_account_id: kind === "traslado" ? target.value : null, category_id: category,
    },
  };
}

async function addMovement(fields: Partial<Movement>, repeat: Payment["repeat"] | "" = "") {
  if (!book) return;
  let id: string | undefined;
  if (repeat) {
    const { kind, amount, account_id, category_id, detail, day } = fields as Movement;
    const payment = {
      title: detail || (category_id && categoryOf(category_id)?.name) || NAMES[kind], kind: kind as Payment["kind"], amount, account_id, category_id, varies: 0, repeat, starts_on: day, notice: 1,
    };
    const added = { ...payment, id: await book.add("payments", payment) };
    await book.recordPayment(added, day, { amount, day, detail });
    await edited();
    id = payments.done[keyOf(added, day)]?.id;
  } else {
    id = await book.add("movements", fields);
    await edited();
  }
  // So that the new one is in the list.
  if (!inside(period, fields.day!)) setPeriod(periodAt("mes", fields.day!));
  if (!matching(ledger, filter).some((m) => m.id === id)) setFilter(NO_FILTER);
}

for (const id of ["register", "new-movement"]) $(id).addEventListener("click", run(() => newMovement()));

export async function newMovement(kind?: "gasto" | "ingreso") {
  if (!ledger.accounts.some(inUse)) return editAccount();
  const fields = movementFields(undefined, kind);
  if (await ask({ title: "Registrar un movimiento", content: fields.node, actions: [{ value: "ok", label: "Registrar" }] })) await addMovement(fields.read(), fields.repeat());
}

async function editMovement(movement: Movement) {
  const fields = movementFields(movement);
  const answer = await ask({
    title: movement.kind === "ajuste" ? `Ajuste de ${signed(movement.amount)}` : "Editar movimiento",
    content: fields.node,
    actions: [{ value: "ok", label: "Guardar" }, { value: "delete", label: "Eliminar" }],
  });
  if (!answer || !book) return;
  if (answer.action === "delete") await book.remove("movements", movement.id);
  else await book.edit("movements", movement.id, fields.read());
  await edited();
}

// --- Accounts ---

async function editAccount(account?: Account) {
  const name = el("input", { required: true, maxLength: 60, placeholder: "Daviplata, ahorros", value: account?.name ?? "" });
  const opening = moneyInput(account && !hidden ? account.opening : null, { negative: true, ...(account && hidden ? { placeholder: secret(0) } : {}) });
  const answer = await ask({
    title: account ? account.name : "Agregar cuenta",
    content: el("div", { className: "movement" }, wrap("Nombre", name), wrap(account ? "Saldo inicial, antes de sus movimientos" : "Cuánto tiene hoy", opening.input)),
    actions: account
      ? [{ value: "ok", label: "Guardar" }, { value: "adjust", label: "Ajustar el saldo de hoy" }, { value: "archive", label: "Archivar" }, { value: "delete", label: "Eliminar" }]
      : [{ value: "ok", label: "Guardar cuenta" }],
  });
  if (!answer || !book) return;
  if (answer.action === "adjust") return adjust(account!);
  if (answer.action === "ok") {
    const fields = { name: name.value.trim(), opening: opening.read() ?? (hidden && account ? account.opening : 0) };
    if (!fields.name) return;
    if (account) await book.edit("accounts", account.id, fields);
    else await book.add("accounts", fields);
  } else {
    const left = balance(account!, ledger.movements, today);
    const money = left || hidden ? ` Tiene ${secret(left)}, que dejan de contar en el total. Si los pasaste a otra cuenta, registra antes el traslado.` : "";
    const archive = answer.action === "archive";
    const sure = await ask({
      title: `¿${archive ? "Archivar" : "Eliminar"} ${account!.name}?`,
      text: `Sus movimientos se conservan.${archive ? " Puedes volver a usarla cuando quieras." : " No podrás volver a usarla."}${money}`,
      actions: [{ value: "ok", label: archive ? "Archivar cuenta" : "Eliminar cuenta" }],
    });
    if (!sure) return;
    if (archive) await book.edit("accounts", account!.id, { archived_at: new Date().toISOString() });
    else await book.remove("accounts", account!.id);
    filter = { ...filter, accounts: filter.accounts.filter((id) => id !== account!.id) };
    drawn = "";
  }
  await edited();
}

/** Registers the difference with the real money, so that movements arriving from another device still count. */
async function adjust(account: Account) {
  const now = balance(account, ledger.movements, today);
  const real = moneyInput(null, { negative: true, required: true });
  const answer = await ask({
    title: `Ajustar ${account.name}`,
    text: `Según tus movimientos tiene ${secret(now)}. La diferencia queda como un ajuste, que no cuenta como ingreso ni como gasto.`,
    content: el("div", { className: "movement" }, wrap("Cuánto tiene en realidad", real.input)),
    actions: [{ value: "ok", label: "Ajustar" }],
  });
  const value = real.read();
  if (!answer || value === null || value === now) return;
  await addMovement({ kind: "ajuste", day: today, detail: "", amount: value - now, account_id: account.id });
}

$("new-account").addEventListener("click", run(() => editAccount()));
$("archived").addEventListener("click", run(async () => {
  const list = byName(ledger.accounts.filter((a) => a.archived_at && !a.deleted_at));
  const answer = await ask({ title: "Cuentas archivadas", text: "Elige la que quieras volver a usar.", actions: list.map((a) => ({ value: a.id, label: `${a.name}, ${hidden ? "saldo oculto" : pesos(balance(a, ledger.movements, today))}` })) });
  if (!answer) return;
  await book?.edit("accounts", answer.action, { archived_at: null });
  await edited();
}));

// --- Categories and limits ---

async function editCategories(kind: Movement["kind"]) {
  const list = liveCategories(kind);
  const pick = await ask({ title: "Editar categorías", actions: list.map((c) => ({ value: c.id, label: c.name })) });
  const category = list.find((c) => c.id === pick?.action);
  if (!category) return;
  const answer = await ask({
    title: "Editar categoría",
    fields: [{ name: "name", label: "Nombre", value: category.name }, { name: "color", label: "Color", value: String(category.color), options: COLORS.map((label, i) => ({ value: String(i), label })) }],
    actions: [{ value: "ok", label: "Guardar" }, { value: "delete", label: "Eliminar" }],
  });
  if (answer?.action === "delete") {
    const text = `Sus movimientos se conservan con ese nombre.${category.monthly_limit ? " Su límite se quita." : ""}`;
    if (!(await ask({ title: `¿Eliminar ${category.name}?`, text, actions: [{ value: "ok", label: "Eliminar categoría" }] }))) return;
    await book?.remove("money_categories", category.id);
  } else if (answer?.values.name) await book?.edit("money_categories", category.id, { name: answer.values.name, color: Number(answer.values.color) });
  else return;
  await edited();
}

async function editLimit(category?: MoneyCategory) {
  const list = liveCategories("gasto");
  const select = el("select", { required: true }, ...list.map((c) => new Option(c.name, c.id)));
  select.value = (category ?? list.find((c) => !c.monthly_limit) ?? list[0])?.id ?? "";
  const max = moneyInput(null, { required: true });
  const paint = () => { const now = categoryOf(select.value)?.monthly_limit; max.input.value = now ? pesos(now) : ""; };
  select.addEventListener("change", paint);
  paint();
  const check = () => max.input.setCustomValidity(max.read() === 0 ? "Escribe un valor mayor que cero." : "");
  const answer = await ask({
    title: category ? `Límite de ${category.name}` : "Poner límite",
    text: list.length ? "Vale para todos los meses. Solo te avisa: siempre puedes registrar el gasto." : "Crea primero una categoría de gasto.",
    content: el("div", { className: "movement", oninput: check }, ...(category ? [] : [wrap("Categoría", select)]), wrap("Máximo por mes", max.input)),
    actions: list.length ? [{ value: "ok", label: "Guardar límite" }, ...(category ? [{ value: "none", label: "Quitar límite" }] : [])] : [],
  });
  if (!answer || !select.value) return;
  await book?.edit("money_categories", select.value, { monthly_limit: answer.action === "none" ? null : max.read() });
  await edited();
}
$("new-limit").addEventListener("click", run(() => editLimit()));

// --- Payments that repeat ---

async function editPayment(old?: Payment) {
  if (!book) return;
  if (!ledger.accounts.some(inUse)) return editAccount();
  let kind = old?.kind ?? "gasto";
  const next = old ? nextDay(payments, old) : addMonths(monthOf(today), 1) + "-01";
  const title = el("input", { required: true, maxLength: 300, placeholder: "Arriendo, internet, sueldo", value: old?.title ?? "" });
  const amount = moneyInput(old?.amount ?? null);
  const category = el("select"), accountName = el("span");
  const accounts = byName(ledger.accounts.filter(inUse));
  const account = el("select", { required: true }, ...accounts.map((a) => new Option(a.name, a.id)));
  account.value = accounts.some((a) => a.id === (old?.account_id ?? lastAccount())) ? old?.account_id ?? lastAccount() : accounts[0].id;
  const repeat = el("select", {}, ...REPEATS.map(([id, name]) => new Option(name, id)));
  repeat.value = old?.repeat ?? "mensual";
  // A mistyped year would leave hundreds of dates waiting.
  const day = el("input", { type: "date", required: true, value: next, min: next < addDays(today, -366) ? next : addDays(today, -366), max: "2199-12-31" });
  const varies = el("input", { type: "checkbox", checked: Boolean(old?.varies) }), notice = el("input", { type: "checkbox", checked: old?.notice !== 0 });
  const tick = (box: HTMLElement, text: string, note: string) => el("label", { className: "tick" }, box, el("span", {}, text, el("small", {}, note)));
  const kinds = el("div", { className: "tabs" });
  const paint = () => {
    fill(kinds, ...KINDS.slice(0, 2).map(([id, name]) => pressed(el("button", { key: id, onclick: () => { kind = id as Payment["kind"]; paint(); } }, name), kind === id)));
    accountName.textContent = kind === "gasto" ? "Lo pagas con" : "Entra a";
    const list = liveCategories(kind), chosen = category.value || old?.category_id;
    category.replaceChildren(new Option("Sin categoría", ""), ...list.map((c) => new Option(c.name, c.id)));
    category.value = list.some((c) => c.id === chosen) ? chosen! : "";
  };
  paint();
  const check = () => amount.input.setCustomValidity(amount.read() ? "" : "Escribe un valor mayor que cero.");
  check();
  const answer = await ask({
    title: old ? `Cambiar ${old.title}` : "Agregar pago",
    ...(old && { text: "Cambia lo que falta por venir. Lo que ya registraste se queda igual." }),
    content: el(
      "div", { className: "movement", oninput: check }, kinds, wrap("Nombre", title), wrap("Valor", amount.input), wrap("Categoría", category), el("label", {}, accountName, account),
      wrap("Se repite", repeat), wrap("Próxima fecha", day),
      tick(varies, "El valor cambia cada vez, como un recibo", "Te sugerimos el último que registraste."),
      tick(notice, "Avisarme", "El día anterior y el mismo día, a las horas de los avisos de tus tareas."),
    ),
    actions: [{ value: "ok", label: "Guardar" }, ...(old ? [{ value: "delete", label: "Quitar este pago" }] : [])],
  });
  if (!answer || !book) return;
  if (answer.action === "delete") {
    if (!(await ask({ title: `¿Quitar ${old!.title}?`, text: "Deja de aparecer desde ahora, también lo que falta por confirmar. Lo que ya registraste se conserva.", actions: [{ value: "ok", label: "Quitar pago" }] }))) return;
    await book?.remove("payments", old!.id);
  } else {
    const fields = { title: title.value.trim(), kind, amount: amount.read()!, category_id: category.value || null, account_id: account.value, varies: Number(varies.checked), notice: Number(notice.checked) };
    if (!fields.title || !fields.amount || !day.value) return;
    // Without a change here, a 31 that shows as 28 February must still come back to 31.
    const moved = !old || repeat.value !== old.repeat || day.value !== next;
    const dates = moved ? { repeat: repeat.value as Payment["repeat"], starts_on: day.value } : {};
    if (old) await book.edit("payments", old.id, { ...fields, ...dates });
    else await book.add("payments", { ...fields, ...dates });
  }
  typed = {};
  answered = undefined;
  await edited();
}
$("new-payment").addEventListener("click", run(() => editPayment()));

const usable = (p: Payment) => ledger.accounts.some((a) => a.id === p.account_id && inUse(a));
/** The money left on its date, or today if it was paid before. */
const recordedOn = (day: string) => (day < today ? day : today);

async function answer({ payment, day }: Due, record: boolean, once = false) {
  if (!book) return;
  if (record && !usable(payment)) return editPayment(payment);
  const key = keyOf(payment, day), amount = typed[key] ?? payment.amount;
  if (record && (key in typed && !typed[key])) return void $("waiting").querySelector<HTMLInputElement>(`[data-key="${key} amount"]`)?.reportValidity();
  if (record && !(await book.recordPayment(payment, day, { amount, day: recordedOn(day) }, once))) answered = { text: `${payment.title} ya se había registrado o deshecho. No se registró otra vez.` };
  else {
    if (!record) await book.skipPayment(payment, day);
    const to = book;
    answered = {
      text: `${record ? "Registraste" : "Saltaste"} ${payment.title}.`,
      undo: async () => {
        await to.undoPayment(payment, day);
        answered = undefined;
        await edited();
      },
    };
  }
  delete typed[key];
  await edited();
  const left = payments.list.find((p) => p.id === payment.id);
  if (left && answered?.undo) answered.text += nextText(nextDay(payments, left), today);
  drawWaiting();
  $("payment-done").querySelector("button")?.focus();
}

function drawWaiting() {
  const list = waiting(payments, "", today), shown = allWaiting ? list : list.slice(0, FEW);
  $("payment-done").hidden = !answered;
  fill($("payment-done"), ...(answered ? [el("span", {}, answered.text), ...(answered.undo ? [el("button", { className: "link", key: "undo", onclick: run(answered.undo) }, "Deshacer")] : [])] : []));
  $("waiting").hidden = !list.length;
  fill(
    $("waiting"), el("h3", {}, "Por confirmar"),
    ...shown.map((due) => {
      const { payment: p, day } = due, key = keyOf(p, day), category = categoryOf(p.category_id);
      const amount = moneyInput(key in typed ? typed[key] : p.amount, { key: `${key} amount`, className: "amount" });
      const warning = el("span", { className: "hint pasado" });
      const check = () => {
        const n = amount.read();
        amount.input.setCustomValidity(n ? "" : "Escribe un valor mayor que cero.");
        const text = p.kind === "gasto" && category ? overLimit(category.name, spentIn(ledger.movements, category.id, monthOf(day)), category.monthly_limit, n ?? 0) : "";
        warning.hidden = !text;
        warning.replaceChildren(el("i", { innerHTML: WARNING }), text);
      };
      amount.input.addEventListener("input", () => { typed[key] = amount.read(); check(); });
      check();
      const account = ledger.accounts.find((a) => a.id === p.account_id);
      return el(
        "div", {},
        el("span", { className: "what" }, el("strong", {}, p.title), el("small", {}, [dueText(due, today), ...(category ? [category.name] : []), account && usable(p) ? account.name : "elige otra cuenta"].join(", ")), warning),
        labelled(amount.input, `Valor de ${p.title}`),
        el(
          "span", { className: "row" }, labelled(el("button", { className: "primary", key: `${key} yes`, onclick: run(() => answer(due, true)) }, "Registrar"), `Registrar ${p.title}, ${dueText(due, today).toLowerCase()}`),
          labelled(el("button", { className: "outlined", key: `${key} no`, onclick: run(() => answer(due, false)) }, skipText(p)), `${skipText(p)}: ${p.title}, ${dueText(due, today).toLowerCase()}`),
        ),
      );
    }),
    ...(list.length > FEW ? [el("button", { className: "outlined", key: "all waiting", onclick: () => { allWaiting = !allWaiting; drawWaiting(); } }, allWaiting ? "Ver menos" : `Ver los ${list.length} por confirmar`)] : []),
  );
}

function drawPayments() {
  const late = waiting(payments, "", today).length;
  const list = payments.list.map((payment) => ({ payment, day: nextDay(payments, payment) })).sort((a, b) => a.day.localeCompare(b.day) || a.payment.title.localeCompare(b.payment.title, "es"));
  const when = (day: string) => `${shortDay(day)}${day.slice(0, 4) === today.slice(0, 4) ? "" : ` ${day.slice(0, 4)}`}`;
  const body = () => {
    const sum = perMonth(payments.list);
    $("payments-sum").textContent = !list.length ? "Agrega el arriendo, el internet o tu sueldo y aquí te los recordamos."
      : `Cada mes ${[...(sum.out ? [`salen ${pesos(sum.out)}`] : []), ...(sum.in ? [`entran ${pesos(sum.in)}`] : [])].join(" y ")}. Cuentan en tu dinero cuando los registras.`;
    fill($("payments-list"), ...list.map(({ payment: p, day }) => labelled(el(
      "button", { className: "entry", key: p.id, onclick: run(() => editPayment(p)) },
      el("span", { className: "what" }, el("span", {}, p.title), el("small", {}, [when(day), REPEATS.find(([id]) => id === p.repeat)![1].toLowerCase(), ledger.accounts.find((a) => a.id === p.account_id)?.name ?? "sin cuenta", ...(p.varies ? ["valor variable"] : [])].join(", "))),
      el("span", { className: "ends" }, el("strong", {}, signed(p.kind === "gasto" ? -p.amount : p.amount)), el("small", {}, day <= today ? "Por confirmar" : dueText({ payment: p, day }, today))),
    ), `Cambiar ${p.title}, ${when(day)}, ${pesos(p.amount)}`)));
  };
  return { short: late ? `${late} por confirmar` : list.length ? `Sigue ${list[0].payment.title}, ${when(list[0].day)}` : "Ninguno", body };
}

/** Opens the payments, from the agenda or a notice. */
export function showWaiting() {
  if (look.folded.includes("list")) setLook({ folded: look.folded.filter((id) => id !== "list") });
  $("list").scrollIntoView();
}

/** "Ya lo pagué" in a notice. Asks for the amount if it changes each time. */
export async function payFromNotice(id: string, day: string) {
  await refreshMoney();
  const payment = payments.list.find((p) => p.id === id);
  allWaiting = true;
  answered = !payment ? { text: "Ese pago ya no está en tu lista." } : keyOf(payment, day) in payments.done ? { text: `${payment.title} ya estaba ${payments.done[keyOf(payment, day)] ? "registrado" : "saltado"}.` } : undefined;
  showWaiting();
  if (payment && !answered && !payment.varies && usable(payment)) await answer({ payment, day }, true, true);
  else {
    drawWaiting();
    $("waiting").querySelector<HTMLElement>(`[data-key="${id} ${day} amount"]`)?.focus();
  }
}

// --- Period ---

/** Of this device only. The current month or year is kept without a date, to still be the current one later. */
function savedPeriod(): Period {
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_PERIOD) ?? "") as Period;
    if (UNITS.some(([unit]) => unit === saved.unit)) return typeof saved.from === "string" && typeof saved.to === "string" ? { unit: saved.unit, from: saved.from, to: saved.to } : periodAt(saved.unit, today);
  } catch {
    // Nothing saved yet.
  }
  return periodAt("mes", today);
}
function setPeriod(next: Period) {
  period = next;
  page = PAGE;
  otherMonth = openDay = "";
  const current = periodAt(next.unit, today);
  localStorage.setItem(LAST_PERIOD, JSON.stringify(current.from === next.from && current.to === next.to ? { unit: next.unit } : next));
  draw();
}
$("period-before").addEventListener("click", () => setPeriod(movePeriod(period, -1)));
$("period-after").addEventListener("click", () => setPeriod(movePeriod(period, 1)));

const range = { from: el("input", { type: "date", max: END }), to: el("input", { type: "date", max: END }) };
$("range").append(wrap("Desde", range.from), wrap("Hasta", range.to));
$("range").addEventListener("submit", (event) => event.preventDefault());
$("range").addEventListener("change", () => setPeriod({ unit: "otro", from: range.from.value, to: range.to.value || END }));

function paintPeriod() {
  const pick = (unit: Unit) => {
    if (unit === "otro") return setPeriod({ ...period, unit });
    // From another year or month, stay near it.
    setPeriod(periodAt(unit, inside(period, today) ? today : period.from || today));
  };
  fill($("units"), ...UNITS.map(([unit, name]) => pressed(el("button", { key: unit, onclick: () => pick(unit) }, name), period.unit === unit)));
  $("period-name").textContent = periodTitle(period);
  const moves = period.unit === "mes" || period.unit === "año";
  for (const id of ["period-before", "period-after"]) $(id).hidden = !moves;
  labelled($("period-before"), period.unit === "año" ? "Año anterior" : "Mes anterior");
  labelled($("period-after"), period.unit === "año" ? "Año siguiente" : "Mes siguiente");
  $("range").hidden = $("shortcuts").hidden = period.unit !== "otro";
  if (range.from !== document.activeElement) range.from.value = period.from;
  if (range.to !== document.activeElement) range.to.value = period.to === END ? "" : period.to;
  const month = periodAt("mes", today);
  const quick: [string, Period][] = [["Este mes", month], ["Mes pasado", movePeriod(month, -1)], ["Últimos 3 meses", lastMonths(3, today)], ["Este año", periodAt("año", today)]];
  fill($("shortcuts"), ...quick.map(([name, p]) => pressed(el("button", { className: "outlined", key: name, onclick: () => setPeriod(p) }, name), p.unit === period.unit && p.from === period.from && p.to === period.to)));
}

// --- Filters ---

function setFilter(next: Partial<Filter>) {
  filter = { ...filter, ...next };
  page = PAGE;
  draw();
}
const toggled = <T>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

/** A button that opens a list of boxes to tick. */
function picker(name: string, none = name) {
  const title = el("summary"), list = el("div", { className: "options" });
  const node = el("details", { className: "picker" }, title, list);
  document.addEventListener("pointerdown", (event) => { if (!node.contains(event.target as Node)) node.open = false; });
  node.addEventListener("focusout", (event) => { if (event.relatedTarget && !node.contains(event.relatedTarget as Node)) node.open = false; });
  const paint = (options: { id: string; label: string; head?: string }[], chosen: string[], pick: (id: string) => void) => {
    title.textContent = !chosen.length ? none : chosen.length > 1 ? `${name} (${chosen.length})` : options.find((o) => o.id === chosen[0])?.label ?? name;
    fill(list, ...options.flatMap((o) => [
      ...(o.head ? [el("strong", {}, o.head)] : []),
      el("label", {}, el("input", { type: "checkbox", key: o.id, checked: chosen.includes(o.id), onchange: () => pick(o.id) }), o.label),
    ]), ...(options.length ? [] : [el("p", {}, "Todavía no hay.")]));
  };
  return { node, paint };
}

const f = {
  accounts: picker("Cuentas"), categories: picker("Categorías", "Todas las categorías"), kinds: picker("Tipo"),
  text: el("input", { type: "search", placeholder: "Almuerzo" }), min: moneyInput(null), max: moneyInput(null),
  by: el("select", {}, ...COLUMNS.flatMap(([id, name]) => [new Option(`${name}, de menor a mayor`, `${id} up`), new Option(`${name}, de mayor a menor`, `${id} down`)])),
};
$("filter-bar").append(wrap("Buscar en el detalle", f.text), f.accounts.node, f.kinds.node, wrap("Valor desde", f.min.input), wrap("Valor hasta", f.max.input));
$("category-filter").append(f.categories.node);
$("order").append(f.by);
for (const input of [f.text, f.min.input, f.max.input]) input.addEventListener("input", () => setFilter({ text: f.text.value, min: f.min.read(), max: f.max.read() }));
f.by.addEventListener("change", () => {
  const [by, way] = f.by.value.split(" ");
  sort = { by: by as Column, up: way === "up" };
  draw();
});

/** What is filtering, in words, and how to take each one away. */
function activeFilters(): { text: string; without: Partial<Filter> }[] {
  const accountName = (id: string) => ledger.accounts.find((a) => a.id === id)?.name ?? "Otra cuenta";
  return [
    ...filter.accounts.map((id) => ({ text: accountName(id), without: { accounts: toggled(filter.accounts, id) } })),
    ...filter.categories.map((id) => ({ text: id === NONE ? "Sin categoría" : nameOf(id), without: { categories: toggled(filter.categories, id) } })),
    ...filter.kinds.map((kind) => ({ text: NAMES[kind], without: { kinds: toggled(filter.kinds, kind) } })),
    ...(filter.min !== null ? [{ text: `Desde ${pesos(filter.min)}`, without: { min: null } }] : []),
    ...(filter.max !== null ? [{ text: `Hasta ${pesos(filter.max)}`, without: { max: null } }] : []),
    ...(filter.text.trim() ? [{ text: `"${filter.text.trim()}"`, without: { text: "" } }] : []),
  ];
}

function paintFilters() {
  const used = new Set(ledger.movements.flatMap((m) => [m.account_id, m.to_account_id, m.category_id]));
  const kinds = [["gasto", "De gastos"], ["ingreso", "De ingresos"]] as const;
  f.accounts.paint(byName(ledger.accounts.filter((a) => inUse(a) || used.has(a.id))).map((a) => ({ id: a.id, label: a.name })), filter.accounts, (id) => setFilter({ accounts: toggled(filter.accounts, id) }));
  f.categories.paint(
    [{ id: NONE, label: "Sin categoría" }, ...kinds.flatMap(([kind, head]) => byName(ledger.categories.filter((c) => c.kind === kind && (!c.deleted_at || used.has(c.id)))).map((c, i) => ({ id: c.id, label: c.name, head: i ? undefined : head })))],
    filter.categories, (id) => setFilter({ categories: toggled(filter.categories, id) }),
  );
  f.kinds.paint(Object.entries(NAMES).map(([id, label]) => ({ id, label })), filter.kinds, (id) => setFilter({ kinds: toggled(filter.kinds, id as Movement["kind"]) }));
  const set = (input: HTMLInputElement, value: string) => { if (input !== document.activeElement) input.value = value; };
  set(f.text, filter.text);
  set(f.min.input, filter.min === null ? "" : pesos(filter.min));
  set(f.max.input, filter.max === null ? "" : pesos(filter.max));
  f.by.value = `${sort.by} ${sort.up ? "up" : "down"}`;

  const open = opened.includes("filters"), active = activeFilters();
  $("filter-bar").hidden = !open;
  $("more-filters").setAttribute("aria-expanded", String(open));
  $("active-filters").hidden = !active.length;
  fill(
    $("active-filters"),
    ...active.map((a, i) => labelled(el("button", { className: "applied", key: `filter ${i}`, onclick: () => setFilter(a.without), innerHTML: icon("M6 6l12 12M18 6L6 18") }, a.text), `Quitar el filtro ${a.text}`)),
    el("button", { className: "link", key: "clear", onclick: () => { f.text.value = f.min.input.value = f.max.input.value = ""; setFilter(NO_FILTER); } }, "Quitar filtros"),
    el("p", {}, "Cambian los movimientos, lo que subió o bajó y las gráficas. Tus saldos y límites siguen completos."),
  );
}

// --- Drawing ---

/** The sections that can be hidden. Hidden, one line still tells the most important of each. */
const FOLDS = ["list", "limits", "payments", "changes", "charts"] as const;
type Fold = (typeof FOLDS)[number];
type Chart = "linea" | "barras" | "calendario";
/** Of this device only. */
const look = { folded: [] as Fold[], compare: "mes" as "mes" | "flujo", chart: "linea" as Chart, ...savedLook() };
function savedLook() {
  try {
    const saved = JSON.parse(localStorage.getItem(LOOK) ?? "{}");
    return {
      ...(Array.isArray(saved.folded) && { folded: FOLDS.filter((id) => saved.folded.includes(id)) }),
      ...(COMPARE.some(([id]) => id === saved.compare) && { compare: saved.compare }),
      ...(CHARTS.some(([id]) => id === saved.chart) && { chart: saved.chart }),
    };
  } catch {
    return {};
  }
}
function setLook(next: Partial<typeof look>) {
  Object.assign(look, next);
  localStorage.setItem(LOOK, JSON.stringify(look));
  draw();
}
for (const id of FOLDS) $(id).querySelector("h2 button")!.addEventListener("click", () => setLook({ folded: toggled(look.folded, id) }));

function draw() {
  drawAccounts();
  paintPeriod();
  paintFilters();
  const all = matching(ledger, filter);
  const here = within(all, period);
  const sections: Record<Fold, () => { short: string; body: () => void }> = {
    list: () => {
      const late = look.folded.includes("list") ? waiting(payments, "", today).length : 0;
      return { short: `${late ? `${late} por confirmar, ` : ""}${times(here.length)}`, body: () => { drawWaiting(); drawMovements(here); } };
    },
    limits: drawLimits, payments: drawPayments, changes: () => drawChanges(all, here), charts: () => drawCharts(all, here),
  };
  for (const id of FOLDS) {
    const section = $(id), button = section.querySelector("h2 button")!, folded = look.folded.includes(id);
    const { short, body } = sections[id]();
    button.setAttribute("aria-expanded", String(!folded));
    button.querySelector("path")!.setAttribute("d", folded ? "M6 9l6 6 6-6" : "M6 15l6-6 6 6");
    button.querySelector("small")!.textContent = folded || id === "list" ? short : "";
    $(`${id}-body`).hidden = folded;
    if (!folded) body();
  }
}

function drawAccounts() {
  const list = byName(ledger.accounts.filter(inUse)).map((a) => ({ account: a, value: balance(a, ledger.movements, today) }));
  const total = $("money-total").querySelector("b")!;
  total.textContent = secret(list.reduce((n, a) => n + a.value, 0));
  // Asterisks read aloud say nothing.
  if (hidden) labelled(total, "Saldo oculto").setAttribute("role", "img");
  else for (const name of ["aria-label", "role"]) total.removeAttribute(name);
  labelled($("hide-balances"), hidden ? "Mostrar saldos" : "Ocultar saldos").title = hidden ? "Mostrar saldos" : "Ocultar saldos";
  const later = ledger.movements.filter((m) => m.day > today).length;
  $("money-later").hidden = !later;
  $("money-later").textContent = later === 1 ? "Hay 1 movimiento con fecha futura que todavía no cuenta." : `Hay ${later} movimientos con fecha futura que todavía no cuentan.`;
  fill(
    $("accounts"),
    ...list.map(({ account: a, value }) => {
      const pick = () => setFilter({ accounts: toggled(filter.accounts, a.id) });
      const button = pressed(el("button", { onclick: pick, key: a.id }, el("span", {}, a.name), el("b", {}, secret(value)), ...(value < 0 && !hidden ? [el("small", {}, "Está en negativo. Revisa si falta un ingreso.")] : [])), filter.accounts.includes(a.id));
      if (hidden) labelled(button, `${a.name}, saldo oculto`);
      return el(
        "div", { className: "account" }, button,
        more(`Opciones de ${a.name}`, `${a.id} more`, () => editAccount(a)),
      );
    }),
    ...(list.length ? [] : [el("p", {}, "Agrega tus cuentas, como Nequi, el banco o el efectivo, para empezar a registrar.")]),
  );
  const archived = ledger.accounts.filter((a) => a.archived_at && !a.deleted_at).length;
  $("archived").hidden = !archived;
  $("archived").textContent = `Archivadas (${archived})`;
}

const filtering = () => activeFilters().length > 0;
const times = (n: number) => `${pesos(n).slice(1)} ${n === 1 ? "movimiento" : "movimientos"}`;
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);
/** The period inside a sentence: "diciembre", or "diciembre 2025" in another year. */
const inWords = (p: Period) => periodTitle(p).toLowerCase().replace(p.unit === "mes" ? ` ${today.slice(0, 4)}` : /$^/, "");
const other = (p: Period) => (p.unit === "otro" ? "el periodo anterior" : inWords(p));
/** The same, saying where it stops if it was cut. */
const upTo = (p: Period, whole: Period) => p.unit === "otro" ? inWords(p) : `${inWords(whole)}${p.to === whole.to ? "" : ` hasta el ${p.unit === "mes" ? dayNumber(p.to) : shortDay(p.to)}`}`;
const differs = (n: number) => (n ? `${pesos(Math.abs(n))} ${n > 0 ? "más" : "menos"}` : "Lo mismo");

// --- Movements ---

const setOpened = (what: (typeof opened)[number], open: boolean) => {
  opened = [...opened.filter((x) => x !== what), ...(open ? [what] : [])];
  page = PAGE;
  draw();
};
$("more-filters").addEventListener("click", () => setOpened("filters", !opened.includes("filters")));
onBack(() => {
  const top = opened[opened.length - 1];
  if (!top || $("money").hidden) return false;
  setOpened(top, false);
  const button = top === "filters" ? $("more-filters") : $("list").querySelector<HTMLElement>("h2 button")!;
  button.focus({ preventScroll: true });
  button.scrollIntoView({ block: "nearest" });
  return true;
});

const date = (day: string) => (period.unit === "mes" || period.unit === "año" ? shortDay(day) : `${shortDay(day)} ${day.slice(0, 4)}`);
const entry = (r: MovementRow) => el(
  "button", { className: "entry", onclick: run(() => editMovement(r.movement)), key: r.movement.id },
  el("span", { className: "what" }, el("span", {}, r.title), el("small", {}, [date(r.movement.day), r.category, r.account].join(", "))), el("strong", {}, r.amount),
);

function drawMovements(here: Movement[]) {
  const box = $("movements"), full = opened.includes("all");
  $("order").hidden = !full || !phone.matches;
  if (!here.length) return fill(box, el("p", {}, period.from > period.to ? "La fecha de inicio es posterior a la final." : filtering() ? "Ningún movimiento cumple esos filtros." : "No hay movimientos en este periodo."));
  const every = movementRows(ledger, here, filter.accounts, full ? sort : { by: "day", up: false });
  const all = every.length > SHORT ? [el("button", { className: "outlined", key: "all", onclick: () => setOpened("all", !full) }, full ? "Ver menos" : `Ver los ${every.length}`)] : [];
  if (!full) return fill(box, ...every.slice(0, SHORT).map(entry), ...all);
  const rows = every.slice(0, page);
  const total = signed(every.reduce((n, r) => n + r.counts, 0));
  const others = every.some((r) => r.movement.kind === "traslado" || r.movement.kind === "ajuste");
  const totalName = !others ? "Total" : filter.accounts.length ? "Total, con traslados y ajustes" : "Total, sin traslados ni ajustes";
  const rest = every.length > page ? [el("button", { className: "outlined", key: "rest", onclick: () => { page += PAGE; draw(); } }, `Mostrar más, faltan ${every.length - page}`)] : [];
  if (phone.matches) return fill(box, ...rows.map(entry), ...rest, el("p", { className: "title" }, el("strong", {}, totalName), el("strong", {}, total)), ...all);
  const heads = COLUMNS.map(([id, name]) => {
    const on = sort.by === id;
    const flip = () => { sort = { by: id, up: on ? !sort.up : id !== "day" && id !== "amount" }; draw(); };
    const head = el("th", {}, el("button", { onclick: flip, key: id, innerHTML: `${name}${on ? icon(sort.up ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6") : ""}` }));
    head.setAttribute("scope", "col");
    head.setAttribute("aria-sort", on ? (sort.up ? "ascending" : "descending") : "none");
    return head;
  });
  fill(box, el(
    "table", { className: "ledger" },
    el("thead", {}, el("tr", {}, ...heads, el("td", {}))),
    el("tbody", {}, ...rows.map((r) => el(
      "tr", {},
      el("td", {}, date(r.movement.day)), el("td", {}, r.title), el("td", {}, chip(r.category, r.color)), el("td", {}, r.account), el("td", {}, r.amount),
      el("td", {}, more(`Editar ${r.title}`, r.movement.id, run(() => editMovement(r.movement)))),
    ))),
    el("tfoot", {}, el("tr", {}, el("th", { colSpan: 4 }, totalName), el("td", {}, total), el("td", {}))),
  ), ...rest, ...all);
}

// --- Limits ---

function bar(length: number, className = "") {
  const node = el("i", { className });
  node.style.width = `${Math.min(100, length * 100)}%`;
  return node;
}

function drawLimits() {
  const monthly = period.unit === "mes";
  // Of all the spending: a filter would make a limit look less used than it is.
  const list = !monthly ? [] : liveCategories("gasto").filter((c) => c.monthly_limit)
    .map((c) => ({ c, s: limitState(spentIn(ledger.movements, c.id, monthOf(period.from)), c.monthly_limit!) }))
    .sort((a, b) => b.s.spent / b.s.limit - a.s.spent / a.s.limit);
  const count = (state: string) => list.filter(({ s }) => s.state === state).length;
  const passed = count("pasado"), near = count("cerca");
  const short = !monthly ? "Son por mes" : !list.length ? "Sin límites" : [...(passed ? [`${passed} ${passed === 1 ? "pasado" : "pasados"}`] : []), ...(near ? [`${near} cerca`] : [])].join(", ") || "Todo en orden";
  const body = () => {
    const note = !monthly ? "Los límites son por mes. Elige Mes para ver cómo van." : !list.length ? "Pon un límite a una categoría y verás cuánto te queda por gastar en el mes." : filtering() ? "Cuentan todos los gastos del mes. Los filtros no los cambian." : "";
    $("limits-note").hidden = !note;
    $("limits-note").textContent = note;
    fill($("limits-list"), ...list.map(({ c, s }) => el(
      "div", { className: s.state },
      el("div", { className: "title" }, el("strong", {}, c.name), el("span", {}, `${pesos(s.spent)} de ${pesos(s.limit)}`)),
      el("div", { className: "meter", ariaHidden: "true" }, bar(s.spent / s.limit)),
      el("div", { className: "title" }, el("span", {}, el("strong", {}, `${s.percent} %`), " gastado"), el("span", { className: "hint" }, ...(s.state === "bien" ? [] : [el("i", { innerHTML: WARNING })]), s.text)),
      labelled(el("button", { className: "link", key: c.id, onclick: run(() => editLimit(c)) }, "Cambiar"), `Cambiar el límite de ${c.name}`),
    )));
  };
  return { short, body };
}

// --- What went up and what went down ---

/** Against the period before, unless it has nothing to compare with. */
function compared(all: Movement[]) {
  const c = comparison(period, today);
  return c && within(all, c.then).some(isReal) ? c : undefined;
}

function drawChanges(all: Movement[], here: Movement[]) {
  const c = compared(all), list = changes(all, period, c);
  const before = c && previousPeriod(period)!;
  const short = list[0]?.total ? `Lo más alto: ${nameOf(list[0].id)}` : "Sin gastos";
  const body = () => {
    $("changes").querySelector("h2 span")!.textContent = c ? "Qué subió y qué bajó" : "En qué gastas más";
    const later = c?.partial ? within(here, { ...period, from: addDays(c.now.to, 1) }).filter((m) => m.kind === "gasto").reduce((n, m) => n + m.amount, 0) : 0;
    $("changes-note").textContent = c
      ? `Comparado con ${upTo(c.then, before!)}.${later ? ` No compara ${pesos(later)} que tienen fecha futura.` : ""}`
      : previousPeriod(period) ? `No hay datos en ${other(previousPeriod(period)!)} para comparar.` : "Elige un mes o un año para compararlo con el anterior.";
    $("changes-note").hidden = !list.length;
    const top = Math.max(1, ...list.map((x) => Math.max(x.total, x.before)));
    fill(
      $("bars"),
      ...list.map((x) => {
        const key = x.id ?? NONE, line = el("span", { className: "track" }, bar(x.total / top));
        if (x.before) {
          const mark = el("i", { className: "before" });
          mark.style.left = `${(x.before / top) * 100}%`;
          line.append(mark);
        }
        const part = x.total ? `${x.percent} % de tus gastos, ${times(x.count)}` : "Sin gastos ahora";
        const arrow = x.more ? [el("i", { className: "way", innerHTML: icon(x.more > 0 ? "M12 19V5M6 11l6-6 6 6" : "M12 5v14M6 13l6 6 6-6") })] : [];
        return pressed(
          el(
            "button", { onclick: () => setFilter({ categories: toggled(filter.categories, key) }), key },
            el("span", { className: "title" }, el("span", {}, nameOf(x.id)), el("strong", {}, pesos(x.total))), line,
            el("span", { className: "note" }, ...(c ? [...arrow, el("span", {}, `${differs(x.more)} que en ${other(before!)}`)] : [part])),
            ...(c ? [el("span", { className: "tip" }, part)] : []),
          ),
          filter.categories.includes(key),
        );
      }),
      ...(list.length ? [] : [el("p", {}, filtering() ? "Ningún gasto cumple esos filtros." : "No hay gastos en este periodo.")]),
    );
    const { income, spending } = totals(here);
    const tables = ([["Gastos", spending], ["Ingresos", income]] as const).filter(([, t]) => t.categories.length);
    $("category-tables").parentElement!.hidden = !tables.length;
    fill($("category-tables"), ...tables.map(([name, t]) => categoryTable(name, t)));
  };
  return { short, body };
}

/** A table whose first column names each row and whose others are numbers. */
function table(heads: string[], rows: (Node | string)[][]) {
  const cell = (tag: "th" | "td", content: Node | string, scope?: string) => {
    const node = el(tag, {}, content);
    if (scope) node.setAttribute("scope", scope);
    return node;
  };
  return el(
    "table", { className: "numbers" },
    el("thead", {}, el("tr", {}, ...heads.map((h) => cell("th", h, "col")))),
    el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map((c, i) => (i ? cell("td", c) : cell("th", c, "row")))))),
  );
}

const chip = (name: string, color: number | undefined) => el("span", { className: `chip c${color ?? ""}` }, name);

const categoryTable = (name: string, { total, categories }: { total: number; categories: CategoryTotal[] }) =>
  table([name, "Veces", "Parte", "Total"], [...categories.map((c) => [chip(nameOf(c.id), categoryOf(c.id)?.color), String(c.count), `${c.percent} %`, pesos(c.total)]), ["Total", String(categories.reduce((n, c) => n + c.count, 0)), "", pesos(total)]]);

// --- Charts ---

/** The month to compare with, and the day of the calendar that is open. Both go away when the period changes. */
let otherMonth = "", openDay = "";
const monthPeriod = (month: string) => periodAt("mes", `${month}-01`);
const openMonth = (id: string, more: Partial<Filter> = {}) => {
  filter = { ...filter, ...more };
  setPeriod(periodAt(id.length === 4 ? "año" : "mes", `${id}${id.length === 4 ? "-01" : ""}-01`));
};

function drawCharts(all: Movement[], here: Movement[]) {
  const flow = look.compare === "flujo", monthly = period.unit === "mes", month = monthOf(period.from);
  const { income: { total: income }, spending: { total: spending } } = totals(here);
  const left = income - spending;
  const short = flow ? (left < 0 ? `Gastaste ${pesos(-left)} de más` : `Te quedaron ${pesos(left)}`) : `${pesos(spending)} gastados`;
  const body = () => {
    const months = [...new Set(ledger.movements.filter(isReal).map((m) => monthOf(m.day)))].filter((m) => m !== month).sort().reverse();
    const before = addMonths(month, -1);
    const other = !monthly ? "" : months.includes(otherMonth) ? otherMonth : months.includes(before) ? before : "";
    const c = !monthly || flow ? compared(all) : other ? comparison(period, today, monthPeriod(other)) : undefined;
    drawChoices(flow, monthly && !flow ? months : [], other);
    drawHeadline(all, { flow, income, spending, here }, c, monthly && !flow && other ? monthPeriod(other) : previousPeriod(period), months.length > 0);
    const list = buckets(all, period, today);
    // The other month could be far from the six of the chart.
    if (other && !flow && !list.some((b) => b.id === other)) list.unshift({ id: other, ...sums(within(all, monthPeriod(other))) });
    const calendar = look.chart === "calendario";
    $("chart-note").textContent = "";
    fill($("legend"));
    $("day-list").hidden = true;
    $("values").hidden = calendar || !list.length;
    $("chart").className = "";
    if (!list.length) {
      $("chart-title").textContent = "";
      fill($("chart"), el("p", {}, filtering() ? "Ningún ingreso ni gasto cumple esos filtros." : "No hay ingresos ni gastos en este periodo."));
    } else if (calendar && monthly) drawCalendars(all, flow || !other ? [month] : [month, other], flow);
    else if (calendar) drawGrid(here, list, flow);
    else if (monthly && look.chart === "linea") drawDays(all, month, flow, other);
    else drawColumns(list, flow, month, other);
    $("chart-note").hidden = !$("chart-note").textContent;
  };
  return { short, body };
}

const sums = (movements: Movement[]) => {
  const { income, spending } = totals(movements);
  return { income: income.total, spending: spending.total };
};

function drawChoices(flow: boolean, months: string[], other: string) {
  const group = <T extends string>(name: string, options: readonly (readonly [T, string, string?])[], now: T, pick: (id: T) => void) => {
    const buttons = el("div", { className: "tabs" }, ...options.map(([id, text, path]) => pressed(el("button", { key: `${name} ${id}`, onclick: () => pick(id), innerHTML: path ? icon(path) : "" }, text), id === now)));
    buttons.setAttribute("role", "group");
    return el("div", {}, el("span", { ariaHidden: "true" }, name), labelled(buttons, name));
  };
  const select = el("select", { key: "other", onchange: () => { otherMonth = select.value; openDay = ""; draw(); } }, ...(other ? [] : [new Option("Elige un mes", "")]), ...months.map((m) => new Option(monthTitle(m), m)));
  select.value = other;
  fill(
    $("choices"), group("Comparar", COMPARE, flow ? "flujo" : "mes", (compare) => setLook({ compare })), group("Ver como", CHARTS, look.chart, (chart) => setLook({ chart })),
    ...(months.length ? [el("label", {}, el("span", {}, "Comparar con"), select)] : []),
  );
}

function drawHeadline(all: Movement[], { flow, income, spending, here }: { flow: boolean; income: number; spending: number; here: Movement[] }, c: Comparison | undefined, then: Period | undefined, canChoose: boolean) {
  const monthly = period.unit === "mes", going = period.to !== END && inside(period, today) && today < period.to;
  const when = period.unit === "mes" || period.unit === "año" ? `en ${inWords(period)}` : period.unit === "todo" ? "en total" : "en esas fechas";
  const now = going ? sums(within(all, { from: period.from, to: today })) : { income, spending };
  const lines: string[] = [];
  let title: string;
  if (flow) {
    title = income || spending ? `Entraron ${pesos(income)} y gastaste ${pesos(spending)}` : `No hay ingresos ni gastos ${when}`;
    if (income || spending) lines.push(!income ? "No hay ingresos en lo que estás viendo." : income >= spending ? `Te quedaron ${pesos(income - spending)}, el ${Math.floor(((income - spending) * 100) / income)} % de lo que entró.` : `Gastaste ${pesos(spending - income)} más de lo que entró.`);
  } else {
    title = !spending ? `No hay gastos ${when}` : going ? `Llevas ${pesos(now.spending)} gastados` : `Gastaste ${pesos(spending)} ${when}`;
    if (going && spending > now.spending) lines.push(`Hay otros ${pesos(spending - now.spending)} en gastos con fecha futura.`);
  }
  if (c && then && !flow) {
    const more = sums(within(all, c.now)).spending - sums(within(all, c.then)).spending;
    const height = !c.partial ? "" : c.now.to === today ? (monthly ? " a esta altura del mes" : " a esta altura") : `, los dos hasta el día ${dayNumber(c.then.to)}`;
    lines.push(`${differs(more)} que en ${other(then)}${height}.`);
  } else if (c && then) {
    const old = sums(within(all, c.then)), cut = sums(within(all, c.now));
    lines.push(`En ${upTo(c.then, then)} entraron ${pesos(old.income)} y gastaste ${pesos(old.spending)}: ahora ${differs(cut.income - old.income).toLowerCase()} de ingresos y ${differs(cut.spending - old.spending).toLowerCase()} de gastos.`);
  } else if (monthly && !flow) lines.push(canChoose ? "Elige abajo con qué mes compararlo." : "Todavía no hay otro mes para comparar.");
  const average = monthlyAverage(here);
  if (!monthly && average.months > 1) lines.push(`En promedio, cada mes entran ${pesos(average.income)} y gastas ${pesos(average.spending)}. Cuenta los ${average.months} meses con movimientos.`);
  $("headline").querySelector("strong")!.textContent = title;
  $("headline").querySelector("p")!.textContent = lines.join(" ");
}

/** One stop of the keyboard for the whole chart; the arrows go from one part to the next. */
function byArrows(buttons: HTMLElement[], down = 1) {
  const reach = (button: HTMLElement) => { for (const b of buttons) b.tabIndex = b === button ? 0 : -1; };
  reach(buttons.find((b) => b.ariaPressed === "true") ?? buttons[0]);
  buttons.forEach((button, i) => {
    button.addEventListener("focus", () => reach(button));
    button.addEventListener("keydown", (event) => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + down, ArrowUp: i - down, Home: 0, End: buttons.length - 1 }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      buttons[to]?.focus();
    });
  });
}

type Series = { name: string; className: "in" | "out" | "ref" };
interface Point {
  key: string;
  /** Under the column. */
  axis: string;
  title: string;
  /** One for each series, or undefined where there is nothing yet. */
  values: (number | undefined)[];
  className?: string;
  open?: () => void;
}

const legend = (series: Series[], reference?: string) => fill(
  $("legend"), ...[...series.map((s) => [s.name, s.className]), ...(reference ? [[reference, "ref"]] : [])].map(([name, kind]) => el("span", {}, el("i", { className: `${kind} ${look.chart}` }), name)),
);

/** Lines or columns over the same scale. Each part tells its values when pointed at, pressed or read aloud. */
function plot(points: Point[], series: Series[], reference?: number) {
  const lines = look.chart === "linea", count = points.length;
  const { step, lines: marks } = chartScale(Math.max(0, reference ?? 0, ...points.flatMap((p) => p.values.map((v) => v ?? 0))));
  const top = step * marks, percent = (value: number) => `${(value / top) * 100}%`;
  const scale = el("div", { className: "scale", ariaHidden: "true" }, ...Array.from({ length: marks + 1 }, (_, i) => {
    const line = el("span", {}, shortPesos(step * i));
    line.style.bottom = percent(step * i);
    return line;
  }));
  const x = (i: number) => (((i + 0.5) / count) * 1000).toFixed(1), y = (v: number) => (100 - (v / top) * 100).toFixed(2);
  const trace = (at: number) => points.flatMap((p, i) => (p.values[at] === undefined ? [] : [`${x(i)} ${y(p.values[at]!)}`]));
  const path = (at: number) => { const t = trace(at); return t.length ? `M${t.join("L")}L${t[t.length - 1]}` : ""; };
  const spent = series.findIndex((s) => s.className === "out"), area = trace(spent);
  const drawing = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  drawing.setAttribute("viewBox", "0 0 1000 100");
  drawing.setAttribute("preserveAspectRatio", "none");
  drawing.setAttribute("aria-hidden", "true");
  drawing.innerHTML = (lines && series.length === 1 || series.some((s) => s.className === "ref") ? `<path class="area" d="${area.length ? `M${area.join("L")}L${area[area.length - 1].split(" ")[0]} 100L${area[0].split(" ")[0]} 100Z` : ""}"/>` : "")
    + (reference ? `<path class="ref" d="M0 ${y(reference)}H1000"/>` : "")
    + (lines ? series.map((s, i) => `<path class="${s.className}" d="${path(i)}"/>`).join("") : "");
  const column = (value: number | undefined, className: string) => {
    const node = el("i", { className }, ...(series.length === 1 && value && count <= (phone.matches ? 6 : 12) ? [el("b", {}, roundPesos(value))] : []));
    node.style.height = percent(value ?? 0);
    return node;
  };
  const said = (v: number | undefined) => (v === undefined ? "Sin datos" : pesos(v));
  const buttons = points.map((p, i) => labelled(
    el(
      "button", { className: `${p.className ?? ""} ${i >= count / 2 ? "end" : ""}`, key: p.key, onclick: p.open },
      ...(lines ? [] : [el("span", { className: "pair" }, ...series.map((s, at) => column(p.values[at], s.className)))]), el("span", { className: "name" }, p.axis),
      el("span", { className: "tip" }, el("b", {}, p.title), ...series.map((s, at) => el("span", {}, `${said(p.values[at])} ${s.name.toLowerCase()}`))),
    ),
    `${p.title}: ${series.map((s, at) => `${s.name.toLowerCase()} ${said(p.values[at])}`).join(", ")}`,
  ));
  byArrows(buttons);
  $("chart").className = `plot ${count > 6 ? "many" : ""}`;
  fill($("chart"), scale, drawing, ...buttons);
  fill($("chart-table"), table([points[0].open ? (points[0].key.length === 4 ? "Año" : "Mes") : "Día", ...series.map((s) => s.name)], points.map((p) => [p.title, ...p.values.map(said)])));
}

/** A month day by day, each one added to the ones before. */
function drawDays(all: Movement[], month: string, flow: boolean, other: string) {
  const end = month === monthOf(today) ? today : END, days = daily(all, month);
  const against = !flow && other ? running(daily(all, other), "spending", other === monthOf(today) ? today : END) : [];
  const now = running(days, "spending", end), into = running(days, "income", end);
  const count = Math.max(days.length, against.length);
  const series: Series[] = flow ? [{ name: "Ingresos", className: "in" }, { name: "Gastos", className: "out" }]
    : [{ name: monthTitle(month), className: "out" }, ...(other ? [{ name: monthTitle(other), className: "ref" } as const] : [])];
  $("chart-title").textContent = flow ? "Ingresos y gastos sumados día a día" : "Tu gasto sumado día a día";
  legend(series);
  plot(Array.from({ length: count }, (_, i): Point => ({
    key: `day ${i + 1}`, axis: i === 0 || (i + 1) % 5 === 0 ? String(i + 1) : "", title: `Hasta el ${i + 1}`,
    values: flow ? [into[i], now[i]] : other ? [now[i], against[i]] : [now[i]],
  })), series);
}

/** Months or years side by side. */
function drawColumns(list: Bucket[], flow: boolean, month: string, other: string) {
  const years = list[0].id.length === 4, monthly = period.unit === "mes", now = today.slice(0, list[0].id.length);
  const usual = flow ? 0 : average(list);
  const series: Series[] = flow ? [{ name: "Ingresos", className: "in" }, { name: "Gastos", className: "out" }] : [{ name: "Gastos", className: "out" }];
  $("chart-title").textContent = `${flow ? "Ingresos y gastos" : "Tu gasto"} por ${years ? "año" : "mes"}`;
  legend(series, usual ? `Promedio, ${pesos(usual)}` : undefined);
  plot(list.map((b): Point => {
    const empty = b.id > now && !b.income && !b.spending, chosen = monthly && b.id === month;
    return {
      key: b.id, axis: years ? b.id : shortMonth(b.id), title: years ? b.id : monthTitle(b.id), values: (flow ? [b.income, b.spending] : [b.spending]).map((v) => (empty ? undefined : v)),
      className: chosen ? "chosen" : monthly && b.id === other ? "against" : monthly ? "far" : "", open: () => openMonth(b.id),
    };
  }), series, usual);
  $("chart-note").textContent = `Toca un ${years ? "año" : "mes"} para abrirlo.${list.some((b) => b.id === now) ? ` ${years ? now : capital(inWords(monthPeriod(now)))} todavía no termina.` : ""}`;
}

const heat = (value: number, most: number, className = "out") => {
  const node = el("i", { className });
  // The root keeps the small ones visible next to a rent.
  node.style.opacity = value > 0 ? String(0.46 * (0.2 + 0.8 * Math.sqrt(value / most))) : "0";
  return node;
};
const heatScale = () => {
  $("legend").append(el("span", {}, "Gastaste menos", ...[0.04, 0.16, 0.36, 0.64, 1].map((v) => el("span", { className: "step" }, heat(v, 1))), "más"));
};

function drawCalendars(all: Movement[], months: string[], flow: boolean) {
  const data = months.map((month) => ({ month, days: daily(all, month) }));
  const most = Math.max(1, ...data.flatMap(({ days }) => days.flatMap((d) => (flow ? [d.income, d.spending] : [d.spending]))));
  const width = (value: number, className: string) => {
    const node = el("i", { className });
    node.style.width = value ? `max(6px, ${Math.sqrt(value / most) * 60}%)` : "0";
    return node;
  };
  const said = (day: string) => `${dayNumber(day)} de ${inWords(monthPeriod(monthOf(day)))}`;
  $("chart-title").textContent = flow ? "Lo que entró y salió cada día" : "Lo que gastaste cada día";
  if (flow) legend([{ name: "Ingresos", className: "in" }, { name: "Gastos", className: "out" }]);
  else heatScale();
  $("chart").className = `calendars ${flow ? "flow" : ""}`;
  fill($("chart"), ...data.map(({ month, days }) => {
    const cells = days.map((d) => pressed(labelled(
      el(
        "button", { key: d.id, className: d.id > today ? "later" : "", onclick: () => { openDay = openDay === d.id ? "" : d.id; draw(); } },
        ...(flow ? [] : [heat(d.spending, most)]), el("b", {}, String(dayNumber(d.id))),
        ...(flow ? [el("span", {}, width(d.income, "in"), d.income ? roundPesos(d.income) : ""), el("span", {}, width(d.spending, "out"), d.spending ? roundPesos(d.spending) : "")] : [el("span", {}, d.spending ? roundPesos(d.spending) : "")]),
      ),
      `${said(d.id)}, gastos ${pesos(d.spending)}${d.income ? `, ingresos ${pesos(d.income)}` : ""}`,
    ), openDay === d.id));
    byArrows(cells, 7);
    return el(
      "div", {}, el("div", { className: "title" }, el("strong", {}, monthTitle(month)), ...(flow ? [] : [el("strong", {}, pesos(days.reduce((n, d) => n + d.spending, 0)))])),
      el("div", { className: "days" }, ...DAYS.map((name) => el("small", { ariaHidden: "true" }, name.slice(0, 3))), ...Array.from({ length: weekday(days[0].id) }, () => el("span")), ...cells),
    );
  }));
  $("chart-note").textContent = "Toca un día para ver sus movimientos.";
  if (!openDay || !months.includes(monthOf(openDay))) return;
  const rows = movementRows(ledger, all.filter((m) => m.day === openDay), filter.accounts, { by: "day", up: false });
  $("day-list").hidden = false;
  fill(
    $("day-list"), el("div", { className: "title" }, el("h3", {}, `El ${said(openDay)}`), el("button", { className: "outlined", key: "close day", onclick: () => { openDay = ""; draw(); } }, "Cerrar")),
    ...rows.map(entry), ...(rows.length ? [] : [el("p", {}, "No hubo movimientos este día.")]),
  );
}

/** The calendar of a year or longer: a row for each category, a column for each month. */
function drawGrid(here: Movement[], list: Bucket[], flow: boolean) {
  const ids = list.map((b) => b.id), years = ids[0].length === 4, title = (id: string) => (years ? id : monthTitle(id));
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const rows: { name: string; values: number[]; total: number; kind: string; category?: string }[] = flow
    ? [["Ingresos", list.map((b) => b.income), "in"], ["Gastos", list.map((b) => b.spending), "out"], ["Te quedó", list.map((b) => b.income - b.spending), ""]].map(([name, values, kind]) => ({ name: name as string, values: values as number[], total: sum(values as number[]), kind: kind as string }))
    : categoryGrid(here, ids).map((r) => ({ name: nameOf(r.id), values: r.values, total: r.total, kind: "out", category: r.id ?? NONE }));
  $("chart-title").textContent = flow ? `Lo que entró y salió cada ${years ? "año" : "mes"}` : `Tus categorías ${years ? "año a año" : "mes a mes"}`;
  if (!rows.length) return fill($("chart"), el("p", {}, filtering() ? "Ningún gasto cumple esos filtros." : "No hay gastos en este periodo."));
  if (!flow) heatScale();
  const most = Math.max(1, ...rows.flatMap((r) => (r.kind ? r.values : [])));
  const buttons: HTMLElement[] = [];
  const grid = table(["", ...ids.map((id) => (years ? id : shortMonth(id))), "Total"], rows.map((r) => [r.name, ...r.values.map((v, i) => {
    const button = labelled(el("button", { key: `${r.name} ${ids[i]}`, onclick: () => openMonth(ids[i], r.category ? { categories: [r.category] } : {}) }, ...(r.kind ? [heat(v, most, r.kind)] : []), el("span", {}, v ? roundPesos(v) : "")), `${r.name} en ${title(ids[i]).toLowerCase()}: ${pesos(v)}`);
    buttons.push(button);
    return button;
  }), pesos(r.total)]));
  grid.className = "grid";
  grid.style.setProperty("--columns", String(ids.length));
  byArrows(buttons, ids.length);
  $("chart").className = "wide-grid";
  fill($("chart"), grid);
  // On a phone not all fit: start with the last ones that have something.
  const last = buttons[list.reduce((at, b, i) => (b.income || b.spending ? i : at), 0)];
  $("chart").scrollLeft = last.offsetLeft + last.offsetWidth + 8 - $("chart").clientWidth;
  $("chart-note").textContent = `Toca una casilla para abrir ese ${years ? "año" : "mes"}.`;
}

// --- Export ---

$("money-export").addEventListener("click", run(async () => {
  const here = matching(ledger, { ...filter, from: period.from, to: period.to });
  const everything = here.length === ledger.movements.length;
  const answer = await ask({
    title: "Exportar a Excel",
    text: "Lleva gráficos, fórmulas y una hoja para cada cosa. El CSV solo tiene la lista, para pasarla a otro programa.",
    actions: [
      { value: "here", label: `${everything ? "Exportar todo" : "Exportar lo que estás viendo"}, ${times(here.length)}` },
      ...(everything ? [] : [{ value: "all", label: `Exportar todo, ${times(ledger.movements.length)}` }]),
      { value: "csv", label: "Exportar en CSV lo que estás viendo" },
    ],
  });
  if (!answer) return;
  const all = answer.action === "all";
  const list = all ? ledger.movements : here, shown = all ? periodAt("todo", today) : period;
  const type = answer.action === "csv" ? "csv" : "xlsx";
  const target = await saveDialog({ defaultPath: `${fileName(`Dinero, ${periodTitle(shown).toLowerCase()}`)}.${type}`, filters: [{ name: type === "csv" ? "CSV" : "Excel", extensions: [type] }] });
  if (!target) return;
  const active = all ? [] : activeFilters().map((a) => a.text);
  if (type === "csv") await writeFile(target, new TextEncoder().encode(movementsCsv(ledger, list)));
  else {
    const notes = [
      active.length ? `Solo tiene lo que cumple estos filtros: ${active.join(", ")}.` : "Sin filtros: tiene todos los movimientos del periodo.",
      `Creado el ${shortDay(today)} ${today.slice(0, 4)}. Puedes cambiar los movimientos en su hoja: los totales y los gráficos se actualizan.`,
    ];
    const book = workbook(ledger, list, today, { title: `Dinero, ${periodTitle(shown).toLowerCase()}`, notes }, shown.unit === "mes" && !active.length);
    await writeFile(target, new Uint8Array(await invoke<ArrayBuffer>("money_xlsx", { book })));
  }
  status("Movimientos exportados.");
  await ask({ title: "Listo, archivo guardado", text: `Tiene ${times(list.length)}.`, actions: [], cancel: "Cerrar" });
}));

draw();
