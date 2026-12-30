import { describe, expect, it } from "vitest";
import { lineAt, topFor } from "./reading-line.js";

describe("the line on which a section is read", () => {
  it.each([[800, 3000], [800, 800], [800, 500], [800, 20]])("goes through the whole text, always forward, in a column of %i px that scrolls %i px", (view, max) => {
    const column = { view, max };
    expect(lineAt(0, column)).toBe(0);
    expect(lineAt(max, column)).toBeCloseTo(max + view);
    let last = -1;
    for (let i = 0; i <= 100; i++) {
      const top = (i * max) / 100, line = lineAt(top, column);
      expect(line).toBeGreaterThan(last);
      expect(line - top, "it is in view").toBeLessThanOrEqual(view + 0.001);
      expect(topFor(line, column)).toBeCloseTo(top);
      last = line;
    }
  });
  it("is in the middle of the column when neither end is near", () => {
    expect(lineAt(1500, { view: 800, max: 3000 })).toBe(1900);
  });
  it("does not move a column that cannot scroll", () => {
    expect(topFor(300, { view: 800, max: 0 })).toBe(0);
  });
});
