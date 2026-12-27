// Supabase identifies accounts by an address, so each username becomes one under ".invalid",
// which RFC 2606 reserves: nobody can own it and no email can arrive. Changing it would lock everyone out.
const HOST = "@ornoteday.invalid";

/** Undefined if it is not a valid username. The server also refuses a dot at either end, or two together. */
export function addressOf(typed: string): string | undefined {
  const name = typed.trim().toLowerCase();
  return /^(?!\.|.*\.\.|.*\.$)[a-z0-9._-]{3,20}$/.test(name) ? name + HOST : undefined;
}

export const usernameOf = (address: string) => address.replace(HOST, "");
