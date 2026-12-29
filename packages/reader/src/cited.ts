// What a note says of itself: its title, and who made it.
import { commentTextOf, stripMarkdown, type W3CAnnotation } from "@render/core";

/** The names that a note gives. They are those of its last editor, and of its writer only while nobody has changed it. */
export function namesOf({ creator, created, modified }: W3CAnnotation): { names: string[]; isFirstVersion: boolean } {
  const given = typeof creator === "object" ? [creator.name ?? []].flat() : []; // an address is not a name
  return { names: given.map((name) => name.trim()).filter(Boolean), isFirstVersion: created !== undefined && created === modified };
}

/** The first line of a note that has words, without its markup, and cut where it is long. */
export function titleOfNote(note: W3CAnnotation): string {
  const line = (commentTextOf(note) ?? "").split("\n").map(stripMarkdown).find(Boolean) ?? "Note";
  return line.length > 80 ? `${line.slice(0, 77).trimEnd()}…` : line;
}
