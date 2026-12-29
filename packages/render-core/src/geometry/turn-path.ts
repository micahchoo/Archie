// Path data and `transform` after a quarter turn. It loads with the turn.
//
// Prior art: svgpath 2.8.0 (svgpath.js; MIT) for what a shape does under a transform. It is no dependency, because it
// multiplies with sines and rounds, and a turn here must come back to the first numbers.
import { less, matrixOf, plus, readPath, readTransform, times, type Pair } from "./svg-grammar.js";
import type { Quarter } from "./turn.js";

/** Path data after the turn, every command with the places themselves and its own letter: that is what Annotorious
 *  writes and reads. Null: damaged. */
export function turnPath(d: string, point: (p: Pair) => Pair): string | null {
  // A quarter more on the angle of an arc is the same as its radii in each other's place, and that is exact.
  return readPath(d)?.flatMap(({ name, ends, arc: [rx, ry, ...rest] }) => [name, ...(rx === undefined ? [] : [ry!, rx, ...rest]), ...ends.flatMap(point)]).join(" ") ?? null;
}

/**
 * The transform T that goes with a shape that is turned itself: the turn, after T, after the turn back. The shape turns for
 * a program that reads the transform, and also for one that does not. `width` × `height`: of the picture before the turn.
 * Null: damaged.
 */
export function turnTransform(text: string, width: number, height: number, quarter: Quarter, point: (p: Pair) => Pair): string | null {
  return readTransform(text)?.map(({ name, n }) => {
    const [a = 0, b = 0, c = 0] = n;
    if (name === "translate") return `translate(${(quarter === 1 ? [less(0, b), a] : [b, less(0, a)]).join(" ")})`;
    if (name === "rotate") { const [x, y] = point([b, c]); return `rotate(${x === 0 && y === 0 ? a : `${a} ${x} ${y}`})`; }
    const [ma, mb, mc, md, e, f] = matrixOf(name, n);
    const moved = quarter === 1 ? [less(height, times(md, height), f), plus(times(mc, height), e)] : [plus(times(mb, width), f), less(width, times(ma, width), e)];
    return `matrix(${[md, less(0, mc), less(0, mb), ma, ...moved].join(" ")})`;
  }).join(" ") ?? null;
}
