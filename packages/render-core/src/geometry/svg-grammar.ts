// The two grammars of SVG that hold places: path data, and `transform`. Read here for the outline that is shown
// (outline.ts) and for the turn (turn-path.ts).
//
// Prior art: svgpath 2.8.0 (path_parse.js, transform_parse.js; MIT): the flags of an arc that can stand against the next
// number, and points after an M that are lines.
/** A place as a pair. */
export type Pair = [x: number, y: number];

const decimals = (n: number): number => { const [, part = "", power = "0"] = /(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(n))!; return Math.max(0, part.length - Number(power)); };
const tidy = (n: number, places: number): number => Number(n.toFixed(Math.min(12, places))) + 0; // + 0: never -0
/** `from` less all of `parts`, with no more decimals than they have. */
export const less = (from: number, ...parts: number[]): number => tidy(parts.reduce((left, n) => left - n, from), Math.max(decimals(from), ...parts.map(decimals)));
export const plus = (a: number, b: number): number => less(a, -b);
export const times = (a: number, b: number): number => tidy(a * b, decimals(a) + decimals(b));

const NUMBER = /[\s,]*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/y, FLAG = /[\s,]*([01])/y, COMMAND = /[\s,]*([a-zA-Z])/y;
const COUNTS: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** One command of path data: its letter, and its places on the picture. H and V are L here. */
export interface PathStep { name: string; ends: Pair[]; /** Of an arc: radii, angle, the two flags. */ arc: number[] }

/** Null: damaged. */
export function readPath(d: string): PathStep[] | null {
  let at = 0;
  const next = (what: RegExp): string | null => { what.lastIndex = at; const m = what.exec(d); if (m) at = what.lastIndex; return m && m[1]!; };
  const out: PathStep[] = [];
  let now: Pair = [0, 0], start: Pair = [0, 0];
  for (let letter = next(COMMAND); letter !== null; letter = next(COMMAND)) {
    let name = letter.toUpperCase();
    const isRelative = letter !== name, count = COUNTS[name];
    if (count === undefined || (out.length === 0 && name !== "M")) return null;
    if (name === "Z") { out.push({ name, ends: [], arc: [] }); now = start; continue; }
    for (let isFirst = true; ; isFirst = false) {
      const n: number[] = [];
      while (n.length < count) {
        const text = next(name === "A" && (n.length === 3 || n.length === 4) ? FLAG : NUMBER);
        if (text === null) break;
        n.push(Number(text));
      }
      if (!isFirst && n.length === 0) break;
      if (n.length < count || !n.every(Number.isFinite)) return null;
      const place = (x: number, y: number): Pair => (isRelative ? [plus(now[0], x), plus(now[1], y)] : [x, y]);
      const arc = name === "A" ? n.splice(0, 5) : [], ends: Pair[] = [];
      if (name === "H") ends.push([place(n[0]!, 0)[0], now[1]]);
      else if (name === "V") ends.push([now[0], place(0, n[0]!)[1]]);
      else for (let i = 0; i < n.length; i += 2) ends.push(place(n[i]!, n[i + 1]!));
      now = ends.at(-1)!;
      if (name === "M") start = now;
      out.push({ name: count === 1 ? "L" : name, ends, arc });
      if (name === "M") name = "L";
    }
  }
  return out.length > 0 && /^[\s,]*$/.test(d.slice(at)) ? out : null;
}

export type Matrix = [a: number, b: number, c: number, d: number, e: number, f: number];
const COUNTS_OF: Readonly<Record<string, readonly number[]>> = { matrix: [6], translate: [1, 2], scale: [1, 2], rotate: [1, 3], skewX: [1], skewY: [1] };
const FUNCTION = /[\s,]*(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^()]*)\)/y;

/** The functions of a `transform`, in order. Null: damaged. */
export function readTransform(text: string): { name: string; n: number[] }[] | null {
  const out: { name: string; n: number[] }[] = [];
  let at = 0;
  for (;;) {
    FUNCTION.lastIndex = at;
    const m = FUNCTION.exec(text);
    if (!m) break;
    at = FUNCTION.lastIndex;
    const n = m[2]!.trim().split(/\s*,\s*|\s+/).map((v) => (v === "" ? NaN : Number(v)));
    if (!n.every(Number.isFinite) || !COUNTS_OF[m[1]!]!.includes(n.length)) return null;
    out.push({ name: m[1]!, n });
  }
  return /^[\s,]*$/.test(text.slice(at)) ? out : null;
}

/** One function as a matrix. A `rotate` about a point is not here: only its angle is. */
export function matrixOf(name: string, [a = 0, b, c = 0, d = 0, e = 0, f = 0]: readonly number[]): Matrix {
  const r = (a * Math.PI) / 180;
  return name === "matrix" ? [a, b!, c, d, e, f] : name === "translate" ? [1, 0, 0, 1, a, b ?? 0] : name === "scale" ? [a, 0, 0, b ?? a, 0, 0]
    : name === "skewX" ? [1, 0, Math.tan(r), 1, 0, 0] : name === "skewY" ? [1, Math.tan(r), 0, 1, 0, 0] : [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
}

/** The value of an attribute of an element: with what is before it, and its quote. */
export const attribute = (name: string) => new RegExp(`((?:^|\\s)${name}\\s*=\\s*)(["'])(.*?)\\2`, "s");
