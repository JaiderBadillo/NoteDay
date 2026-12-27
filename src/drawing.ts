import { deflateSync, inflateSync, strFromU8, strToU8 } from "fflate";
import { bytesOf, dataUrlOf } from "./images.ts";

/** Points are x, y and pressure (1 is normal) in a row, in units of the paper. */
export interface Stroke {
  color: number;
  size: number;
  points: number[];
  /** Rubs out what is under it, or everything at once. */
  kind?: "erase" | "clear";
}

export interface Drawing {
  width: number;
  height: number;
  signature: boolean;
  strokes: Stroke[];
}

/** The first one is black by day and white by night; the others are readable on both. */
export const INKS = [["Tinta", ""], ["Azul", "#2f7bea"], ["Rojo", "#e5484d"], ["Verde", "#1a9a54"], ["Morado", "#9b5de5"]] as const;
export const SIZES = [["Fino", 2], ["Medio", 4], ["Grueso", 9]] as const;
/** Far below what fits in the 5 MB of an image on the server. */
export const MAX_POINTS = 300_000;

// The strokes travel inside the JPEG, in a segment that every other program skips. So a drawing needs no
// place of its own in the database, and older versions of the app show it as any picture.
const MARK = "OrNoteDay1\0";
const APP15 = 0xef;
const ROOM = 65_533 - MARK.length;

const visible = (strokes: Stroke[]) => strokes.slice(strokes.map((s) => s.kind).lastIndexOf("clear") + 1);

/** Whether there is any ink; a rubber alone leaves nothing. */
export const hasInk = (strokes: Stroke[]) => visible(strokes).some((s) => !s.kind);

export function pack(jpeg: Uint8Array, drawing: Drawing): Uint8Array<ArrayBuffer> {
  const strokes = visible(drawing.strokes).map(({ color, size, kind, points }) => {
    // Differences are small numbers, which take much less space.
    const whole = points.map((n, i) => Math.round(n * (i % 3 === 2 ? 100 : 10)));
    return [color, size, kind ? 1 : 0, whole.map((n, i) => n - (whole[i - 3] ?? 0))];
  });
  const data = deflateSync(strToU8(JSON.stringify([Math.round(drawing.width), Math.round(drawing.height), drawing.signature ? 1 : 0, strokes])));
  const parts: Uint8Array[] = [];
  for (let at = 0; at < data.length; at += ROOM) {
    const chunk = data.subarray(at, at + ROOM);
    const length = 2 + MARK.length + chunk.length;
    parts.push(Uint8Array.of(0xff, APP15, length >> 8, length & 255), strToU8(MARK), chunk);
  }
  // After the first segment, which readers of JPEG expect to be the one of the format.
  const start = jpeg[3] === 0xe0 ? 4 + jpeg[4] * 256 + jpeg[5] : 2;
  const all = [jpeg.subarray(0, start), ...parts, jpeg.subarray(start)];
  const result = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of all) {
    result.set(part, at);
    at += part.length;
  }
  return result;
}

/** The strokes inside a picture, or undefined if it is a photo. */
export function unpack(dataUrl: string): Drawing | undefined {
  const start = dataUrl.indexOf(",") + 1;
  // Most pictures are photos, and this tells without reading them whole.
  if (!atob(dataUrl.slice(start, start + 120)).includes(MARK)) return;
  try {
    const jpeg = bytesOf(dataUrl);
    const chunks: number[][] = [];
    for (let at = 2; jpeg[at] === 0xff && jpeg[at + 1] !== 0xda; at += 2 + jpeg[at + 2] * 256 + jpeg[at + 3]) {
      const end = at + 2 + jpeg[at + 2] * 256 + jpeg[at + 3];
      if (jpeg[at + 1] === APP15 && strFromU8(jpeg.subarray(at + 4, at + 4 + MARK.length)) === MARK) chunks.push([at + 4 + MARK.length, end]);
    }
    const data = new Uint8Array(chunks.reduce((sum, [from, to]) => sum + to - from, 0));
    let filled = 0;
    for (const [from, to] of chunks) {
      data.set(jpeg.subarray(from, to), filled);
      filled += to - from;
    }
    const [width, height, signature, strokes] = JSON.parse(strFromU8(inflateSync(data))) as [number, number, number, [number, number, number, number[]][]];
    return {
      width,
      height,
      signature: Boolean(signature),
      strokes: strokes.map(([color, size, erase, steps]) => {
        for (let i = 3; i < steps.length; i++) steps[i] += steps[i - 3];
        return { color, size, ...(erase ? { kind: "erase" as const } : {}), points: steps.map((n, i) => n / (i % 3 === 2 ? 100 : 10)) };
      }),
    };
  } catch (error) {
    // The picture itself is still good.
    console.error(error);
  }
}

