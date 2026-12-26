import assert from "node:assert/strict";
import { test } from "node:test";
import { readAuthLink, readTaskLink } from "../src/links.ts";

test("reads the links that Supabase sends back to the app", () => {
  assert.deepEqual(readAuthLink("com.ornoteday.app://auth?code=abc-1"), { code: "abc-1" });
  assert.deepEqual(readAuthLink("com.ornoteday.app://auth/?code=abc-1"), { code: "abc-1" });
  assert.deepEqual(readAuthLink("com.ornoteday.app://auth?error=access_denied&error_code=otp_expired"), { error: "otp_expired" });
  assert.deepEqual(readAuthLink("com.ornoteday.app://auth#error=access_denied&error_code=otp_expired"), { error: "otp_expired" });
  assert.equal(readAuthLink("com.ornoteday.app://auth"), undefined);
  assert.equal(readAuthLink("no es un enlace"), undefined);
});

test("reads the links of notices and widgets", () => {
  assert.deepEqual(["com.ornoteday.app://tareas", "com.ornoteday.app://tareas/", "com.ornoteday.app://tareas/nueva", "com.ornoteday.app://auth?code=1", "x"].map(readTaskLink), [false, false, true, undefined, undefined]);
});
