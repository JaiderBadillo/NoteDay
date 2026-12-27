import assert from "node:assert/strict";
import { test } from "node:test";
import { bounds, hasInk, MAX_POINTS, pack, unpack, type Drawing, type Stroke } from "../src/drawing.ts";
import { dataUrlOf } from "../src/images.ts";
import { cellsIn } from "../src/table.ts";

// The start of a JPEG: its first segment, a table, and the picture.
const JPEG = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xdb, 0, 3, 9, 0xff, 0xda, 0, 2, 7, 0xff, 0xd9);
const line = (...points: number[]): Stroke => ({ color: 2, size: 4, points });
const drawing = (...strokes: Stroke[]): Drawing => ({ width: 400, height: 700, signature: true, strokes });

test("a drawing keeps its strokes inside the picture", () => {
  const before = drawing(line(10.5, 20, 1, 300.2, 20.1, 0.75), { color: 0, size: 9, points: [5, 5, 1], kind: "erase" });
  const jpeg = pack(JPEG, before);
  assert.deepEqual(unpack(dataUrlOf(jpeg)), before);
  assert.deepEqual([...jpeg.subarray(0, 20)], [...JPEG.subarray(0, 20)], "other programs find the start they expect");
  assert.deepEqual([...jpeg.subarray(-12)], [...JPEG.subarray(-12)]);
  assert.equal(unpack(dataUrlOf(JPEG)), undefined, "a photo is not a drawing");
});

test("a picture with damaged strokes is still a picture", () => {
  const jpeg = pack(JPEG, drawing(line(1, 2, 1)));
  jpeg.fill(0, 40, 50);
  const error = console.error;
  console.error = () => {};
  assert.equal(unpack(dataUrlOf(jpeg)), undefined);
  console.error = error;
});

test("the longest drawing fits in several segments and in the limit of the server", () => {
  const points: number[] = [];
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0, x = 500, y = 500; i < MAX_POINTS; i++) points.push((x += random() * 12 - 6), (y += random() * 12 - 6), random());
  const jpeg = pack(JPEG, drawing(line(...points.slice(0, 9)), { ...line(), points }));
  assert.ok(jpeg.length > 65_536 && jpeg.length < 4_000_000, String(jpeg.length));
  assert.equal(unpack(dataUrlOf(jpeg))!.strokes[1].points.length, points.length);
});

test("clearing leaves nothing behind, and the size is that of the ink", () => {
  const clear: Stroke = { color: 0, size: 0, points: [], kind: "clear" };
  assert.equal(hasInk([line(1, 1, 1), clear]), false);
  assert.equal(hasInk([clear, { ...line(1, 1, 1), kind: "erase" }]), false);
  const after = drawing(line(0, 0, 1), clear, line(100, 100, 1, 200, 150, 1));
  assert.deepEqual(bounds(after), { left: 88, top: 88, width: 124, height: 74 });
  assert.equal(unpack(dataUrlOf(pack(JPEG, after)))!.strokes.length, 1);
});

test("cells copied as text", () => {
  assert.deepEqual(cellsIn('Mes\tGasto\r\nEne\t"a ""b""\nc"\r\n'), [["Mes", "Gasto"], ["Ene", 'a "b"\nc']]);
  assert.deepEqual(cellsIn("a\t\nb\tc"), [["a", ""], ["b", "c"]]);
  assert.equal(cellsIn("hola\ntú"), undefined);
  assert.equal(cellsIn("uno\n\tdos con sangría\ntres"), undefined);
});
