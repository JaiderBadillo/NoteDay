import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow, Window } from "@tauri-apps/api/window";
import type { Notice, Snapshot } from "./agenda.ts";
import type { Movement } from "./notebook.ts";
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

/** What the phone's quick form for expenses and income needs while the app is closed. */
export interface QuickMoney {
  user: string;
  accounts: { id: string; name: string }[];
  /** The account of the last movement. */
  last: string;
  categories: { id: string; name: string; kind: string; color: number; limit: number | null }[];
  month: string;
  /** Spent this month in each category with a limit. */
  spent: Record<string, number>;
}
type Quick = Partial<Movement> & { id: string; created_at: string };
/** Money.kt. As with ticks, each movement stays there until `save` says it is in the database. */
interface AndroidMoney {
  save(snapshot: string, handled: string): void;
  queue(user: string): string;
}
const androidMoney = (window as { AndroidMoney?: AndroidMoney }).AndroidMoney;
export const quickMovements = (user: string): Quick[] => (androidMoney ? JSON.parse(androidMoney.queue(user)) : []);

let moneySent = "";
export function publishMoney(money: QuickMoney | null, handled: Quick[] = []) {
  const json = JSON.stringify(money);
  if (!androidMoney || (json === moneySent && !handled.length)) return;
  androidMoney.save(json, JSON.stringify(handled.map((m) => m.id)));
  moneySent = json;
}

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

/** startup.rs */
export const startsWithWindows = () => invoke<boolean>("starts_with_windows");
export const setStartup = (on: boolean) => invoke("set_startup", { on });

/** Looked up on click: that window may not exist yet when this page loads. */
export const showTasksWindow = async () => (await Window.getByLabel("widget"))?.show();

export async function listenToWidget(on: { tick: () => void; open: (what: "tareas" | "nueva" | "dinero") => void }) {
  if (isAndroid) return;
  await listen("widget-ready", () => last && void emitTo("widget", "agenda", last));
  await listen<Tick>("widget-tick", ({ payload }) => {
    ticks.push(payload);
    on.tick();
  });
  await listen<"tareas" | "nueva" | "dinero">("widget-open", async ({ payload }) => {
    const main = getCurrentWindow();
    await main.show();
    await main.unminimize();
    await main.setFocus();
    on.open(payload);
  });
}
