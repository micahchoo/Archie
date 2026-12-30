// An outline that a finger makes: the corners it has so far, and one line that goes round a part. All in pixels of the
// picture; `px` is how many of them one pixel of the screen covers.
import type { Point } from "@render/core";

/** px on screen from the first corner where an outline ends, as in the drawing engine (CLOSE_DISTANCE). */
export const CLOSE = 20;
/** px on screen that a line drawn by hand may be beside its outline. */
const ROUGH = 4;

export const far = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/** How far `p` is from the line between `a` and `b`. */
function beside(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return far(p, { x: a.x + t * dx, y: a.y + t * dy });
}

/** The points that a line needs (Douglas and Peucker 1973), without the last one. */
function needed(line: readonly Point[], rough: number): Point[] {
  const a = line[0]!, b = line.at(-1)!;
  let most = 0, at = 0;
  for (let i = 1; i < line.length - 1; i++) {
    const d = beside(line[i]!, a, b);
    if (d > most) [most, at] = [d, i];
  }
  return most > rough ? [...needed(line.slice(0, at + 1), rough), ...needed(line.slice(at), rough)] : [a];
}

/** The outline of one line that comes back to where it began. Null: it does not, or nothing is inside it. */
export function outlineOfLine(line: readonly Point[], px: number): Point[] | null {
  const first = line[0], last = line.at(-1);
  if (!first || !last) return null;
  let long = 0;
  for (let i = 1; i < line.length; i++) long += far(line[i - 1]!, line[i]!);
  // Nobody meets the beginning exactly. A large one may miss it by more.
  if (far(first, last) > Math.max(CLOSE * px, long * 0.15)) return null;
  const points = needed([...line, first], ROUGH * px);
  return points.length > 2 ? points : null;
}
