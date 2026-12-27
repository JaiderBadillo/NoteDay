/** The links that notices and widgets open the app with: true asks for a new task. */
export function readTaskLink(link: string): boolean | undefined {
  // Not with URL: older phones parse the host of these links differently.
  const match = /^[\w.+-]+:\/\/tareas(\/nueva)?\/?$/.exec(link);
  return match ? Boolean(match[1]) : undefined;
}
