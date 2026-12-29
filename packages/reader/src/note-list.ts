// The notes of one item as the visitor meets them: the order of the list, which Previous and Next follow,
// and the note that takes an open note's place when the reading changes.
import { hasNumber, mediaFragmentOfAnnotation, noteLook, readingIdOf, selectorBBox, selectorOf, wholeObjectFlagOf, type Reading, type ReadingLook, type W3CAnnotation } from "@render/core";

/** `start` counts the notes listed above the group, so "Note 3 of 4" matches what the eye counts. In a group of
 *  `pairs`, each two notes are what two readings say about one place: they open together. */
export interface NoteGroup { key: string; name?: string; start: number; notes: W3CAnnotation[]; pairs?: true }

/** What opens as one: a note, or the two of a pair. */
export function opensTogether(groups: readonly NoteGroup[]): W3CAnnotation[][] {
  return groups.flatMap((g) => g.pairs ? g.notes.flatMap((n, i) => (i % 2 ? [] : [[n, g.notes[i + 1]!]])) : g.notes.map((n) => [n]));
}

/** How each note is marked in the list and on what it is about: with the number that it has in the list. */
export type NoteMarks = ReadonlyMap<string, { look: ReadingLook; text: string }>;
export function noteMarks(groups: readonly NoteGroup[], readings: readonly Reading[]): NoteMarks {
  const notes = groups.flatMap((g) => g.notes);
  return new Map(notes.map((n, i) => [n.id, { look: noteLook(n, readings), text: hasNumber(!!readingIdOf(n), notes.length) ? String(i + 1) : "" }]));
}

/** The chosen readings' notes come first, in the order they were chosen, because they are what the visitor asked
 *  for. Only the list has this order: the canvas and the whole-object frame read `annotations` general notes first.
 *  In a comparison, what both say about one place comes before that. The groups are named only when there are two to
 *  tell apart. */
export function noteGroups(annotations: W3CAnnotation[], readings: readonly Reading[], chosen: readonly string[]): NoteGroup[] {
  const groups: NoteGroup[] = [];
  let start = 0;
  const add = (key: string, name: string, notes: W3CAnnotation[], pairs?: true) => {
    if (notes.length === 0) return;
    groups.push({ key, name, start, notes, ...(pairs ? { pairs } : {}) });
    start += notes.length;
  };
  const shown = chosen.flatMap((id) => readings.find((r) => r.id === id) ?? []);
  const paired = new Set<W3CAnnotation>();
  if (shown.length === 2) {
    const [mine, theirs] = shown.map((r) => annotations.filter((a) => readingIdOf(a) === r.id)) as [W3CAnnotation[], W3CAnnotation[]];
    for (const a of mine) {
      const b = theirs.find((n) => !paired.has(n) && samePlace(a, n));
      if (b) paired.add(a).add(b);
    }
    add("both", "Both readings, on the same place", [...paired], true);
  }
  for (const r of shown) add(r.id, r.name, annotations.filter((a) => readingIdOf(a) === r.id && !paired.has(a)));
  add("general", "General notes", annotations.filter((a) => !shown.some((r) => r.id === readingIdOf(a))));
  if (groups.length > 1 || paired.size > 0) return groups;
  return [{ key: "general", start: 0, notes: annotations }];
}

/** The notes of a recording: first what is about all of it, then the rest in the order they are heard. Two readings
 *  that are compared have their groups, as on a picture. */
export function recordingGroups(annotations: W3CAnnotation[], readings: readonly Reading[] = [], chosen: readonly string[] = []): NoteGroup[] {
  const at = (a: W3CAnnotation) => mediaFragmentOfAnnotation(a).time?.start;
  if (chosen.length > 1) return noteGroups([...annotations].sort((a, b) => (at(a) ?? -1) - (at(b) ?? -1)), readings, chosen);
  const whole = annotations.filter((a) => at(a) === undefined);
  const timed = annotations.filter((a) => at(a) !== undefined).sort((a, b) => at(a)! - at(b)!);
  return [
    ...(whole.length > 0 ? [{ key: "whole", name: "About the whole recording", start: 0, notes: whole }] : []),
    ...(timed.length > 0 ? [{ key: "timed", ...(whole.length > 0 ? { name: "In the recording" } : {}), start: whole.length, notes: timed }] : []),
  ];
}

/** How much two boxes must share, as a part of the area they cover together, to be the same place. Readings
 *  argue about one region, but an author who draws it twice does not hit the same pixels. */
const SAME_PLACE = 0.9;

function samePlace(a: W3CAnnotation, b: W3CAnnotation): boolean {
  const heard = mediaFragmentOfAnnotation(a).time, alsoHeard = mediaFragmentOfAnnotation(b).time;
  if (heard && alsoHeard) {
    // A moment has no length: two that begin together are the same.
    const from = Math.max(heard.start, alsoHeard.start), to = Math.min(heard.end ?? heard.start, alsoHeard.end ?? alsoHeard.start);
    const all = Math.max(heard.end ?? heard.start, alsoHeard.end ?? alsoHeard.start) - Math.min(heard.start, alsoHeard.start);
    return all === 0 || (to - from) / all >= SAME_PLACE;
  }
  if (heard || alsoHeard) return false;
  const isWhole = (n: W3CAnnotation) => !selectorOf(n) || wholeObjectFlagOf(n);
  if (isWhole(a) || isWhole(b)) return isWhole(a) && isWhole(b);
  const p = selectorBBox(selectorOf(a)!);
  const q = selectorBBox(selectorOf(b)!);
  if (!p || !q) return false;
  const w = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x);
  const h = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
  if (w <= 0 || h <= 0) return false;
  return (w * h) / (p.w * p.h + q.w * q.h - w * h) >= SAME_PLACE;
}

/** The note to show after a change to `reading` (null = General notes) while `open` was open: what that
 *  reading says about the same place, else the same note while it is still among `notes`, else none. */
export function noteInReading(open: W3CAnnotation, notes: readonly W3CAnnotation[], reading: string | null): W3CAnnotation | undefined {
  const own = notes.filter((n) => (readingIdOf(n) ?? null) === reading);
  return own.find((n) => n.id === open.id) ?? own.find((n) => samePlace(open, n)) ?? notes.find((n) => n.id === open.id);
}
