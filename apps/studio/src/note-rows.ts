// The notes of one exhibit, one row for each, as the Notes page lists, finds and orders them.
import { foldForSearch, mediaFragmentOfAnnotation, commentTextOf, selectorOf, selectorBBox, stripMarkdown, tagsOf, type AnnotationRecord, type Box } from "@render/core";
import type { ObjectMeta } from "./store.js";
import { byStart } from "./note-heads.js";
import { placeLabel } from "./geo-notes.js";

export type NoteOrder = "newest" | "item";
/** What an author was looking at on this page. App keeps it while the exhibit is open. */
export interface NotesLook {
  search: string;
  /** A reading's id, "base" for general notes, "" for all. */
  reading: string;
  itemId: string;
  order: NoteOrder;
  top: number;
  /** The note that was opened from here: the way back leads to its row. */
  opened: string | null;
}

export interface NoteRow {
  id: string;
  object: ObjectMeta;
  text: string;
  tags: string[];
  reading: string;
  /** Where it is, in words: a time on a recording, a position on a map. An image shows it in the picture. */
  place: string | null;
  box: Box | null;
  /** Text and tags, folded once: a search runs over all rows at each key. */
  find: string;
}

const srcOf = (r: AnnotationRecord): string => (typeof r.target === "string" ? r.target : r.target.source);

/** In item order: the order of the exhibit, and in one item the order of its own list. A note on an item that is gone
 *  has no row. */
export function noteRows(notes: readonly AnnotationRecord[], objects: readonly ObjectMeta[], canvasIdOf: (objectId: string) => string): NoteRow[] {
  const on = new Map(objects.map((o) => [canvasIdOf(o.id), { object: o, notes: [] as AnnotationRecord[] }]));
  for (const r of notes) on.get(srcOf(r))?.notes.push(r);
  return [...on.values()].flatMap(({ object, notes }) => {
    const timed = object.mediaType === "sound" || object.mediaType === "video";
    return (timed ? notes.sort(byStart) : notes).map((r) => {
      const text = stripMarkdown(commentTextOf(r) ?? "").trim(), tags = tagsOf(r), selector = selectorOf(r);
      return {
        id: r.logicalId, object, text, tags, reading: r.reading ?? "base",
        place: placeLabel(r, object),
        box: selector && !timed ? selectorBBox(selector) : null,
        find: foldForSearch([text, ...tags.map((t) => `#${t}`)].join(" ")),
      };
    });
  });
}

/** The rows that the author asked for. An id begins with the time at which its note was made, so an edit does not
 *  move a note away from where its author left it. */
export function listedRows(rows: readonly NoteRow[], look: Pick<NotesLook, "search" | "reading" | "itemId" | "order">): NoteRow[] {
  const wanted = foldForSearch(look.search.trim());
  const found = rows.filter((r) => (!look.reading || r.reading === look.reading) && (!look.itemId || r.object.id === look.itemId) && r.find.includes(wanted));
  return look.order === "newest" ? found.sort((a, b) => (a.id < b.id ? 1 : -1)) : found;
}

/** The size of the space that a box is measured in, or null when the thumbnail does not show all of that space. */
export function sizeOf({ width, height, tileSource }: ObjectMeta): { width: number; height: number } | null {
  if (tileSource?.kind === "xyz") {
    const world = (tileSource.tileSize ?? 256) * 2 ** tileSource.maxZoom;
    return tileSource.minZoom ? null : { width: world, height: world };
  }
  return width && height ? { width, height } : null;
}

export interface Picture { image: string; mark: string | null }
const LEAST = 0.22; // a smaller part of a thumbnail is a blur, and says less than the part with what is around it
const AROUND = 1.3;
const pc = (n: number) => `${Math.round(n * 1e4) / 100}%`;
const area = (left: number, top: number, w: number, h: number) => `left:${pc(left)};top:${pc(top)};width:${pc(w)};height:${pc(h)}`;

/** Where the thumbnail of an item goes in a frame (`shape` = width / height), so that the frame shows the part that the
 *  note is on, and where the mark of that part goes. Without a part, the whole item is in the frame. */
export function pictureOf(box: Box | null, width: number, height: number, shape: number): Picture {
  const part = box ?? { x: 0, y: 0, w: width, h: height };
  const least = box ? LEAST * Math.max(width, height) : 0, around = box ? AROUND : 1;
  const w = Math.max(part.w * around, part.h * around * shape, least), h = w / shape;
  const from = (start: number, size: number, seen: number, all: number) => {
    const at = start + size / 2 - seen / 2;
    return seen >= all ? (all - seen) / 2 : Math.min(Math.max(at, 0), all - seen);
  };
  const x = from(part.x, part.w, w, width), y = from(part.y, part.h, h, height);
  return {
    image: area(-x / w, -y / h, width / w, height / h),
    mark: box && area((box.x - x) / w, (box.y - y) / h, box.w / w, box.h / h),
  };
}
