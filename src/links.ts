/** The links that notices and widgets open the app with: true asks for a new task. */
export function readTaskLink(link: string): boolean | undefined {
  // Not with URL: older phones parse the host of these links differently.
  const match = /^[\w.+-]+:\/\/tareas(\/nueva)?\/?$/.exec(link);
  return match ? Boolean(match[1]) : undefined;
}

/** The quick money widget opens the app with these when it cannot register by itself. */
export function readMoneyLink(link: string): "gasto" | "ingreso" | undefined {
  return /^[\w.+-]+:\/\/dinero\/(gasto|ingreso)\/?$/.exec(link)?.[1] as "gasto" | "ingreso" | undefined;
}
