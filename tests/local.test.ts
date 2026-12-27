import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// The app does not open the data of a device if one of these changes, line endings included. Add new files, never edit these.
const APPLIED = {
  "local.sql": "c2cc1b60057c46bc",
  "local_2.sql": "96a576d31bca9ba6",
  "local_3.sql": "30458b102e052cfa",
  "local_4.sql": "18b4cf8777364da5",
  "local_5.sql": "e8caa9ec81cc047f",
};

test("the local migrations that devices already have stay the same, byte by byte", () => {
  for (const [file, sum] of Object.entries(APPLIED))
    assert.equal(createHash("sha256").update(readFileSync(new URL(`../src-tauri/src/${file}`, import.meta.url))).digest("hex").slice(0, 16), sum, file);
});
