// The Notes page of an exhibit: its rows in the order of the items.
import {
  commentOfAnnotation, foldForSearch, formatClock, logicalIdOf, mediaFragmentOfAnnotation, readingIdOf, searchIn, selectorBBox, selectorOf,
  stripMarkdown, tagsOfAnnotation, wholeObjectFlagOf, type AObject, type Box, type Search, type W3CAnnotation,
} from "@render/core";
import { recordingGroups } from "./note-list.js";
import type { NoteTreeData } from "./note-tree.js";

export interface NoteRow {
  /** As published. */
  id: string;
  /** For its address. */
  logicalId: string;
  note: W3CAnnotation;
  object: AObject;
  text: string;
  tags: string[];
  /** A reading's id, or "general". */
  reading: string;
  /** Where in a recording. A picture shows the place itself. */
  time: string | null;
  box: Box | null;
  /** Text and tags, folded once: a search runs over all rows at each key. */
  find: string;
}

export function noteRows(data: NoteTreeData, objects: readonly AObject[]): NoteRow[] {
  const seen = new Set<string>();
  return objects.flatMap((object) => {
    const notes = [data.annotationsByObject[object.id] ?? [], ...Object.values(data.readingAnnotationsByObject[object.id] ?? {})].flat()
      .filter((a) => a.id && !seen.has(a.id) && seen.add(a.id));
    const timed = object.mediaType === "sound" || object.mediaType === "video";
    return (timed ? recordingGroups(notes).flatMap((g) => g.notes) : notes).map((note) => {
      const text = stripMarkdown(commentOfAnnotation(note)).trim(), tags = tagsOfAnnotation(note), selector = selectorOf(note);
      const start = timed ? mediaFragmentOfAnnotation(note).time?.start : undefined;
      return {
        id: note.id, logicalId: logicalIdOf(note.id) ?? note.id, note, object, text, tags,
        reading: readingIdOf(note) ?? "general",
        time: start === undefined ? null : formatClock(start),
        box: selector && !timed && !wholeObjectFlagOf(note) ? selectorBBox(selector) : null,
        find: foldForSearch([text, ...tags.map((t) => `#${t}`)].join(" ")),
      };
    });
  });
}

export const searchRows = (rows: readonly NoteRow[], query: string): Search => searchIn(rows.map((r) => r.find), query);
export function foundRows(rows: readonly NoteRow[], query: string, reading: string, search = searchRows(rows, query)): NoteRow[] {
  return rows.filter((r) => (!reading || r.reading === reading) && search.finds(r.find));
}
