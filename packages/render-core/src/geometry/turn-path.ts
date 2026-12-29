// What turn.ts needs for SVG that other programs write: path data, and `transform`. It loads with the turn.
//
// Prior art: svgpath (path_parse.js, svgpath.js, transform_parse.js; MIT). From it: the grammar, with the flags of an arc
// that can stand against the next number, points after an M that are lines, and what a shape does under a transform. It is no
// dependency, because it multiplies with sines and rounds, and a turn here must come back to the first numbers.
import type { Quarter } from "./turn.js";

export type Point = [x: number, y: number];

const decimals = (n: number): number => { const [, part = "", power = "0"] = /(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(n))!; return Math.max(0, part.length - Number(power)); };
const tidy = (n: number, places: number): number => Number(n.toFixed(Math.min(12, places))) + 0; // + 0: never -0
/** `from` less all of `parts`, with no more decimals than they have. */
export const less = (from: number, ...parts: number[]): number => tidy(parts.reduce((left, n) => left - n, from), Math.max(decimals(from), ...parts.map(decimals)));
const plus = (a: number, b: number): number => less(a, -b);
const times = (a: number, b: number): number => tidy(a * b, decimals(a) + decimals(b));

const NUMBER = /[\s,]*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/y, FLAG = /[\s,]*([01])/y, COMMAND = /[\s,]*([a-zA-Z])/y;
const COUNTS: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** Path data after the turn, every command with the places themselves and its own letter: that is what Annotorious writes and
 *  reads. (It reads a relative place as if it was none, and only the first point after a letter.) Null: damaged. */
export function turnPath(d: string, point: (p: Point) => Point): string | null {
  let at = 0;
  const next = (what: RegExp): string | null => { what.lastIndex = at; const m = what.exec(d); if (m) at = what.lastIndex; return m && m[1]!; };
  const out: (string | number)[] = [];
  let now: Point = [0, 0], start: Point = [0, 0];
  for (let letter = next(COMMAND); letter !== null; letter = next(COMMAND)) {
    let name = letter.toUpperCase();
    const isRelative = letter !== name, count = COUNTS[name];
    if (count === undefined || (out.length === 0 && name !== "M")) return null;
    if (name === "Z") { out.push("Z"); now = start; continue; }
    for (let isFirst = true; ; isFirst = false) {
      const n: number[] = [];
      while (n.length < count) {
        const text = next(name === "A" && (n.length === 3 || n.length === 4) ? FLAG : NUMBER);
        if (text === null) break;
        n.push(Number(text));
      }
      if (!isFirst && n.length === 0) break;
      if (n.length < count || !n.every(Number.isFinite)) return null;
      const place = (x: number, y: number): Point => (isRelative ? [plus(now[0], x), plus(now[1], y)] : [x, y]);
      const ends: Point[] = [];
      if (name === "H") ends.push([place(n[0]!, 0)[0], now[1]]);
      else if (name === "V") ends.push([now[0], place(0, n[0]!)[1]]);
      else for (let i = name === "A" ? 5 : 0; i < count; i += 2) ends.push(place(n[i]!, n[i + 1]!));
      now = ends.at(-1)!;
      if (name === "M") start = now;
      // A quarter more on the angle of an arc is the same as its radii in each other's place, and that is exact.
      out.push(count === 1 ? "L" : name, ...(name === "A" ? [n[1]!, n[0]!, n[2]!, n[3]!, n[4]!] : []), ...ends.flatMap(point));
      if (name === "M") name = "L";
    }
  }
  return out.length > 0 && /^[\s,]*$/.test(d.slice(at)) ? out.join(" ") : null;
}

const FUNCTION = /[\s,]*(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^()]*)\)/y;
/**
 * The transform T that goes with a shape that is turned itself: the turn, after T, after the turn back. Then the shape turns
 * for a program that reads the transform, and also for one that does not: Archie shows none, but for a box that stands at an
 * angle, which Annotorious writes with `rotate`. `width` × `height`: of the picture before the turn. Null: damaged.
 */
export function turnTransform(text: string, width: number, height: number, quarter: Quarter, point: (p: Point) => Point): string | null {
  const out: string[] = [];
  let at = 0;
  for (;;) {
    FUNCTION.lastIndex = at;
    const m = FUNCTION.exec(text);
    if (!m) break;
    at = FUNCTION.lastIndex;
    const n = m[2]!.trim().split(/\s*,\s*|\s+/).map((v) => (v === "" ? NaN : Number(v))), [a = 0, b] = n, name = m[1]!;
    if (!n.every(Number.isFinite)) return null;
    const many = { matrix: [6], translate: [1, 2], scale: [1, 2], rotate: [1, 3], skewX: [1], skewY: [1] }[name]!;
    if (!many.includes(n.length)) return null;
    if (name === "translate") { out.push(`translate(${(quarter === 1 ? [less(0, b ?? 0), a] : [b ?? 0, less(0, a)]).join(" ")})`); continue; }
    if (name === "rotate") {
      const [x, y] = point([b ?? 0, n[2] ?? 0]);
      out.push(`rotate(${x === 0 && y === 0 ? a : `${a} ${x} ${y}`})`);
      continue;
    }
    const slope = Math.tan(a * Math.PI / 180);
    const [ma, mb, mc, md, e, f] = (name === "matrix" ? n : name === "scale" ? [a, 0, 0, b ?? a, 0, 0] : name === "skewX" ? [1, 0, slope, 1, 0, 0] : [1, slope, 0, 1, 0, 0]) as [number, number, number, number, number, number];
    const moved = quarter === 1 ? [less(height, times(md, height), f), plus(times(mc, height), e)] : [plus(times(mb, width), f), less(width, times(ma, width), e)];
    out.push(`matrix(${[md, less(0, mc), less(0, mb), ma, ...moved].join(" ")})`);
  }
  return /^[\s,]*$/.test(text.slice(at)) ? out.join(" ") : null;
}
