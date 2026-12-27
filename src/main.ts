import "./theme.ts";
import Database from "@tauri-apps/plugin-sql";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { readMoneyLink, readPaymentLink, readTaskLink } from "./links.ts";
import { $, fail, status } from "./dom.ts";
import { onBack } from "./back.ts";
import { closeMoney, newMovement, openMoney, payFromNotice, refreshMoney, showWaiting } from "./dinero.ts";
import { GROUPS, Notebook, type Remote } from "./notebook.ts";
import { listenToWidget, showTasksWindow } from "./native.ts";
import { closeNotebook, flush, onReplaced, openNotebook, refresh } from "./notes.ts";
import { isAndroid } from "./platform.ts";
import { isOldSchema, remoteFor, supabase } from "./remote.ts";
import { createStart } from "./start.ts";
import { closeAgenda, go, openAgenda, refreshAgenda, showTasks } from "./tasks.ts";
import { usernameOf } from "./username.ts";

const LAST_USER = "last-user";
const LAST_NAME = "last-name"; // Shown also without connection.
const db = await Database.load("sqlite:noteday.db");

let book: Notebook | undefined;
let remote: Remote | undefined;
let channels: RealtimeChannel[] = [];

// --- Sync ---

let timer: number | undefined;
let syncing = false;
let again = false;
/** The last sync worked and the server is announcing changes. */
let healthy = false;

function scheduleSync() {
  clearTimeout(timer);
  timer = window.setTimeout(sync, 1000);
}

async function sync() {
  if (!book || !remote) return;
  if (syncing) {
    again = true;
    return;
  }
  syncing = true;
  const current = book;
  try {
    await current.sync(remote);
    healthy = channels.every((c) => (c.state as string) === "joined");
    if (current === book) status("Sincronizado");
  } catch (error) {
    console.warn(error);
    const [failed, ...others] = current.failed;
    const onlyPayments = isOldSchema(error) && !others.length && failed?.[0] === "payments";
    // Everything else works: trying again every few minutes is enough.
    healthy = onlyPayments && channels.slice(0, -1).every((c) => (c.state as string) === "joined");
    if (current === book)
      status(
        onlyPayments ? "Sincronizado, menos los pagos que se repiten: falta actualizar la base de datos en Supabase."
        : isOldSchema(error) ? "Guardado en este dispositivo. Falta actualizar la base de datos en Supabase."
        : "Guardado en este dispositivo. Se sincronizará cuando haya conexión.",
      );
  } finally {
    syncing = false;
  }
  if (current === book) await Promise.all([refresh(), refreshAgenda(), refreshMoney()]).catch(fail);
  if (again) {
    again = false;
    scheduleSync();
  }
}

window.addEventListener("online", sync);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  void sync();
  // Not after the sync, which can take long with a bad connection.
  refreshMoney().catch(fail);
});
// Realtime is the fast path; this covers a dropped channel and failed uploads.
// shortcut: each sync lists every id, about 100 KB after a year of five daily routines; ask only for recent rows if that weighs.
let ticks = 0;
setInterval(() => {
  if (!healthy || ++ticks % 10 === 0) void sync();
}, 30_000);

// --- Account ---

async function open(uid: string) {
  if (book?.uid === uid) return;
  await close();
  book = new Notebook(db as never, uid, onReplaced);
  remote = supabase && remoteFor(supabase, uid);
  await openNotebook(book, remote, scheduleSync);
  // A payment ticked in the agenda is money, and one recorded in Dinero changes the agenda and the notices.
  await openAgenda(book, () => { scheduleSync(); refreshMoney().catch(fail); });
  await openMoney(book, () => { scheduleSync(); refreshAgenda().catch(fail); });
  start?.hide();
  $("app").hidden = false;
  if (wanted) showMoney(wanted);
  if (paid) pay(paid);
  if (!supabase) return status("Supabase sin configurar: las notas solo se guardan en este dispositivo.");
  $("account").hidden = false;
  // One channel per group: one that asks for a table the server lacks gets nothing at all.
  channels = GROUPS.map((tables) => {
    const channel = supabase!.channel(tables[1]);
    for (const table of tables) channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `user_id=eq.${uid}` }, scheduleSync);
    return channel.subscribe((state) => {
      if (state === "SUBSCRIBED") void sync();
    });
  });
  await sync();
}

