import { invoke } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { dayOf } from "./agenda.ts";
import { ask } from "./ask.ts";
import { $, COLORS, el, fail, fill, freeColor, icon, labelled, more, pressed, run, status } from "./dom.ts";
import { fileName } from "./export.ts";
import {
  balance, buckets, chartScale, END, inside, inUse, lastMonths, limitHint, limitState, matching, monthlyAverage, monthOf, monthTitle, movementRows, movementsCsv, movePeriod, NAMES,
  NO_FILTER, NONE, periodAt, periodTitle, pesos, previousPeriod, readPesos, shortDay, shortMonth, shortPesos, signed, spentIn, totals, workbook,
  type CategoryTotal, type Column, type Filter, type Ledger, type Period, type Unit,
} from "./money.ts";
import { publishMoney, quickMovements } from "./native.ts";
import type { Account, MoneyCategory, Movement, Notebook } from "./notebook.ts";
import { phone } from "./platform.ts";

const WARNING = icon("M12 4L2.5 20h19zM12 10v4M12 17v.1");
const EMPTY: Ledger = { accounts: [], categories: [], movements: [] };
const COLUMNS: [Column, string][] = [["day", "Fecha"], ["detail", "Detalle"], ["category", "Categoría"], ["account", "Cuenta"], ["amount", "Valor"]];
const KINDS = [["gasto", "Gasto"], ["ingreso", "Ingreso"], ["traslado", "Traslado"]] as const;
const UNITS: [Unit, string][] = [["mes", "Mes"], ["año", "Año"], ["todo", "Todo"], ["otro", "Personalizado"]];
const CHART_HEIGHT = 160;
/** Rows drawn at once: thousands of them would make every tap slow. */
const PAGE = 200;
const LAST_PERIOD = "money-period";
const HIDDEN = "money-hidden";

let book: Notebook | undefined;
let changed = () => {};
let ledger = EMPTY;
let today = dayOf(new Date());
let period = periodAt("mes", today);
/** Its dates stay open: the period has them. */
let filter = NO_FILTER;
let page = PAGE;
/** Of this device only, and read before anything is drawn. */
let hidden = localStorage.getItem(HIDDEN) !== null;
let sort: { by: Column; up: boolean } = { by: "day", up: false };
let view: "list" | "categories" = "list";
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
  register.clear();
  draw();
  publishMoney(null);
}

export async function refreshMoney() {
  const from = book;
  if (!from) return;
  const quick = quickMovements(from.uid);
  for (const { id, created_at, ...fields } of quick) await from.addOnce("movements", id, created_at, fields);
  const next = await from.money();
  if (from !== book) return;
  const now = dayOf(new Date());
  if (now !== today) {
    register.newDay(today, now);
    if ((period.unit === "mes" || period.unit === "año") && period.from === periodAt(period.unit, today).from) period = periodAt(period.unit, now);
    today = now;
  }
  ledger = next;
  const state = JSON.stringify([ledger, today]);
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
  else node.append(kinds, wrap("Valor", amount.input), accountBox, targetBox, wrap("Detalle", detail), categories, hint, wrap("Fecha", day));
  paint();
  if (kind === "ajuste") for (const field of [amount.input, account, target]) field.setCustomValidity("");
  return {
    node, paint, amount: amount.input,
    read: (): Partial<Movement> => old?.kind === "ajuste" ? { detail: detail.value.trim(), day: day.value } : {
      kind, amount: amount.read()!, detail: detail.value.trim(), day: day.value,
      account_id: account.value, to_account_id: kind === "traslado" ? target.value : null, category_id: category,
    },
    clear: () => { amount.input.value = detail.value = ""; category = null; paint(); },
    /** Keeps the date on today when the day changes, unless another was chosen. */
    newDay: (before: string, now: string) => { if (day.value === before) day.value = now; },
  };
}

async function addMovement(fields: Partial<Movement>) {
  const id = await book?.add("movements", fields);
  await edited();
  // So that the new one is in the list.
  if (!inside(period, fields.day!)) setPeriod(periodAt("mes", fields.day!));
  if (!matching(ledger, filter).some((m) => m.id === id)) setFilter(NO_FILTER);
}

const register = movementFields();
$("register").append(register.node, el("button", { type: "submit", className: "primary" }, "Registrar"));
$("register").addEventListener("submit", (event) => {
  event.preventDefault();
  void run(async () => {
    await addMovement(register.read());
    register.clear();
    register.amount.focus();
  })();
});
$("new-movement").addEventListener("click", run(() => newMovement()));

