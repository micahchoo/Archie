import { describe, expect, it } from "vitest";
import { pictureOf, placeIn } from "./picture-of.js";

describe("the picture of a note in a list", () => {
  it("shows the part with the note's region whole inside it, and never beyond the image when the image is large enough", () => {
    for (const box of [{ x: 0, y: 0, w: 300, h: 100 }, { x: 900, y: 450, w: 100, h: 50 }, { x: 400, y: 100, w: 20, h: 300 }]) {
      const { image, mark } = pictureOf(box, 1000, 500, 4 / 3);
      expect(mark!.x).toBeGreaterThanOrEqual(-1e-9); expect(mark!.y).toBeGreaterThanOrEqual(-1e-9);
      expect(mark!.x + mark!.w).toBeLessThanOrEqual(1 + 1e-9); expect(mark!.y + mark!.h).toBeLessThanOrEqual(1 + 1e-9);
      expect(image.x).toBeLessThanOrEqual(0); expect(image.x + image.w).toBeGreaterThanOrEqual(1 - 1e-9);
      // The mark is at the same place of the image as the box.
      expect((mark!.x - image.x) / image.w).toBeCloseTo(box.x / 1000, 6);
      expect((mark!.y - image.y) / image.h).toBeCloseTo(box.y / 500, 6);
    }
  });
  it("shows the whole item for a note on all of it, without a mark", () => {
    const { image, mark } = pictureOf(null, 1000, 500, 4 / 3);
    expect(mark).toBeNull();
    expect(image.x).toBeCloseTo(0); expect(image.w).toBe(1);
    expect(image.h).toBeLessThanOrEqual(1);
  });
  it("is a place in the frame", () => expect(placeIn({ x: -0.5, y: 0, w: 2, h: 0.12345 })).toBe("left:-50%;top:0%;width:200%;height:12.35%"));
});
