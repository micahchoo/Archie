// The Notes page of an exhibit: its rows in the order of the items, and the part of a thumbnail that a note is about.
import {
  commentOfAnnotation, foldForSearch, formatClock, logicalIdOf, mediaFragmentOfAnnotation, readingIdOf, selectorBBox, selectorOf,
  stripMarkdown, tagsOfAnnotation, wholeObjectFlagOf, type AObject, type Box, type W3CAnnotation,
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

export function foundRows(rows: readonly NoteRow[], query: string, reading: string): NoteRow[] {
  const wanted = foldForSearch(query.trim());
  return rows.filter((r) => (!reading || r.reading === reading) && r.find.includes(wanted));
}

const LEAST = 0.22; // a smaller part of a thumbnail is a blur, and says less than the part with what is around it
const AROUND = 1.3;

/** Where an item's thumbnail goes in a frame (`shape` = width / height) so that the frame shows the part that the note is
 *  on, and where the mark of that part goes. In parts of the frame. */
export function pictureOf(box: Box, width: number, height: number, shape: number): { image: Box; mark: Box } {
  const w = Math.max(box.w * AROUND, box.h * AROUND * shape, LEAST * Math.max(width, height)), h = w / shape;
  const from = (start: number, size: number, seen: number, all: number) =>
    seen >= all ? (all - seen) / 2 : Math.min(Math.max(start + size / 2 - seen / 2, 0), all - seen);
  const x = from(box.x, box.w, w, width), y = from(box.y, box.h, h, height);
  return {
    image: { x: -x / w, y: -y / h, w: width / w, h: height / h },
    mark: { x: (box.x - x) / w, y: (box.y - y) / h, w: box.w / w, h: box.h / h },
  };
}
