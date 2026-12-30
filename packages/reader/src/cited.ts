// What a note says of itself: its title, and who made it.
import { ARCHIE_WRITER, commentTextOf, stripMarkdown, type W3CAnnotation } from "@render/core";

/** The names that a note gives: of who wrote it first, and of who wrote the words that it has now. A site from before 2026-12-29
 *  has only the second, and that is the writer too while nobody has changed the note. */
export function namesOf(note: W3CAnnotation): { writer: string | null; editor: string | null } {
  const { creator, created, modified } = note;
  const given = typeof creator === "object" ? [creator.name ?? []].flat() : []; // an address is not a name
  const editor = given.map((name) => name.trim()).filter(Boolean).join(", ") || null;
  return { editor, writer: (note as { [ARCHIE_WRITER]?: string })[ARCHIE_WRITER] ?? (created !== undefined && created === modified ? editor : null) };
}

/** The first line of a note that has words, without its markup, and cut where it is long. */
export function titleOfNote(note: W3CAnnotation): string {
  const line = (commentTextOf(note) ?? "").split("\n").map(stripMarkdown).find(Boolean) ?? "Note";
  return line.length > 80 ? `${line.slice(0, 77).trimEnd()}…` : line;
}
