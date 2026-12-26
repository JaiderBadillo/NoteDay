// Start and account screens. Everything about them is in this file and start.css.
import "./start.css";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import type { AuthError, SupabaseClient } from "@supabase/supabase-js";
import { readAuthLink } from "./links.ts";
import { paintTheme } from "./theme.ts";

export type Step = "inicio" | "crear" | "entrar" | "olvido" | "correo" | "nueva" | "listo";

const EMAIL = `<label>Correo<input name="email" type="email" autocomplete="email" placeholder="tu@correo.com" aria-describedby="email-error" /></label><p class="error" id="email-error" role="alert"></p>`;
const password = (label: string, autocomplete: string) =>
  `<div class="field"><label>${label}<input name="password" type="password" autocomplete="${autocomplete}" aria-describedby="password-error" /></label><p class="error" id="password-error" role="alert"></p><button type="button" class="link" data-do="reveal">Ver contraseña</button></div>`;
const submit = (text: string) => `<p class="error" id="form-error" role="alert"></p><button class="big">${text}</button>`;
const link = (step: Step, text: string) => `<button type="button" class="link" data-go="${step}">${text}</button>`;

const STEPS: Record<Step, string> = {
  inicio: `<h1>Pon tu día en orden</h1>
    <p class="soft">Tus notas, tareas, agenda y dinero en un solo lugar, en el computador y en el celular.</p>
    <div class="buttons"><button type="button" class="big" data-go="crear">Crear cuenta</button><button type="button" class="big second" data-go="entrar">Ya tengo cuenta</button></div>`,
  crear: `<h1>Crea tu cuenta</h1><div class="field">${EMAIL}</div>${password("Contraseña, mínimo 8 caracteres", "new-password")}${submit("Crear cuenta")}${link("entrar", "Ya tengo cuenta")}`,
  entrar: `<h1>Qué bueno verte</h1><div class="field">${EMAIL}</div>${password("Contraseña", "current-password")}${submit("Entrar")}
    <div class="links">${link("olvido", "Olvidé mi contraseña")}${link("crear", "Crear cuenta")}</div>`,
  olvido: `<h1>Recupera tu cuenta</h1><p class="soft">Escribe tu correo y te enviamos un enlace para poner una contraseña nueva.</p>
    <div class="field">${EMAIL}</div>${submit("Enviar enlace")}${link("entrar", "Volver a entrar")}`,
  correo: `<h1>Revisa tu correo</h1><p class="soft"><span id="notice"></span> <b id="sent-to"></b>. Si no lo ves, mira en la carpeta de spam.</p>
    ${submit("Ya abrí el enlace")}<div class="links"><button type="button" class="link" data-do="resend">Enviar otra vez</button><button type="button" class="link" data-do="change">Cambiar correo</button></div>`,
  nueva: `<h1>Pon una contraseña nueva</h1>${password("Contraseña nueva, mínimo 8 caracteres", "new-password")}${submit("Guardar contraseña")}`,
  listo: `<h1>Todo en su lugar</h1><p class="soft">Tu cuenta está lista. Empieza por tus notas.</p>${submit("Abrir mis notas")}`,
};

const MOSAIC = `
  <button type="button" class="piece date" data-do="shuffle"><span id="weekday"></span><b id="day"></b></button>
  <div class="piece reading"><span class="when"><i>6:00 a 6:30 am</i> <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3" /></svg></span><b>Lectura</b></div>
  <div class="piece money"><span class="on-wide">En Nequi deberías tener</span><span class="on-phone">Tienes en Nequi</span><span class="on-strip">Nequi</span><b>$30.000</b></div>
  <div class="piece plan"><b>Renovar el escritorio</b><svg role="img" aria-label="Plano de un cuarto con la mesa junto a la ventana" viewBox="0 0 420 170"><path d="M10 14H410V160H10z" stroke-width="6" /><path d="M120 14H300" stroke="#C3D2FF" stroke-width="12" /><g stroke="none"><rect x="125" y="30" width="170" height="50" rx="6" fill="#FFDC94" /><rect x="188" y="92" width="46" height="40" rx="15" fill="#F8C8DC" /><rect x="350" y="38" width="42" height="100" rx="6" fill="#B9E3D2" /><circle cx="50" cy="50" r="19" fill="#B9E3D2" /></g></svg></div>
  <div class="piece tasks"><label><input type="checkbox" checked /><span>Pagar internet</span></label><label><input type="checkbox" /><span>Correr 5 km</span></label><label class="on-wide"><input type="checkbox" /><span>Mover la mesa</span></label></div>
  <div class="piece spend"><span>Gastos</span><div aria-hidden="true"><i></i><i></i><i></i><i></i></div></div>`;

