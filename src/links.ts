/** The links that notices and widgets open the app with: true asks for a new task. */
export function readTaskLink(link: string): boolean | undefined {
  // Not with URL: older phones parse the host of these links differently.
  const match = /^[\w.+-]+:\/\/tareas(\/nueva)?\/?$/.exec(link);
  return match ? Boolean(match[1]) : undefined;
}

/** The quick money widget opens the app with these when it cannot register by itself; a notice of payments, with "ver". */
export function readMoneyLink(link: string): "gasto" | "ingreso" | "ver" | undefined {
  const match = /^[\w.+-]+:\/\/dinero(?:\/(gasto|ingreso))?\/?$/.exec(link);
  return match ? ((match[1] ?? "ver") as "gasto" | "ingreso" | "ver") : undefined;
}

/** "Ya lo pagué" in a notice: which payment, and its date. */
export function readPaymentLink(link: string): { id: string; day: string } | undefined {
  const match = /^[\w.+-]+:\/\/pago\/([\da-f-]{36})\/(\d{4}-\d\d-\d\d)\/?$/.exec(link);
  return match ? { id: match[1], day: match[2] } : undefined;
}
