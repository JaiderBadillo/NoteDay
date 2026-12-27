import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const sources = readdirSync("src").filter((f) => f.endsWith(".ts")).map((f) => [f, readFileSync(`src/${f}`, "utf8")] as const);
const using = (pattern: RegExp) => sources.filter(([, text]) => pattern.test(text)).map(([file]) => file);

test("everything that opens over a screen is one that src/back.ts can close", () => {
  // It closes any <dialog> that `ask` opens and any details.picker. Something new needs a layer there first.
  assert.deepEqual(using(/showModal|createElement\("dialog"\)|el\("dialog"/), ["ask.ts"]);
  assert.deepEqual(using(/popover|\.show\(\)|\b(alert|confirm|prompt)\(/), ["native.ts"], "native.ts only shows the window of tasks");
  assert.deepEqual(using(/history\.|popstate/), [], "a second way back would close two things at once");
});
