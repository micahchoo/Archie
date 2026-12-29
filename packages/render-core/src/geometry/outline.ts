// The outline that an SVG selector means, as straight lines: a <path> with any command, the other shapes, and `transform`.
//
// Archie draws boxes and outlines, and writes them plainly. Notes from other programs have the rest. The drawing engine
// reads a part of it, and some of that wrongly (a relative path as if it was none, a `transform` only on a <rect>). So
// `shapeOf` (selector.ts) comes here for all that is not plain, and Studio and the reader show the same. The stored note
// stays as it came. The reader loads this file only for an exhibit that needs it.
//
// Prior art: SVG 1.1, F.6.5, for the middle of an arc; svgpath 2.8.0 for the grammar (svg-grammar.ts).
import { attribute, matrixOf, readPath, readTransform, type Matrix, type Pair } from "./svg-grammar.js";
import type { Outline } from "./selector.js";

const STEPS = 16; // for a curve, and for a quarter of an arc
const after = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];

function arcPoints([x1, y1]: Pair, [rx = 0, ry = 0, angle = 0, large, sweep]: number[], end: Pair): Pair[] {
  const [x2, y2] = end, phi = (angle * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi), dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  let a = Math.abs(rx), b = Math.abs(ry);
  if (!a || !b || (!dx && !dy)) return [end];
  const px = cos * dx + sin * dy, py = cos * dy - sin * dx, grow = Math.max(1, Math.hypot(px / a, py / b));
  a *= grow; b *= grow;
  const q = (a * py) ** 2 + (b * px) ** 2, k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (a * b) ** 2 / q - 1));
  const cx = (k * a * py) / b, cy = (-k * b * px) / a, from = Math.atan2((py - cy) / b, (px - cx) / a);
  let by = Math.atan2((-py - cy) / b, (-px - cx) / a) - from;
  if (sweep && by < 0) by += 2 * Math.PI;
  if (!sweep && by > 0) by -= 2 * Math.PI;
  const steps = Math.ceil((Math.abs(by) / Math.PI) * 2 * STEPS);
  return Array.from({ length: steps }, (_, i) => {
    if (i === steps - 1) return end;
    const t = from + (by * (i + 1)) / steps, u = a * Math.cos(t) + cx, v = b * Math.sin(t) + cy;
    return [cos * u - sin * v + (x1 + x2) / 2, sin * u + cos * v + (y1 + y2) / 2];
  });
}

/** The parts of path data. Null: damaged. */
function pathParts(d: string): { pairs: Pair[]; isOpen: boolean }[] | null {
  const parts: { pairs: Pair[]; isOpen: boolean }[] = [];
  let now: Pair = [0, 0], start = now, handle: Pair | null = null, last = "";
  for (const { name, ends, arc } of readPath(d) ?? []) {
    const end = ends.at(-1) ?? start;
    if (name === "M") { parts.push({ pairs: [end], isOpen: true }); start = end; }
    else if (name === "Z") parts.at(-1)!.isOpen = false;
    else {
      if (last === "Z") parts.push({ pairs: [now], isOpen: true });
      const { pairs } = parts.at(-1)!;
      if (name === "L") pairs.push(end);
      else if (name === "A") pairs.push(...arcPoints(now, arc, end));
      else {
        // S and T begin with the last handle on the other side, but only after a curve of their own kind.
        const isSmooth = name === "S" || name === "T", from: Pair = handle && (name === "S" ? "CS" : "QT").includes(last) ? [2 * now[0] - handle[0], 2 * now[1] - handle[1]] : now;
        const all = [now, ...(isSmooth ? [from] : []), ...ends];
        handle = all.at(-2)!;
        for (let i = 1; i <= STEPS; i++) {
          let row = all; // de Casteljau
          while (row.length > 1) row = row.slice(1).map((p, j) => [row[j]![0] + ((p[0] - row[j]![0]) * i) / STEPS, row[j]![1] + ((p[1] - row[j]![1]) * i) / STEPS]);
          pairs.push(row[0]!);
        }
      }
    }
    now = end;
    last = name;
  }
  return parts.length ? parts : null;
}

/** The path data of a shape. */
function dataOf(tag: string, attrs: string): string {
  const text = (name: string) => attrs.match(attribute(name))?.[3]?.trim(), at = (name: string) => text(name) ?? "0";
  const oval = (rx: string, ry: string) => { const x = Number(at("cx")), r = Number(rx); return `M${x - r} ${at("cy")}A${rx} ${ry} 0 1 1 ${x + r} ${at("cy")}A${rx} ${ry} 0 1 1 ${x - r} ${at("cy")}Z`; };
  switch (tag) {
    case "path": return text("d") ?? "";
    case "polygon": return `M${text("points")}Z`;
    case "polyline": return `M${text("points")}`;
    case "line": return `M${at("x1")} ${at("y1")} ${at("x2")} ${at("y2")}`;
    case "rect": return `M${at("x")} ${at("y")}h${at("width")}v${at("height")}h-${at("width")}Z`;
    case "circle": return oval(at("r"), at("r"));
    case "ellipse": return oval(at("rx"), at("ry"));
    default: return "";
  }
}

const TAG = /<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
const HOLDS = /^(svg|g|defs|title|desc|metadata)$/;

/** Null when nothing can be read. What cannot, beside a shape that can, is left out. */
export function outlineOf(svg: string): Outline | null {
  const found: { pairs: Pair[]; isOpen: boolean }[] = [];
  const round: (Matrix | null)[] = []; // of the elements that are open here
  for (const [, isEnd, name, attrs, isEmpty] of svg.matchAll(TAG)) {
    const tag = name!.toLowerCase();
    if (isEnd) { if (HOLDS.test(tag)) round.pop(); continue; }
    let matrix: Matrix | null = round.length ? round.at(-1)! : null;
    const transform = attrs!.match(attribute("transform"));
    if (transform) {
      const all = readTransform(transform[3]!);
      if (!all) return null;
      for (const { name: does, n } of all) {
        const [x, y] = does === "rotate" ? [n[1] ?? 0, n[2] ?? 0] : [0, 0], one = matrixOf(does, n);
        matrix = after(matrix ?? [1, 0, 0, 1, 0, 0], x || y ? after(after([1, 0, 0, 1, x, y], one), [1, 0, 0, 1, -x, -y]) : one);
      }
    }
    if (HOLDS.test(tag)) { if (!isEmpty) round.push(matrix); continue; }
    const parts = pathParts(dataOf(tag, attrs!));
    if (!parts) continue;
    const m = matrix;
    found.push(...(m ? parts.map((p) => ({ ...p, pairs: p.pairs.map(([x, y]): Pair => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]) })) : parts));
  }
  const parts = found.filter((p) => p.pairs.length >= (p.isOpen ? 2 : 3)).map((p) => ({ isOpen: p.isOpen, points: p.pairs.map(([x, y]) => ({ x, y })) }));
  const [first, ...more] = parts;
  if (!first) return null;
  if (more.length === 0) return first.isOpen ? { points: first.points, isOpen: true } : { points: first.points };
  return { points: parts.flatMap(({ points }) => [...points, points[0]!, first.points[0]!]), parts: parts.map((p) => p.points) };
}
