import "./theme.ts";
import Database from "@tauri-apps/plugin-sql";
import { Window } from "@tauri-apps/api/window";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { Notebook, type Remote } from "./notebook.ts";
import { closeNotebook, fail, flush, isAndroid, onReplaced, openNotebook, refresh, status } from "./notes.ts";
import { isOldSchema, remoteFor, supabase } from "./remote.ts";
import { createStart } from "./start.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const LAST_USER = "last-user";
const db = await Database.load("sqlite:noteday.db");

let book: Notebook | undefined;
let remote: Remote | undefined;
let channel: RealtimeChannel | undefined;

// --- Sync ---

let timer: number | undefined;
let syncing = false;
let again = false;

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
    if (current === book) status("Sincronizado");
  } catch (error) {
    console.warn(error);
    if (current === book)
      status(isOldSchema(error) ? "Guardado en este dispositivo. Falta actualizar la base de datos en Supabase." : "Guardado en este dispositivo. Se sincronizará cuando haya conexión.");
  } finally {
    syncing = false;
  }
  if (current === book) await refresh().catch(fail);
  if (again) {
    again = false;
    scheduleSync();
  }
}

window.addEventListener("online", sync);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void sync();
});
// Realtime is the fast path; this covers a dropped channel and failed uploads.
setInterval(sync, 30_000);

// --- Account ---

async function open(uid: string) {
  if (book?.uid === uid) return;
  await close();
  book = new Notebook(db as never, uid, onReplaced);
  remote = supabase && remoteFor(supabase, uid);
  await openNotebook(book, remote, scheduleSync);
  start?.hide();
  $("app").hidden = false;
  if (!supabase) return status("Supabase sin configurar: las notas solo se guardan en este dispositivo.");
  $("logout").hidden = false;
  channel = supabase.channel("notes");
  for (const table of ["folders", "notes"])
    channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `user_id=eq.${uid}` }, scheduleSync);
  channel.subscribe((state) => {
    if (state === "SUBSCRIBED") void sync();
  });
  await sync();
}

async function close() {
  if (channel) void supabase?.removeChannel(channel);
  await closeNotebook();
  book = remote = channel = undefined;
  $("app").hidden = true;
}

$("logout").addEventListener("click", async () => {
  await flush().catch(fail);
  const { error } = await supabase!.auth.signOut({ scope: "local" });
  if (error) fail(error);
});

let uid: string | undefined;
const start = supabase && createStart($("start"), supabase, () => uid && open(uid).catch(fail));

if (supabase && start) {
  supabase.auth.onAuthStateChange((event, session) => {
    // Supabase calls made inside this callback would deadlock, so leave it first.
    setTimeout(async () => {
      uid = session?.user.id;
      if (uid) localStorage.setItem(LAST_USER, uid);
      if (event === "PASSWORD_RECOVERY") {
        await close().catch(fail);
        start.show("nueva");
      } else if (event === "SIGNED_OUT") {
        localStorage.removeItem(LAST_USER);
        await close().catch(fail);
        start.show("inicio");
      } else if (uid && start.visible && event !== "INITIAL_SESSION") {
        if (event === "SIGNED_IN") start.signedIn();
      } else if (uid) open(uid).catch(fail);
    });
  });
  // An expired session cannot be renewed offline; the notes must still open.
  const lastUser = localStorage.getItem(LAST_USER);
  if (lastUser) open(lastUser).catch(fail);
  else start.show("inicio");
  start.listen().catch(fail);
} else {
  open("local").catch(fail);
}

// --- Floating tasks window (desktop only) ---

if (!isAndroid) {
  $("show-widget").hidden = false;
  // Looked up on click: that window may not exist yet when this page loads.
  $("show-widget").addEventListener("click", async () => {
    const widget = await Window.getByLabel("widget");
    await widget?.show().catch(fail);
  });
}
