// The notes of the whole library, for the search of the library page. It loads at the first typed letter.
import { bestFirst, canvasIdFor, foldForSearch, projectHeads, stripMarkdown, type AnnotationLog, type Search } from "@render/core";
import { wordsToFind } from "./found-line.js";
import { exhibitNames } from "./exhibit-names.js";
import { dedupeHeadsByLogicalId } from "./note-heads.js";
import { noteRows, type NoteRow } from "./note-rows.js";
import { BASE } from "./seed-data.js";
import type { ExhibitMeta, ObjectMeta } from "./store.js";

export interface LibraryNote extends NoteRow {
  exhibitSlug: string;
  /** The words of its item and the title of its exhibit, folded (Search.findsAt). */
  place: string;
}

/** `logs` by the exhibit's id. The rows are those of the Notes page, so both pages find a note by the same words. */
export const notesOfLibrary = (exhibits: readonly ExhibitMeta[], logs: Readonly<Record<string, AnnotationLog>>): LibraryNote[] =>
  exhibits.flatMap(({ id, slug, title, objects }) => {
    const rows = noteRows(dedupeHeadsByLogicalId(projectHeads(logs[id] ?? [])), objects, (objectId) => canvasIdFor(BASE, slug, objectId)), places = new Map<ObjectMeta, string>();
    const placeOf = (o: ObjectMeta) => places.get(o) ?? places.set(o, `${wordsToFind(o)}\n${foldForSearch(title)}`).get(o)!;
    return rows.map((row) => ({ ...row, exhibitSlug: slug, place: placeOf(row.object) }));
  });

/** A section of a narrative. */
export interface LibrarySection {
  id: string;
  exhibitSlug: string;
  exhibitTitle: string;
  /** "" when it has words only. */
  objectId: string;
  title: string;
  text: string;
  titleKey: string;
  find: string;
  /** The title of its exhibit, folded (Search.findsAt). */
  place: string;
}

/** A visitor's search finds the same texts (textsOf in render-core's search-file.ts). */
export function sectionsOfLibrary(exhibits: readonly ExhibitMeta[]): LibrarySection[] {
  const nameOf = exhibitNames(exhibits);
  return exhibits.flatMap((e) => (e.sections ?? []).map(({ id, title, objectId, prose }) => {
    const text = stripMarkdown(prose ?? "").trim();
    return { id, exhibitSlug: e.slug, exhibitTitle: nameOf(e), objectId, title, text, titleKey: foldForSearch(title), find: foldForSearch(`${title}\n${text}`), place: foldForSearch(e.title) };
  }));
}

/** Those with the words in the title come first, and last those that have only some of them, and the exhibit the others. */
export function findSections(sections: readonly LibrarySection[], query: string, search: Search): LibrarySection[] {
  if (!query.trim()) return [];
  return bestFirst(sections, (s) => search.finds(s.titleKey), (s) => search.finds(s.find), (s) => search.findsAt(s.find, s.place));
}

/** What was typed, as one phrase, comes first, and last the notes that have only some of the words, and their place the others. */
export function findNotes(notes: readonly LibraryNote[], query: string, search: Search): LibraryNote[] {
  if (!query.trim()) return [];
  return bestFirst(notes, (n) => search.finds(n.find) && search.findsPhrase(n.find), (n) => search.finds(n.find), (n) => search.findsAt(n.find, n.place));
}