/** The part of the paper that has ink. */
export function bounds({ strokes, width, height }: Drawing) {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { points, size, kind } of visible(strokes)) {
    if (kind) continue;
    for (let i = 0; i < points.length; i += 3) {
      left = Math.min(left, points[i] - size - 8);
      right = Math.max(right, points[i] + size + 8);
      top = Math.min(top, points[i + 1] - size - 8);
      bottom = Math.max(bottom, points[i + 1] + size + 8);
    }
  }
  [left, top] = [Math.max(0, left), Math.max(0, top)];
  return { left, top, width: Math.min(width, right) - left, height: Math.min(height, bottom) - top };
}

/** Draws a stroke from one of its points on, so the pen does not repeat what is already there. */
export function paintStroke(context: CanvasRenderingContext2D, { points, color, size, kind }: Stroke, ink: string, from = 0) {
  if (kind === "clear") return;
  context.globalCompositeOperation = kind ? "destination-out" : "source-over";
  context.strokeStyle = context.fillStyle = INKS[color]?.[1] || ink;
  context.lineCap = "round";
  const thick = (i: number) => (kind ? size * 4 : size * points[i * 3 + 2]);
  const x = (i: number) => points[i * 3];
  const y = (i: number) => points[i * 3 + 1];
  const count = points.length / 3;
  if (!from) {
    context.beginPath();
    context.arc(x(0), y(0), thick(0) / 2, 0, 7);
    context.fill();
  }
  // Curves between the middles of the points look round even when the pen moves fast.
  for (let i = Math.max(1, from); i < count; i++) {
    context.lineWidth = thick(i);
    context.beginPath();
    if (i === 1) context.moveTo(x(0), y(0));
    else {
      context.moveTo((x(i - 2) + x(i - 1)) / 2, (y(i - 2) + y(i - 1)) / 2);
      context.quadraticCurveTo(x(i - 1), y(i - 1), (x(i - 1) + x(i)) / 2, (y(i - 1) + y(i)) / 2);
    }
    if (i === 1) context.lineTo((x(0) + x(1)) / 2, (y(0) + y(1)) / 2);
    context.stroke();
  }
}

/** The last half step, which the next point would have drawn. */
export function finishStroke(context: CanvasRenderingContext2D, stroke: Stroke, ink: string) {
  const n = stroke.points.length;
  if (n < 6) return;
  const [ax, ay, , bx, by, p] = stroke.points.slice(-6);
  paintStroke(context, { ...stroke, points: [(ax + bx) / 2, (ay + by) / 2, p, bx, by, p, bx, by, p] }, ink);
}

export function paint(context: CanvasRenderingContext2D, strokes: Stroke[], ink: string) {
  for (const stroke of visible(strokes)) {
    paintStroke(context, stroke, ink);
    finishStroke(context, stroke, ink);
  }
}

/** The ink alone, cut to its size. */
export function render(drawing: Drawing, ink: string, density: number): HTMLCanvasElement {
  const box = bounds(drawing);
  const scale = Math.min(density, 1600 / Math.max(box.width, box.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(box.width * scale));
  canvas.height = Math.max(1, Math.round(box.height * scale));
  const context = canvas.getContext("2d")!;
  context.scale(scale, scale);
  context.translate(-box.left, -box.top);
  paint(context, drawing.strokes, ink);
  return canvas;
}

/** The picture that is stored: black on white for any program, with the strokes inside. */
export function toImage(drawing: Drawing): string {
  const ink = render(drawing, "#111111", 3);
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [ink.width, ink.height];
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(ink, 0, 0);
  return dataUrlOf(pack(bytesOf(canvas.toDataURL("image/jpeg", 0.9)), drawing));
}
