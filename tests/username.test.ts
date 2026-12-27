import assert from "node:assert/strict";
import { test } from "node:test";
import { addressOf, usernameOf } from "../src/username.ts";

test("a username becomes an address and back, whatever its case", () => {
  assert.equal(addressOf(" Nico.Perez_9 "), "nico.perez_9@ornoteday.invalid");
  assert.equal(usernameOf("nico.perez_9@ornoteday.invalid"), "nico.perez_9");
});

test("refuses usernames the rules or the server do not allow", () => {
  for (const bad of ["", "ab", "a".repeat(21), "con espacio", "ñoño", "nico@correo.com", ".nico", "nico.", "ni..co", "nico\nx"]) assert.equal(addressOf(bad), undefined, bad);
  for (const good of ["abc", "a".repeat(20), "a.b", "-_-", "123"]) assert.ok(addressOf(good), good);
});
