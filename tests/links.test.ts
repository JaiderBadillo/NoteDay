import assert from "node:assert/strict";
import { test } from "node:test";
import { readMoneyLink, readTaskLink } from "../src/links.ts";

test("reads the links of notices and widgets", () => {
  assert.deepEqual(["com.ornoteday.app://tareas", "com.ornoteday.app://tareas/", "com.ornoteday.app://tareas/nueva", "com.ornoteday.app://auth?code=1", "x"].map(readTaskLink), [false, false, true, undefined, undefined]);
  assert.deepEqual(["com.ornoteday.app://dinero/gasto", "com.ornoteday.app://dinero/ingreso/", "com.ornoteday.app://dinero", "com.ornoteday.app://dinero/otro"].map(readMoneyLink), ["gasto", "ingreso", undefined, undefined]);
});