async function close() {
  for (const channel of channels) void supabase?.removeChannel(channel);
  channels = [];
  await closeNotebook();
  await closeAgenda();
  closeMoney();
  book = remote = undefined;
  $("app").hidden = true;
}

$("logout").addEventListener("click", async () => {
  await flush().catch(fail);
  const { error } = await supabase!.auth.signOut({ scope: "local" });
  if (error) fail(error);
});

const start =
  supabase &&
  createStart($("start"), supabase, () => {
    start!.hide();
    $("app").hidden = false;
  });
$("change-password").addEventListener("click", () => {
  $("app").hidden = true;
  start!.show("clave");
});

if (supabase && start) {
  supabase.auth.onAuthStateChange((event, session) => {
    // Supabase calls made inside this callback would deadlock, so leave it first.
    setTimeout(async () => {
      if (event === "SIGNED_OUT") {
        localStorage.removeItem(LAST_USER);
        localStorage.removeItem(LAST_NAME);
        await close().catch(fail);
        start.show("inicio");
      } else if (session) {
        localStorage.setItem(LAST_USER, session.user.id);
        const name = ($("user").textContent = usernameOf(session.user.email ?? ""));
        localStorage.setItem(LAST_NAME, name);
        open(session.user.id).catch(fail);
      }
    });
  });
  // An expired session cannot be renewed offline; the notes must still open.
  const lastUser = localStorage.getItem(LAST_USER);
  $("user").textContent = localStorage.getItem(LAST_NAME);
  if (lastUser) open(lastUser).catch(fail);
  else start.show("inicio");
} else {
  open("local").catch(fail);
}

// --- Going back ---

// Added last: any section goes back to the first one, and from there the phone leaves the app.
onBack(() => {
  if ($("app").hidden || document.body.dataset.section === "notas") return false;
  go("notas");
  return true;
});

// --- Links from notices and widgets ---

let wanted: "gasto" | "ingreso" | "ver" | undefined;
/** Opens Dinero, or its form for a new movement, now or as soon as the account is open. */
function showMoney(kind: "gasto" | "ingreso" | "ver") {
  wanted = kind;
  if (!book || $("app").hidden) return;
  wanted = undefined;
  go("dinero");
  if (kind === "ver") return showWaiting();
  // One form is enough, however many times the widget is pressed.
  if (!document.querySelector("dialog[open]")) newMovement(kind).catch(fail);
}

let paid: { id: string; day: string } | undefined;
/** The same for "Ya lo pagué" in a notice. */
function pay(payment: { id: string; day: string }) {
  paid = payment;
  if (!book || $("app").hidden) return;
  paid = undefined;
  go("dinero");
  payFromNotice(payment.id, payment.day).catch(fail);
}

const follow = (urls: string[] | null) => {
  for (const url of urls ?? []) {
    const create = readTaskLink(url);
    if (create !== undefined) showTasks(create);
    const kind = readMoneyLink(url);
    if (kind) showMoney(kind);
    const payment = readPaymentLink(url);
    if (payment) pay(payment);
  }
};
void onOpenUrl(follow).catch(fail);
void getCurrent().then(follow, fail);

// --- Floating tasks window (desktop only) ---

if (!isAndroid) {
  $("show-widget").hidden = false;
  $("show-widget").addEventListener("click", () => void showTasksWindow().catch(fail));
  void listenToWidget({
    tick: () => void refreshAgenda().catch(fail),
    open: (what) => (what === "dinero" ? showMoney("gasto") : showTasks(what === "nueva")),
  }).catch(fail);
}
