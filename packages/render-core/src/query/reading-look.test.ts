import { describe, expect, it } from "vitest";
import { readingLook } from "./reading-look.js";
import { BASE_MARKER } from "./marker-contrast.js";
import { PIN_PATH } from "./marker-style.js";

const readings = ["a", "b", "c", "d", "e"].map((id) => ({ id, colour: `#${id}${id}${id}` }));

describe("readingLook", () => {
  it("gives each of the first readings a shape of its own, and none of them the circle of the general notes", () => {
    const shapes = readings.slice(0, 4).map((r) => readingLook(r.id, readings).shape);
    expect(new Set([...shapes, readingLook(null, readings).shape]).size).toBe(5);
    for (const shape of shapes) expect(PIN_PATH[shape]).toBeTruthy();
  });
  it("shows a note of a reading that is gone as a general note, and a reading without a colour in the general colour", () => {
    expect(readingLook("gone", readings)).toEqual(readingLook(null, readings));
    expect(readingLook("x", [{ id: "x" }]).colour).toBe(BASE_MARKER);
  });
});
