import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Notice, Snapshot } from "./agenda.ts";
import { isAndroid } from "./platform.ts";

/** A box ticked in a widget. `day` is set for a day of a routine. */
export interface Tick {
  id: string;
  day: string | null;
  done: boolean;
}

/** Agenda.kt. Ticks stay there until `save` hands them back, so closing the app halfway loses none. */
interface AndroidAgenda {
  save(snapshot: string, handled: string): void;
  ticks(): string;
  allowed(): boolean;
  allow(): void;
}
const android = (window as { AndroidAgenda?: AndroidAgenda }).AndroidAgenda;

let ticks: Tick[] = [];
let last: Snapshot | undefined;
let sent = "";
let allowed = true;

/** Ticks made in the widget since the last `publish`. */
export function pendingTicks(): Tick[] {
  if (android) ticks = JSON.parse(android.ticks());
  return [...ticks];
}

/** Gives the widget and the notices what they need while this window or the whole app is closed. */
export async function publish(snapshot: Snapshot, notices: Notice[], reminders: Omit<Notice, "at">[], handled: Tick[]): Promise<{ shown: string[] }> {
  ticks = ticks.filter((t) => !handled.includes(t));
  last = snapshot;
  const json = JSON.stringify([snapshot, notices, reminders]);
  if (json === sent && !handled.length) return { shown: [] };
  if (android) {
    android.save(JSON.stringify(snapshot), JSON.stringify(handled));
    sent = json;
    return { shown: [] };
  }
  await emitTo("widget", "agenda", snapshot);
  const answer = await invoke<{ allowed: boolean; shown: string[] }>("schedule_notices", { notices, reminders });
  sent = json;
  allowed = answer.allowed;
  return answer;
}

export const canNotify = () => (android ? android.allowed() : allowed);
/** Android only: asks for the permission, or opens the phone's settings if it can no longer ask. */
export const askToNotify = () => android?.allow();

export async function listenToWidget(on: { tick: () => void; create: () => void }) {
  if (isAndroid) return;
  await listen("widget-ready", () => last && void emitTo("widget", "agenda", last));
  await listen<Tick>("widget-tick", ({ payload }) => {
    ticks.push(payload);
    on.tick();
  });
  await listen("widget-create", async () => {
    const main = getCurrentWindow();
    await main.unminimize();
    await main.setFocus();
    on.create();
  });
}