export async function newMovement(kind?: "gasto" | "ingreso") {
  if (!ledger.accounts.some(inUse)) return editAccount();
  const fields = movementFields(undefined, kind);
  if (await ask({ title: "Registrar un movimiento", content: fields.node, actions: [{ value: "ok", label: "Registrar" }] })) await addMovement(fields.read());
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
  $("period-arrows").hidden = !moves;
  labelled($("period-before"), period.unit === "año" ? "Año anterior" : "Mes anterior");
  labelled($("period-after"), period.unit === "año" ? "Año siguiente" : "Mes siguiente");
  $("range").hidden = period.unit !== "otro";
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
function picker(name: string) {
  const title = el("summary"), list = el("div", { className: "options" });
  const node = el("details", { className: "picker" }, title, list);
  document.addEventListener("pointerdown", (event) => { if (!phone.matches && !node.contains(event.target as Node)) node.open = false; });
  node.addEventListener("focusout", (event) => { if (!phone.matches && event.relatedTarget && !node.contains(event.relatedTarget as Node)) node.open = false; });
  const paint = (options: { id: string; label: string; head?: string }[], chosen: string[], pick: (id: string) => void) => {
    title.textContent = chosen.length ? `${name} (${chosen.length})` : name;
    fill(list, ...options.flatMap((o) => [
      ...(o.head ? [el("strong", {}, o.head)] : []),
      el("label", {}, el("input", { type: "checkbox", key: o.id, checked: chosen.includes(o.id), onchange: () => pick(o.id) }), o.label),
    ]), ...(options.length ? [] : [el("p", {}, "Todavía no hay.")]));
  };
  return { node, paint };
}

const f = {
  accounts: picker("Cuentas"), categories: picker("Categorías"), kinds: picker("Tipo"),
  text: el("input", { type: "search", placeholder: "Almuerzo" }), min: moneyInput(null), max: moneyInput(null),
  by: el("select", {}, ...COLUMNS.flatMap(([id, name]) => [new Option(`${name}, de menor a mayor`, `${id} up`), new Option(`${name}, de mayor a menor`, `${id} down`)])),
};
const filterForm = el(
  "div", { className: "filters" }, wrap("Buscar en el detalle", f.text), f.accounts.node, f.categories.node, f.kinds.node,
  wrap("Valor desde", f.min.input), wrap("Valor hasta", f.max.input), wrap("Orden", f.by),
);
for (const input of [f.text, f.min.input, f.max.input]) input.addEventListener("input", () => setFilter({ text: f.text.value, min: f.min.read(), max: f.max.read() }));
f.by.addEventListener("change", () => {
  const [by, way] = f.by.value.split(" ");
  sort = { by: by as Column, up: way === "up" };
  draw();
});
$("open-filters").addEventListener("click", run(async () => {
  await ask({ title: "Filtros", content: filterForm, actions: [], cancel: "Ver movimientos" });
  filterForm.remove(); // The closed sheet still holds it.
  draw();
}));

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

function paintFilters(count: number) {
  // On a phone they are only in the sheet that the button opens.
  if (!filterForm.closest("dialog")) {
    if (phone.matches) filterForm.remove();
    else if (!filterForm.parentElement) $("filter-bar").append(filterForm);
  }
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

  const active = activeFilters();
  $("open-filters").textContent = active.length ? `Filtros (${active.length})` : "Filtros";
  fill(
    $("active-filters"),
    ...active.map((a, i) => labelled(el("button", { className: "applied", key: `filter ${i}`, onclick: () => setFilter(a.without), innerHTML: icon("M6 6l12 12M18 6L6 18") }, a.text), `Quitar el filtro ${a.text}`)),
    ...(active.length ? [el("button", { className: "link", key: "clear", onclick: () => { f.text.value = f.min.input.value = f.max.input.value = ""; setFilter(NO_FILTER); } }, "Limpiar")] : []),
    el("span", {}, times(count)),
  );
}

// --- Drawing ---

function draw() {
  register.paint();
  drawAccounts();
  paintPeriod();
  const all = matching(ledger, filter);
  const here = all.filter((m) => inside(period, m.day));
  const { income, spending } = totals(here);
  $("period-totals").replaceChildren(...([["Ingresos", income.total], ["Gastos", spending.total], [period.unit === "mes" ? "Te queda del mes" : "Balance", income.total - spending.total]] as const)
    .map(([name, value]) => el("div", {}, el("dt", {}, name), el("dd", {}, pesos(value)))));
  drawCompared(all, income.total, spending.total);
  $("limits-section").hidden = period.unit !== "mes";
  if (period.unit === "mes") drawLimits();
  drawBars(spending.categories);
  drawMonths(all, here);
  pressed($("show-list"), view === "list");
  pressed($("show-categories"), view === "categories");
  $("list-view").hidden = view !== "list";
  $("category-view").hidden = view !== "categories";
  paintFilters(here.length);
  drawMovements(here);
  fill($("category-view"), ...([["Gastos", spending], ["Ingresos", income]] as const).filter(([, t]) => t.categories.length).map(([name, t]) => categoryTable(name, t)));
  if (!$("category-view").childElementCount) fill($("category-view"), el("p", {}, "No hay ingresos ni gastos en este periodo."));
}

/** Against the whole period before, said in words, and only if it has something to compare with. */
function drawCompared(all: Movement[], income: number, spending: number) {
  const before = previousPeriod(period);
  const then = before && all.filter((m) => inside(before, m.day) && (m.kind === "gasto" || m.kind === "ingreso"));
  $("compared").hidden = !then?.length;
  if (!then?.length) return;
  const old = totals(then);
  const change = (now: number, was: number) => (now === was ? "lo mismo" : `${pesos(Math.abs(now - was))} ${now > was ? "más" : "menos"}`);
  $("compared").textContent = `Periodo anterior, ${periodTitle(before!).toLowerCase()} completo: ingresos de ${pesos(old.income.total)} y gastos de ${pesos(old.spending.total)}. Ahora hay ${change(income, old.income.total)} en ingresos y ${change(spending, old.spending.total)} en gastos.`;
}
$("show-list").addEventListener("click", () => { view = "list"; draw(); });
$("show-categories").addEventListener("click", () => { view = "categories"; draw(); });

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
      const pick = () => { view = "list"; setFilter({ accounts: toggled(filter.accounts, a.id) }); };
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

function bar(length: number, className = "") {
  const node = el("i", { className });
  node.style.width = `${Math.min(100, length * 100)}%`;
  return node;
}

function drawLimits() {
  const list = liveCategories("gasto").filter((c) => c.monthly_limit)
    .map((c) => ({ c, s: limitState(spentIn(ledger.movements, c.id, monthOf(period.from)), c.monthly_limit!) }))
    .sort((a, b) => b.s.spent / b.s.limit - a.s.spent / a.s.limit);
  fill(
    $("limits"),
    ...list.map(({ c, s }) => el(
      "div", { className: s.state },
      el("div", { className: "title" }, el("strong", {}, c.name), el("span", {}, `${pesos(s.spent)} de ${pesos(s.limit)}`)),
      el("div", { className: "meter", ariaHidden: "true" }, bar(s.spent / s.limit)),
      el(
        "div", { className: "title" },
        el("span", { className: "hint" }, ...(s.state === "bien" ? [] : [el("i", { innerHTML: WARNING })]), s.text),
        labelled(el("button", { className: "link", key: c.id, onclick: run(() => editLimit(c)) }, "Cambiar"), `Cambiar el límite de ${c.name}`),
      ),
    )),
    ...(list.length ? [] : [el("p", {}, "Pon un límite a una categoría y verás cuánto te queda por gastar en el mes.")]),
  );
}

const filtering = () => activeFilters().length > 0;
const times = (n: number) => `${n} ${n === 1 ? "movimiento" : "movimientos"}`;

function drawBars(categories: CategoryTotal[]) {
  fill(
    $("bars"),
    ...categories.map((c) => {
      const key = c.id ?? NONE;
      const pick = () => { view = "list"; setFilter({ categories: toggled(filter.categories, key) }); };
      return pressed(
        el(
          "button", { onclick: pick, key }, el("span", { className: "title" }, el("span", {}, nameOf(c.id)), el("strong", {}, pesos(c.total))), bar(c.total / categories[0].total),
          el("span", { className: "tip" }, `${c.percent} % de tus gastos, ${times(c.count)}`),
        ),
        filter.categories.includes(key),
      );
    }),
    ...(categories.length ? [] : [el("p", {}, filtering() ? "Ningún gasto cumple esos filtros." : "No hay gastos en este periodo.")]),
  );
}

function drawMonths(all: Movement[], here: Movement[]) {
  const list = buckets(all, period, today);
  const years = list[0]?.id.length === 4;
  $("months-title").textContent = `Ingresos y gastos por ${years ? "año" : "mes"}`;
  const average = monthlyAverage(here);
  $("average").hidden = period.unit === "mes" || average.months < 2;
  $("average").textContent = `En promedio, cada mes entran ${pesos(average.income)} y gastas ${pesos(average.spending)}. Cuenta los ${average.months} meses con movimientos.`;
  $("months-table").parentElement!.hidden = !list.length;
  $("months").className = list.length > 6 ? "many" : "";
  $("months").style.setProperty("--columns", String(list.length));
  if (!list.length) return fill($("months"), el("p", {}, filtering() ? "Ningún ingreso ni gasto cumple esos filtros." : "No hay ingresos ni gastos en este periodo."));
  const title = (id: string) => (years ? id : monthTitle(id));
  const { step, lines } = chartScale(Math.max(...list.flatMap((b) => [b.income, b.spending])));
  const height = (value: number) => `${(value / (step * lines)) * CHART_HEIGHT}px`;
  const column = (value: number, className: string) => {
    const node = el("i", { className });
    node.style.height = height(value);
    return node;
  };
  const scale = el("div", { className: "scale", ariaHidden: "true" }, ...Array.from({ length: lines + 1 }, (_, i) => {
    const line = el("span", {}, shortPesos(step * i));
    line.style.bottom = height(step * i);
    return line;
  }));
  fill($("months"), scale, ...list.map((b, i) =>
    pressed(
      labelled(
        el(
          "button", { className: i >= list.length / 2 ? "end" : "", onclick: () => setPeriod(periodAt(years ? "año" : "mes", `${b.id}${years ? "-01" : ""}-01`)), key: b.id },
          el("span", { className: "pair" }, column(b.income, "in"), column(b.spending, "out")), el("span", { className: "name" }, years ? b.id : shortMonth(b.id)),
          el("span", { className: "tip" }, el("b", {}, title(b.id)), el("span", {}, `${pesos(b.income)} ingresos`), el("span", {}, `${pesos(b.spending)} gastos`)),
        ),
        `${title(b.id)}: ingresos ${pesos(b.income)}, gastos ${pesos(b.spending)}`,
      ),
      period.unit === "mes" && b.id === monthOf(period.from),
    )));
  fill($("months-table"), table([years ? "Año" : "Mes", "Ingresos", "Gastos"], list.map((b) => [title(b.id), pesos(b.income), pesos(b.spending)])));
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

function drawMovements(here: Movement[]) {
  const every = movementRows(ledger, here, filter.accounts, sort);
  const rows = every.slice(0, page);
  const total = signed(every.reduce((n, r) => n + r.counts, 0));
  const others = every.some((r) => r.movement.kind === "traslado" || r.movement.kind === "ajuste");
  const totalName = !others ? "Total" : filter.accounts.length ? "Total, con traslados y ajustes" : "Total, sin traslados ni ajustes";
  const box = $("movements");
  const open = (m: Movement) => run(() => editMovement(m));
  const date = (day: string) => ((period.unit === "mes" || period.unit === "año") ? shortDay(day) : `${shortDay(day)} ${day.slice(0, 4)}`);
  if (!rows.length) return fill(box, el("p", {}, period.from > period.to ? "La fecha de inicio es posterior a la final." : filtering() ? "Ningún movimiento cumple esos filtros." : "No hay movimientos en este periodo."));
  const rest = every.length > page ? [el("button", { className: "outlined", key: "rest", onclick: () => { page += PAGE; draw(); } }, `Mostrar más, faltan ${every.length - page}`)] : [];
  if (phone.matches)
    return fill(
      box,
      ...rows.map((r) => el(
        "button", { className: "entry", onclick: open(r.movement), key: r.movement.id },
        el("span", { className: "what" }, el("span", {}, r.title), el("small", {}, [date(r.movement.day), r.category, r.account].join(", "))), el("strong", {}, r.amount),
      )),
      ...rest,
      el("p", { className: "title" }, el("strong", {}, totalName), el("strong", {}, total)),
    );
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
      el("td", {}, more(`Editar ${r.title}`, r.movement.id, open(r.movement))),
    ))),
    el("tfoot", {}, el("tr", {}, el("th", { colSpan: 4 }, totalName), el("td", {}, total), el("td", {}))),
  ), ...rest);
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
