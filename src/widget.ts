import "./theme.ts";
import { getCurrentWindow } from "@tauri-apps/api/window";

// Sample tasks for the technical test; the Android widget has the same ones in TaskWidget.kt.
const TASKS = ["Revisar mis notas", "Comprar café", "Llamar a mamá"];

const done = new Set<string>(JSON.parse(localStorage.getItem("tasks-done") ?? "[]"));

document.querySelector("#tasks")!.append(
  ...TASKS.map((task) => {
    const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: done.has(task) });
    box.addEventListener("change", () => {
      if (box.checked) done.add(task);
      else done.delete(task);
      localStorage.setItem("tasks-done", JSON.stringify([...done]));
    });
    const label = document.createElement("label");
    label.append(box, task);
    const item = document.createElement("li");
    item.append(label);
    return item;
  }),
);

document.querySelector("#hide")!.addEventListener("click", () => getCurrentWindow().hide());
