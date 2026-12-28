import { readingIdOf, type Reading, type W3CAnnotation } from "@render/core";

/** The mark of a note that belongs to no reading, and of a reading with no colour. The canvas draws with it and
 *  the readings row shows it, so a swatch and its marks are one colour. */
export const BASE_COLOUR = "#3A8C5D"; // emerald: clears 3:1 on the canvas

/** A note's Reading colour, from the exhibit's registry — accents its row in every reader's note list
 *  (ADR-0007). Undefined for a base note, an unknown reading, or a reading with no colour. */
export function readingColourOf(note: W3CAnnotation, readings: readonly Reading[]): string | undefined {
  const rid = readingIdOf(note);
  return rid === undefined ? undefined : readings.find((r) => r.id === rid)?.colour;
}
