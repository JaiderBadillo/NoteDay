// Start and account screens. Everything about them is in this file and start.css.
import "./start.css";
import type { AuthError, SupabaseClient } from "@supabase/supabase-js";
import { asksToConfirm } from "./remote.ts";
import { paintTheme } from "./theme.ts";
import { addressOf } from "./username.ts";

export type Step = "inicio" | "crear" | "entrar" | "clave" | "cambiada";

const USERNAME = `<div class="field"><label>Usuario<input name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" aria-describedby="username-error" /></label><p class="error" id="username-error" role="alert"></p></div>`;
const password = (label: string, autocomplete: string, name = "password") =>
  `<div class="field"><label>${label}<input name="${name}" type="password" autocomplete="${autocomplete}" aria-describedby="${name}-error" /></label><p class="error" id="${name}-error" role="alert"></p><button type="button" class="link" data-do="reveal">Ver contraseña</button></div>`;
const submit = (text: string) => `<p class="error" id="form-error" role="alert"></p><button class="big">${text}</button>`;
const link = (step: Step, text: string) => `<button type="button" class="link" data-go="${step}">${text}</button>`;

const STEPS: Record<Step, string> = {
  inicio: `<h1>Pon tu día en orden</h1>
    <p class="soft">Tus notas, tareas, agenda y dinero en un solo lugar, en el computador y en el celular.</p>
    <div class="buttons"><button type="button" class="big" data-go="crear">Crear cuenta</button><button type="button" class="big second" data-go="entrar">Ya tengo cuenta</button></div>`,
  crear: `<h1>Crea tu cuenta</h1>${USERNAME}${password("Contraseña, mínimo 8 caracteres", "new-password")}
    <p class="soft">Guarda bien tu contraseña. No pedimos correo, así que no podrás recuperarla si la olvidas.</p>${submit("Crear cuenta")}${link("entrar", "Ya tengo cuenta")}`,
  entrar: `<h1>Qué bueno verte</h1>${USERNAME}${password("Contraseña", "current-password")}${submit("Entrar")}${link("crear", "Crear cuenta")}`,
  clave: `<h1>Cambia tu contraseña</h1>${password("Contraseña actual", "current-password", "current")}${password("Contraseña nueva, mínimo 8 caracteres", "new-password")}
    <p class="soft">Guárdala bien: no podrás recuperarla por correo. Tus otros dispositivos tendrán que entrar otra vez.</p>${submit("Cambiar contraseña")}<button type="button" class="link" data-do="back">Volver sin cambiarla</button>`,
  cambiada: `<h1>Contraseña cambiada</h1><p class="soft">Úsala la próxima vez que entres.</p>${submit("Volver a la app")}`,
};

const MOSAIC = `
  <button type="button" class="piece date" data-do="shuffle"><span id="weekday"></span><b id="day"></b></button>
  <div class="piece reading"><span class="when"><i>6:00 a 6:30 am</i> <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3" /></svg></span><b>Lectura</b></div>
  <div class="piece money"><span class="on-wide">En Nequi deberías tener</span><span class="on-phone">Tienes en Nequi</span><span class="on-strip">Nequi</span><b>$30.000</b></div>
  <div class="piece plan"><b>Renovar el escritorio</b><svg role="img" aria-label="Plano de un cuarto con la mesa junto a la ventana" viewBox="0 0 420 170"><path d="M10 14H410V160H10z" stroke-width="6" /><path d="M120 14H300" stroke="#C3D2FF" stroke-width="12" /><g stroke="none"><rect x="125" y="30" width="170" height="50" rx="6" fill="#FFDC94" /><rect x="188" y="92" width="46" height="40" rx="15" fill="#F8C8DC" /><rect x="350" y="38" width="42" height="100" rx="6" fill="#B9E3D2" /><circle cx="50" cy="50" r="19" fill="#B9E3D2" /></g></svg></div>
  <div class="piece tasks"><label><input type="checkbox" checked /><span>Pagar internet</span></label><label><input type="checkbox" /><span>Correr 5 km</span></label><label class="on-wide"><input type="checkbox" /><span>Mover la mesa</span></label></div>
  <div class="piece spend"><span>Gastos</span><div aria-hidden="true"><i></i><i></i><i></i><i></i></div></div>`;

const BRAND = `<div class="brand"><svg viewBox="0 0 34 34" aria-hidden="true"><rect x="1" y="1" width="15" height="15" rx="4" fill="#FFDC94" /><rect x="1" y="18" width="15" height="15" rx="4" fill="#B9E3D2" /><rect x="18" y="18" width="15" height="15" rx="4" fill="#C3D2FF" /><rect x="18.5" y="1" width="14" height="14" rx="4" transform="rotate(16 25.5 8)" fill="#F8C8DC" /></svg><span>${import.meta.env.VITE_APP_NAME}</span></div>`;

