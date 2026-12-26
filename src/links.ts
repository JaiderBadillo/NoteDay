export type AuthLink = { code: string } | { error: string };

/** Reads the link that Supabase opens the app with, or undefined if it is some other link. */
export function readAuthLink(link: string): AuthLink | undefined {
  let url: URL;
  try {
    url = new URL(link); // Not URL.canParse: older phones lack it.
  } catch {
    return;
  }
  // Supabase puts errors after "?" or after "#" depending on the case.
  const get = (name: string) => url.searchParams.get(name) ?? new URLSearchParams(url.hash.slice(1)).get(name);
  const code = get("code");
  if (code) return { code };
  const error = get("error_code") ?? get("error");
  return error ? { error } : undefined;
}
