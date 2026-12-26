import Database from "@tauri-apps/plugin-sql";
import { Window } from "@tauri-apps/api/window";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { Notebook, type Note, type Remote } from "./notebook";
import { remoteFor, supabase } from "./remote";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const login = $<HTMLFormElement>("login");
const body = $<HTMLTextAreaElement>("body");
const image = $<HTMLImageElement>("image");
const file = $<HTMLInputElement>("file");

const LAST_USER = "last-user";
const db = await Database.load("sqlite:noteday.db");

let book: Notebook | undefined;
let remote: Remote | undefined;
let channel: RealtimeChannel | undefined;
let imagePath: string | null = null;

function status(text: string) {
  $("status").textContent = text;
}

function fail(error: unknown) {
  console.error(error);
  status(`Error: ${error instanceof Error ? error.message : String(error)}`);
}

// --- Note ---

function show(note: Note | undefined) {
  body.value = note?.body ?? "";
  imagePath = note?.image_path ?? null;
  void showImage();
}

async function showImage() {
  const path = imagePath;
  image.hidden = true;
  if (!path) return;
  try {
    const dataUrl = await book?.image(path, remote);
    if (!dataUrl || path !== imagePath) return;
    image.src = dataUrl;
    image.hidden = false;
  } catch (error) {
    // Offline before the first download: the next sync tries again.
    console.warn(error);
  }
}

async function showCopies(current: Notebook) {
  const copies = await current.copies();
  if (current !== book) return;
  const title = document.createElement("h2");
  title.textContent = "Otras versiones guardadas";
  $("copies").replaceChildren(
    ...(copies.length ? [title] : []),
    ...copies.map((note) => {
      const article = document.createElement("article");
      const image = note.image_path ? "\n(con imagen)" : "";
      article.textContent = `${new Date(note.created_at).toLocaleString("es")}\n${note.body}${image}`;
      return article;
    }),
  );
}

async function save() {
  const current = book;
  if (!current) return;
  try {
    await current.save(body.value, imagePath, current.generation);
    status("Guardado en este dispositivo");
    scheduleSync();
  } catch (error) {
    fail(error);
  }
}

body.addEventListener("input", save);

file.addEventListener("change", async () => {
  const picked = file.files?.[0];
  file.value = "";
  const current = book;
  if (!picked || !current) return;
  try {
    const path = await current.addImage(await compress(picked));
    if (current !== book) return;
    imagePath = path;
    await Promise.all([showImage(), save()]);
  } catch (error) {
    fail(error);
  }
});

async function compress(picked: File): Promise<string> {
  const bitmap = await createImageBitmap(picked).catch(() => {
    throw new Error("No se pudo leer esa imagen");
  });
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff"; // JPEG has no transparency.
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.8);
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
    if (current === book) {
      status("Sincronizado");
      if (imagePath && image.hidden) void showImage();
    }
  } catch (error) {
    console.warn(error);
    if (current === book) status("Guardado en este dispositivo. Se sincronizará cuando haya conexión.");
  } finally {
    syncing = false;
  }
  await showCopies(current).catch(fail);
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
  close();
  const current = new Notebook(db as never, uid, show);
  const note = await current.main();
  book = current;
  show(note);
  login.hidden = true;
  $("notebook").hidden = false;
  if (!supabase) {
    status("Supabase sin configurar: la nota solo se guarda en este dispositivo.");
    return;
  }
  $("logout").hidden = false;
  remote = remoteFor(supabase, uid);
  channel = supabase
    .channel("notes")
    .on("postgres_changes", { event: "*", schema: "public", table: "notes", filter: `user_id=eq.${uid}` }, sync)
    .subscribe((state) => {
      if (state === "SUBSCRIBED") void sync();
    });
  await sync();
}

function close() {
  if (channel) void supabase?.removeChannel(channel);
  book = remote = channel = undefined;
  show(undefined);
  $("copies").replaceChildren();
  $("notebook").hidden = true;
  login.hidden = false;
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
  status("Conectando…");
  const { data, error } = signup
    ? await supabase.auth.signUp(credentials)
    : await supabase.auth.signInWithPassword(credentials);
  if (error) status(MESSAGES[error.code ?? ""] ?? `No se pudo conectar: ${error.message}`);
  else if (!data.session) status("Te enviamos un correo. Abre el enlace para confirmar la cuenta y luego inicia sesión.");
  else login.reset();
});

$("logout").addEventListener("click", async () => {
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
        close();
        status("");
      }
    });
  });
  // An expired session cannot be renewed offline; the note must still open.
  const lastUser = localStorage.getItem(LAST_USER);
  if (lastUser) open(lastUser).catch(fail);
  else login.hidden = false;
} else {
  open("local").catch(fail);
}

// --- Floating tasks window (desktop only) ---

if (!/Android/.test(navigator.userAgent)) {
  $("show-widget").hidden = false;
  // Looked up on click: that window may not exist yet when this page loads.
  $("show-widget").addEventListener("click", async () => {
    const widget = await Window.getByLabel("widget");
    await widget?.show().catch(fail);
  });
}
