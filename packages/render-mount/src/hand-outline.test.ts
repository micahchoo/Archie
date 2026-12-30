import { describe, expect, it } from "vitest";
import { outlineOfLine } from "./hand-outline.js";

const through = (...corners: [number, number][]) => corners.slice(1).flatMap(([x, y], i) => {
  const [a, b] = corners[i]!;
  return Array.from({ length: 20 }, (_, n) => ({ x: a + (x - a) * (n + 1) / 20, y: b + (y - b) * (n + 1) / 20 + (n % 2) })); // no hand is steady
});
describe("one line by hand", () => {
  it("round a rectangle has its four corners, also when the end misses the beginning", () => {
    const points = outlineOfLine([{ x: 0, y: 0 }, ...through([0, 0], [300, 0], [300, 200], [0, 200], [0, 40])], 1)!;
    for (const [x, y] of [[0, 0], [300, 0], [300, 200], [0, 200]] as const) expect(points.some((p) => Math.hypot(p.x - x, p.y - y) < 5), `${x},${y}`).toBe(true);
    expect(points.length).toBeLessThan(7);
  });
  it("is no outline when it goes to another place, or there and back", () => {
    expect(outlineOfLine([{ x: 0, y: 0 }, ...through([0, 0], [300, 0], [300, 200])], 1)).toBeNull();
    expect(outlineOfLine([{ x: 0, y: 0 }, ...through([0, 0], [300, 0], [2, 1])], 1)).toBeNull();
  });
});