const BRAND = `<div class="brand"><svg viewBox="0 0 34 34" aria-hidden="true"><rect x="1" y="1" width="15" height="15" rx="4" fill="#FFDC94" /><rect x="1" y="18" width="15" height="15" rx="4" fill="#B9E3D2" /><rect x="18" y="18" width="15" height="15" rx="4" fill="#C3D2FF" /><rect x="18.5" y="1" width="14" height="14" rx="4" transform="rotate(16 25.5 8)" fill="#F8C8DC" /></svg><span>${import.meta.env.VITE_APP_NAME}</span></div>`;

const MESSAGES: Record<string, string> = {
  user_already_exists: "Ese correo ya tiene una cuenta. Entra o recupera tu contraseña.",
  email_exists: "Ese correo ya tiene una cuenta. Entra o recupera tu contraseña.",
  email_address_invalid: "Ese correo no es válido.",
  invalid_credentials: "El correo o la contraseña no coinciden.",
  weak_password: "Esa contraseña es muy fácil de adivinar. Prueba con otra.",
  same_password: "Usa una contraseña distinta a la anterior.",
  over_email_send_rate_limit: "Ya enviamos varios correos. Espera un rato y prueba otra vez.",
  over_request_rate_limit: "Hubo muchos intentos. Espera un rato y prueba otra vez.",
  otp_expired: "Ese enlace ya se usó o venció. Pide uno nuevo.",
  pkce_code_verifier_not_found: "Ese enlace se pidió desde otro dispositivo. Si era para confirmar tu cuenta, ya puedes entrar.",
};
const explain = (error: AuthError) =>
  MESSAGES[error.code ?? ""] ?? (error.name === "AuthRetryableFetchError" ? "No hay conexión. Revisa tu internet y prueba otra vez." : `No se pudo: ${error.message}`);

