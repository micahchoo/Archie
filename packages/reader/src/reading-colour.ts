// How a reading looks: its colour, and a shape of its own for whoever cannot tell the colours apart.
import { readingIdOf, type PinShape, type Reading, type W3CAnnotation } from "@render/core";

/** The mark of a note that belongs to no reading, and of a reading with no colour. The canvas draws with it and
 *  the readings row shows it, so a swatch and its marks are one colour. */
export const BASE_COLOUR = "#3A8C5D"; // emerald: clears 3:1 on the canvas

const SHAPES: readonly PinShape[] = ["square", "diamond", "triangle", "hexagon"];

export interface ReadingLook { colour: string; shape: PinShape }

/** Null = General notes. The shape follows the author's order of the readings, so it is the same on every item. */
export function readingLook(id: string | null | undefined, readings: readonly Reading[]): ReadingLook {
  const at = readings.findIndex((r) => r.id === id);
  return at < 0 ? { colour: BASE_COLOUR, shape: "circle" } : { colour: readings[at]!.colour ?? BASE_COLOUR, shape: SHAPES[at % SHAPES.length]! };
}

export const noteLook = (note: W3CAnnotation, readings: readonly Reading[]): ReadingLook => readingLook(readingIdOf(note), readings);
