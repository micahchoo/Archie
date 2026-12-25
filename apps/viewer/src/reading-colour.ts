import { readingIdOf, type Reading, type W3CAnnotation } from "@render/core";

/** A note's Reading colour, from the exhibit's registry — accents its row in every reader's note list
 *  (ADR-0007). Undefined for a base note, an unknown reading, or a reading with no colour. */
export function readingColourOf(note: W3CAnnotation, readings: readonly Reading[]): string | undefined {
  const rid = readingIdOf(note);
  return rid === undefined ? undefined : readings.find((r) => r.id === rid)?.colour;
}
