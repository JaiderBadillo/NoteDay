import "./theme.ts";
import Database from "@tauri-apps/plugin-sql";
import { Window } from "@tauri-apps/api/window";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { Notebook, type Remote } from "./notebook.ts";
import { closeNotebook, fail, flush, isAndroid, onReplaced, openNotebook, refresh, status } from "./notes.ts";
import { isOldSchema, remoteFor, supabase } from "./remote.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const login = $<HTMLFormElement>("login");
const LAST_USER = "last-user";
const db = await Database.load("sqlite:noteday.db");

let book: Notebook | undefined;
let remote: Remote | undefined;
let channel: RealtimeChannel | undefined;

function accountStatus(text: string) {
  $("account-status").textContent = text;
}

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
  $("account").hidden = true;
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
  $("account").hidden = false;
}

const MESSAGES: Record<string, string> = {
  invalid_credentials: "Correo o contraseña incorrectos.",
  user_already_exists: "Ya existe una cuenta con ese correo.",
  email_exists: "Ya existe una cuenta con ese correo.",
  email_not_confirmed: "Confirma tu cuenta con el enlace que te enviamos por correo.",
  weak_password: "La contraseña es demasiado débil.",
  over_email_send_rate_limit: "Se enviaron demasiados correos. Espera un rato e inténtalo de nuevo.",
};

login.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!supabase) return;
  const fields = new FormData(login);
  const credentials = { email: String(fields.get("email")), password: String(fields.get("password")) };
  const signup = (event.submitter as HTMLButtonElement | null)?.value === "signup";
  accountStatus("Conectando…");
  const { data, error } = signup ? await supabase.auth.signUp(credentials) : await supabase.auth.signInWithPassword(credentials);
  if (error) accountStatus(MESSAGES[error.code ?? ""] ?? `No se pudo conectar: ${error.message}`);
  else if (!data.session) accountStatus("Te enviamos un correo. Abre el enlace para confirmar la cuenta y luego inicia sesión.");
  else {
    login.reset();
    accountStatus("");
  }
});

$("logout").addEventListener("click", async () => {
  await flush().catch(fail);
  const { error } = await supabase!.auth.signOut({ scope: "local" });
  if (error) fail(error);
});

if (supabase) {
  supabase.auth.onAuthStateChange((event, session) => {
    // Supabase calls made inside this callback would deadlock, so leave it first.
    setTimeout(() => {
      if (session) {
        localStorage.setItem(LAST_USER, session.user.id);
        open(session.user.id).catch(fail);
      } else if (event === "SIGNED_OUT") {
        localStorage.removeItem(LAST_USER);
        close().catch(fail);
      }
    });
  });
  // An expired session cannot be renewed offline; the notes must still open.
  const lastUser = localStorage.getItem(LAST_USER);
  if (lastUser) open(lastUser).catch(fail);
  else $("account").hidden = false;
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
