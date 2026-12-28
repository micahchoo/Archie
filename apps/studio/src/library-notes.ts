// The notes of the whole library, for the search of the library page. It loads at the first typed letter.
import { canvasIdFor, projectHeads, type AnnotationLog, type Search } from "@render/core";
import { dedupeHeadsByLogicalId } from "./note-heads.js";
import { noteRows, type NoteRow } from "./note-rows.js";
import { BASE } from "./seed-data.js";
import type { ExhibitMeta } from "./store.js";

export interface LibraryNote extends NoteRow { exhibitSlug: string }

/** `logs` by the exhibit's id. The rows are those of the Notes page, so both pages find a note by the same words. */
export const notesOfLibrary = (exhibits: readonly ExhibitMeta[], logs: Readonly<Record<string, AnnotationLog>>): LibraryNote[] =>
  exhibits.flatMap(({ id, slug, objects }) =>
    noteRows(dedupeHeadsByLogicalId(projectHeads(logs[id] ?? [])), objects, (objectId) => canvasIdFor(BASE, slug, objectId))
      .map((row) => ({ ...row, exhibitSlug: slug })));

/** What was typed, as one phrase, comes first. */
export function findNotes(notes: readonly LibraryNote[], query: string, search: Search): LibraryNote[] {
  if (!query.trim()) return [];
  const found = notes.filter((n) => search.finds(n.find));
  return [...found.filter((n) => search.findsPhrase(n.find)), ...found.filter((n) => !search.findsPhrase(n.find))];
}
