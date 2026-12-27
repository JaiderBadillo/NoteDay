import "@fontsource-variable/schibsted-grotesk/index.css";

type Theme = "noche" | "dia";
const SUN = "M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6L19 19M19 5l-1.4 1.4M6.4 17.6L5 19";
const MOON = "M20 14A8.5 8.5 0 0 1 10 4a8.5 8.5 0 1 0 10 10z";

export function paintTheme() {
  const theme: Theme = localStorage.getItem("theme") === "dia" ? "dia" : "noche";
  document.documentElement.dataset.theme = theme;
  // Android draws its own status bar icons; MainActivity.kt sets their color.
  (window as { AndroidTheme?: { setDark(dark: boolean): void } }).AndroidTheme?.setDark(theme === "noche");
  for (const button of document.querySelectorAll<HTMLButtonElement>("button.theme")) {
    const name = theme === "noche" ? "Modo día" : "Modo noche";
    button.setAttribute("aria-label", name);
    button.querySelector("path")!.setAttribute("d", theme === "noche" ? SUN : MOON);
    const text = button.querySelector("span");
    if (text) text.textContent = name;
  }
  document.dispatchEvent(new Event("theme"));
}

document.addEventListener("click", (event) => {
  if (!(event.target as Element).closest("button.theme")) return;
  localStorage.setItem("theme", document.documentElement.dataset.theme === "noche" ? "dia" : "noche");
  paintTheme();
});
// The tasks window follows the main one.
window.addEventListener("storage", paintTheme);
paintTheme();
