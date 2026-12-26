import { defineConfig } from "vite";
// @ts-expect-error type error without @types/node package
import process from "node:process";
import { readFileSync } from "node:fs";
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
// The visible name and the link that opens the app live only in tauri.conf.json.
const { productName, plugins } = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
process.env.VITE_APP_NAME = productName;
process.env.VITE_AUTH_REDIRECT = `${plugins["deep-link"].desktop.schemes[0]}://auth`;

export default defineConfig(() => ({

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  build: { rolldownOptions: { input: ["index.html", "widget.html"] } },
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
