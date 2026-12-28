// How a reading looks: its colour, and a shape of its own for whoever cannot tell the colours apart (WCAG 1.4.1).
// The author and the visitor see the same, on the picture and in every list.
import type { Reading } from "../model/model.js";
import type { W3CAnnotation } from "../wadm/types.js";
import { BASE_MARKER } from "./marker-contrast.js";
import type { PinShape } from "./marker-style.js";
import { readingIdOf } from "./published.js";

const SHAPES: readonly PinShape[] = ["square", "diamond", "triangle", "hexagon"];

export interface ReadingLook { colour: string; shape: PinShape }

/** Null, or a reading that is gone = General notes. The shape follows the author's order of the readings, so it is the
 *  same on every item. */
export function readingLook(id: string | null | undefined, readings: readonly Pick<Reading, "id" | "colour">[]): ReadingLook {
  const at = readings.findIndex((r) => r.id === id);
  return at < 0 ? { colour: BASE_MARKER, shape: "circle" } : { colour: readings[at]!.colour ?? BASE_MARKER, shape: SHAPES[at % SHAPES.length]! };
}

/** The same for a note as it is published. */
export const noteLook = (note: W3CAnnotation, readings: readonly Pick<Reading, "id" | "colour">[]): ReadingLook => readingLook(readingIdOf(note), readings);

/** Above this number of notes on one item the numbers would cover the picture, so only a note of a reading keeps its own. */
const MANY_MARKS = 60;
export const hasNumber = (inReading: boolean, among: number): boolean => among <= MANY_MARKS || inReading;
