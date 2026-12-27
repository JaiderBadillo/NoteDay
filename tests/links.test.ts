import assert from "node:assert/strict";
import { test } from "node:test";
import { readMoneyLink, readPaymentLink, readTaskLink } from "../src/links.ts";

test("reads the links of notices and widgets", () => {
  assert.deepEqual(["com.ornoteday.app://tareas", "com.ornoteday.app://tareas/", "com.ornoteday.app://tareas/nueva", "com.ornoteday.app://auth?code=1", "x"].map(readTaskLink), [false, false, true, undefined, undefined]);
  assert.deepEqual(["com.ornoteday.app://dinero/gasto", "com.ornoteday.app://dinero/ingreso/", "com.ornoteday.app://dinero", "com.ornoteday.app://dinero/otro"].map(readMoneyLink), ["gasto", "ingreso", "ver", undefined]);
  const id = "3b241101-e2bb-4255-8caf-4136c566a962";
  assert.deepEqual([`com.ornoteday.app://pago/${id}/2026-12-31`, `com.ornoteday.app://pago/${id}`, `com.ornoteday.app://pago/x/2026-12-31`].map(readPaymentLink), [{ id, day: "2026-12-31" }, undefined, undefined]);
});