const CONFIRM_IS_ON = "Aún no se pueden crear cuentas ni entrar: Supabase sigue pidiendo confirmar un correo. Hay que apagar Confirm email en Authentication > Sign In / Providers > Email.";
const MESSAGES: Record<string, string> = {
  user_already_exists: "Ese usuario ya existe. Elige otro, o entra si es tuyo.",
  email_exists: "Ese usuario ya existe. Elige otro, o entra si es tuyo.",
  invalid_credentials: "El usuario o la contraseña no coinciden.",
  weak_password: "Esa contraseña es muy fácil de adivinar. Prueba con otra.",
  same_password: "Usa una contraseña distinta a la anterior.",
  signup_disabled: "Por ahora no se pueden crear cuentas nuevas.",
  over_request_rate_limit: "Hubo muchos intentos. Espera un rato y prueba otra vez.",
  email_not_confirmed: CONFIRM_IS_ON,
  email_address_invalid: CONFIRM_IS_ON,
  email_address_not_authorized: CONFIRM_IS_ON,
  over_email_send_rate_limit: CONFIRM_IS_ON,
};
const explain = (error: AuthError) =>
  MESSAGES[error.code ?? ""] ?? (error.name === "AuthRetryableFetchError" ? "No hay conexión. Revisa tu internet y prueba otra vez." : `No se pudo: ${error.message}`);

export function createStart(root: HTMLElement, client: SupabaseClient, onBack: () => void) {
  const { auth } = client;
  const phone = matchMedia("(max-width: 900px)");
  let step: Step = "inicio";
  let username = "";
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
    // The phone's back gesture returns to the screen before instead of closing the app.
    if (next === "clave" || (step === "inicio" && next !== "inicio" && !wasHidden)) history.pushState("start", "");
    step = next;
    root.hidden = false;
    root.dataset.step = next;
    form.innerHTML = STEPS[next];
    const input = $<HTMLInputElement>("[name=username]");
    if (input) input.value = username;
    if (wasHidden || (phone.matches && crossed)) shuffle();
    // On a phone, focusing a field would open the keyboard over the screen.
    if ((!wasHidden || next === "clave") && !phone.matches) form.querySelector<HTMLElement>("input, .big")?.focus();
  }

  function fail(text: string, field = "form") {
    const error = $(`#${field}-error`)!;
    error.textContent = text;
    const input = $<HTMLInputElement>(`[name=${field}]`);
    input?.setAttribute("aria-invalid", "true");
    input?.focus();
  }

  async function next() {
    for (const error of form.querySelectorAll(".error")) error.textContent = "";
    for (const input of form.querySelectorAll("[aria-invalid]")) input.removeAttribute("aria-invalid");
    if (step === "cambiada") return onBack();
    const typed = $<HTMLInputElement>("[name=username]");
    if (typed) username = typed.value;
    const email = typed ? addressOf(username) : (await auth.getSession()).data.session?.user.email;
    const password = $<HTMLInputElement>("[name=password]")!.value;
    const current = $<HTMLInputElement>("[name=current]")?.value;
    const badPassword = step === "entrar" ? !password : password.length < 8;
    // The first wrong field is marked last, so it ends up with the focus.
    if (badPassword) fail(step === "entrar" ? "Escribe tu contraseña." : "Usa al menos 8 caracteres.", "password");
    if (current === "") fail("Escribe tu contraseña actual.", "current");
    if (typed && !email) fail("Usa de 3 a 20 caracteres: letras sin tilde, números, punto, guion o guion bajo. El punto no puede ir al principio, al final ni repetido.", "username");
    if (badPassword || current === "" || (typed && !email)) return;
    if (!email) return fail("No hay conexión. Revisa tu internet y prueba otra vez.");

    // A successful sign-in or sign-up opens the app through onAuthStateChange.
    if (step === "crear") {
      // Asked first: trying to sign up would leave the username taken by an account nobody can use.
      if (await asksToConfirm()) return fail(CONFIRM_IS_ON);
      const { data, error } = await auth.signUp({ email, password });
      if (error) return fail(explain(error), /exists/.test(error.code ?? "") ? "username" : error.code === "weak_password" ? "password" : "form");
      if (!data.session) fail(CONFIRM_IS_ON);
    } else if (step === "entrar") {
      const { error } = await auth.signInWithPassword({ email, password });
      if (error) fail(explain(error));
    } else {
      // The server only checks the current password by itself if a project setting asks it to.
      const { error: wrong } = await auth.signInWithPassword({ email, password: current! });
      if (wrong) return fail(wrong.code === "invalid_credentials" ? "Esa no es tu contraseña actual." : explain(wrong), wrong.code === "invalid_credentials" ? "current" : "form");
      const { error } = await auth.updateUser({ password, current_password: current });
      if (error) return fail(explain(error), error.code === "same_password" || error.code === "weak_password" ? "password" : "form");
      if (!root.hidden) show("cambiada"); // The back gesture may have closed this meanwhile.
    }
  }

  /** One request at a time, so a double tap does not create two accounts. */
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
    const typed = $<HTMLInputElement>("[name=username]")?.value;
    if (typed !== undefined) username = typed;
    if (button.dataset.go) show(button.dataset.go as Step);
    else if (button.dataset.do === "shuffle") shuffle();
    else if (button.dataset.do === "back") onBack();
    else {
      const input = button.closest(".field")!.querySelector("input")!;
      const visible = input.type === "text";
      input.type = visible ? "password" : "text";
      button.textContent = visible ? "Ver contraseña" : "Ocultar contraseña";
    }
  });
  window.addEventListener("popstate", () => {
    if (root.hidden) return;
    if (step === "clave" || step === "cambiada") onBack();
    else show("inicio");
  });

  return {
    show,
    hide() {
      root.hidden = true;
      form.replaceChildren();
      if (history.state === "start") history.back();
    },
  };
}