export function createStart(root: HTMLElement, client: SupabaseClient, onOpen: () => void) {
  const { auth } = client;
  const redirectTo = import.meta.env.VITE_AUTH_REDIRECT;
  const phone = matchMedia("(max-width: 900px)");
  let step: Step = "inicio";
  let email = "";
  // Kept only until the account is confirmed, to check it by signing in.
  let secret = "";
  let from: "crear" | "olvido" = "crear";
  let busy = false;

  root.innerHTML = `<div class="mosaic">${MOSAIC}</div><main><header>${BRAND}<button type="button" class="theme"><svg viewBox="0 0 24 24" aria-hidden="true"><path /></svg></button></header><form novalidate></form></main>`;
  const $ = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector);
  const form = $<HTMLFormElement>("form")!;
  paintTheme();

  function shuffle() {
    const now = new Date();
    const weekday = now.toLocaleDateString("es", { weekday: "long" });
    $("#weekday")!.textContent = weekday[0].toUpperCase() + weekday.slice(1);
    $("#day")!.textContent = String(now.getDate());
    $(".date")!.setAttribute("aria-label", `${$("#weekday")!.textContent} ${now.getDate()}. Tócalo para volver a ordenar las piezas`);
    const mosaic = $(".mosaic")!;
    mosaic.classList.remove("fall");
    void mosaic.offsetWidth; // Restarts the animation.
    mosaic.classList.add("fall");
  }

  function show(next: Step) {
    const wasHidden = root.hidden;
    const crossed = (step === "inicio") !== (next === "inicio");
    // The phone's back gesture returns to the first screen instead of closing the app.
    if (step === "inicio" && next !== "inicio" && !wasHidden) history.pushState("start", "");
    step = next;
    root.hidden = false;
    root.dataset.step = next;
    form.innerHTML = STEPS[next];
    const input = $<HTMLInputElement>("[name=email]");
    if (input) input.value = email;
    if (next === "correo") {
      $("#notice")!.textContent =
        from === "olvido" ? "Abre en este dispositivo el enlace para cambiar tu contraseña. Lo enviamos a" : "Abre el enlace para confirmar tu cuenta. Lo enviamos a";
      $("#sent-to")!.textContent = email;
    }
    if (wasHidden || next === "listo" || (phone.matches && crossed)) shuffle();
    // On a phone, focusing a field would open the keyboard over the screen.
    if (!wasHidden && !phone.matches) form.querySelector<HTMLElement>("input, .big")?.focus();
  }

  function fail(text: string, field = "form") {
    const error = $(`#${field}-error`)!;
    error.textContent = text;
    const input = $<HTMLInputElement>(`[name=${field}]`);
    input?.setAttribute("aria-invalid", "true");
    input?.focus();
  }

  const signUp = () => auth.signUp({ email, password: secret, options: { emailRedirectTo: redirectTo } });
  const sendReset = () => auth.resetPasswordForEmail(email, { redirectTo });

  async function next() {
    for (const error of form.querySelectorAll(".error")) error.textContent = "";
    for (const input of form.querySelectorAll("[aria-invalid]")) input.removeAttribute("aria-invalid");
    if (step === "listo") return onOpen();
    const emailInput = $<HTMLInputElement>("[name=email]");
    const typed = $<HTMLInputElement>("[name=password]")?.value;
    if (emailInput) email = emailInput.value.trim();
    const badEmail = emailInput && !/^\S+@\S+\.\S+$/.test(email);
    const badPassword = typed !== undefined && (step === "entrar" ? !typed : typed.length < 8);
    // The first wrong field is marked last, so it ends up with the focus.
    if (badPassword) fail(step === "entrar" ? "Escribe tu contraseña." : "Usa al menos 8 caracteres.", "password");
    if (badEmail) fail("Escribe un correo completo, como tu@correo.com.", "email");
    if (badEmail || badPassword) return;
    if (typed !== undefined) secret = typed;

    const at = step;
    // A successful sign-in, sign-up or link arrives through `signedIn`.
    if (at === "crear") {
      const { data, error } = await signUp();
      if (error) return fail(explain(error));
      // Supabase answers this way, without an error, when the account already exists.
      if (data.user?.identities?.length === 0) return fail(MESSAGES.user_already_exists, "email");
      from = "crear";
      if (!data.session) show("correo");
    } else if (at === "entrar") {
      const { error } = await auth.signInWithPassword({ email, password: secret });
      if (error?.code === "email_not_confirmed") {
        from = "crear";
        show("correo");
      } else if (error) fail(explain(error), error.code === "invalid_credentials" ? "password" : "form");
    } else if (at === "olvido") {
      const { error } = await sendReset();
      if (error) return fail(explain(error));
      from = "olvido";
      show("correo");
    } else if (at === "correo") {
      if (from === "olvido") return fail("El enlace aún no ha abierto la app. Ábrelo en este dispositivo y seguimos aquí.");
      const { error } = await auth.signInWithPassword({ email, password: secret });
      if (error) fail(error.code === "email_not_confirmed" ? "Tu correo todavía no está confirmado. Abre el enlace que te enviamos." : explain(error));
    } else if (at === "nueva") {
      const { error } = await auth.updateUser({ password: secret });
      if (error) return fail(explain(error), error.code === "same_password" || error.code === "weak_password" ? "password" : "form");
      secret = "";
      show("listo");
    }
  }

  async function resend(button: HTMLElement) {
    $("#form-error")!.textContent = "";
    const { error } = from === "olvido" ? await sendReset() : await auth.resend({ type: "signup", email, options: { emailRedirectTo: redirectTo } });
    if (error) fail(explain(error));
    else button.textContent = "Enviado otra vez";
  }

  /** One request at a time, so a double tap does not send two emails. */
  async function run(work: () => unknown) {
    if (busy) return;
    busy = true;
    form.setAttribute("aria-busy", "true");
    try {
      await work();
    } catch (error) {
      console.error(error);
      if ($("#form-error")) fail(`No se pudo: ${error instanceof Error ? error.message : error}`);
    } finally {
      busy = false;
      form.removeAttribute("aria-busy");
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void run(next);
  });
  root.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-go], [data-do]");
    if (!button || busy) return;
    const typed = $<HTMLInputElement>("[name=email]")?.value.trim();
    if (typed !== undefined) email = typed;
    if (button.dataset.go) show(button.dataset.go as Step);
    else if (button.dataset.do === "shuffle") shuffle();
    else if (button.dataset.do === "change") show(from);
    else if (button.dataset.do === "resend") void run(() => resend(button));
    else {
      const input = $<HTMLInputElement>("[name=password]")!;
      const visible = input.type === "text";
      input.type = visible ? "password" : "text";
      button.textContent = visible ? "Ver contraseña" : "Ocultar contraseña";
    }
  });
  window.addEventListener("popstate", () => {
    if (!root.hidden && step !== "nueva" && step !== "listo") show("inicio");
  });

  // --- Links from the emails ---

  async function follow(urls: string[] | null) {
    for (const url of urls ?? []) {
      const found = readAuthLink(url);
      // Android delivers the same link again when it reopens the app.
      if (!found || localStorage.getItem("last-link") === url) continue;
      localStorage.setItem("last-link", url);
      const error = "code" in found ? (await auth.exchangeCodeForSession(found.code)).error : ({ code: found.error, message: found.error } as AuthError);
      if (error && !root.hidden) {
        show("entrar");
        fail(explain(error));
      }
    }
  }

  return {
    show,
    get visible() {
      return !root.hidden;
    },
    hide() {
      root.hidden = true;
      secret = "";
      form.replaceChildren();
      if (history.state === "start") history.back();
    },
    /** Supabase opened a session while these screens are showing. */
    signedIn() {
      if (step === "nueva" || step === "listo") return;
      secret = "";
      show("listo");
    },
    async listen() {
      await onOpenUrl((urls) => void follow(urls));
      await follow(await getCurrent());
    },
  };
}
