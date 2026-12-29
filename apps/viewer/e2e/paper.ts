import { inflateSync } from "node:zlib";

type Matrix = [number, number, number, number, number, number];
const times = ([a, b, c, d, e, f]: Matrix, [A, B, C, D, E, F]: Matrix): Matrix =>
  [a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F];

export interface Box { x: number; y: number; w: number; h: number }
/** What Chromium drew on the sheets of a PDF: the box of each picture and of each path, in points. `y` goes up. */
export function drawnOn(pdf: Buffer): { pictures: Box[]; paths: Box[] } {
  const pictures: Box[] = [], paths: Box[] = [];
  const box = (points: number[][]): Box => {
    const [xs, ys] = [points.map((p) => p[0]!), points.map((p) => p[1]!)];
    const [x, y] = [Math.min(...xs), Math.min(...ys)];
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  };
  const text = pdf.toString("latin1");
  const images = new Set([...text.matchAll(/(\d+) 0 obj\s*<<[^]*?>>/g)].filter(([o]) => /\/Subtype\s*\/Image/.test(o)).map((m) => m[1]!));
  for (const { index, 0: opening } of text.matchAll(/stream\r?\n/g)) {
    if (text.slice(index - 3, index) === "end") continue;
    let code: string;
    try { code = inflateSync(pdf.subarray(index + opening.length)).toString("latin1"); } catch { continue; }
    if (!/ cm\b/.test(code)) continue;
    let at: Matrix = [1, 0, 0, 1, 0, 0], held: number[] = [], line: number[][] = [];
    const before: Matrix[] = [];
    const put = (x: number, y: number) => { const m = times([1, 0, 0, 1, x, y], at); line.push([m[4], m[5]]); };
    for (const word of code.split(/\s+/)) {
      if (/^-?[\d.]+$/.test(word)) { held.push(Number(word)); continue; }
      if (word === "q") before.push(at);
      else if (word === "Q") at = before.pop() ?? at;
      else if (word === "cm") at = times(held.slice(-6) as Matrix, at);
      else if (word === "m" || word === "l") put(held.at(-2)!, held.at(-1)!);
      else if (word === "c") put(held.at(-2)!, held.at(-1)!);
      else if (word === "re") { const [x, y, w, h] = held.slice(-4) as [number, number, number, number]; put(x, y); put(x + w, y + h); }
      else if (/^(f\*?|S|s|B\*?|b\*?|n)$/.test(word)) { if (line.length && word !== "n") paths.push(box(line)); line = []; }
      else if (images.has(/^\/X(\d+)$/.exec(word)?.[1] ?? "")) { line = []; put(0, 0); put(1, 1); pictures.push(box(line)); line = []; }
      if (!word.startsWith("/")) held = [];
    }
  }
  return { pictures, paths };
}
