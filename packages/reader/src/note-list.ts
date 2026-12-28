// The notes of one item as the visitor meets them: the order of the list, which Previous and Next follow,
// and the note that takes an open note's place when the reading changes.
import { mediaFragmentOfAnnotation, readingIdOf, selectorBBox, selectorOf, wholeObjectFlagOf, type Reading, type W3CAnnotation } from "@render/core";

/** `start` counts the notes listed above the group, so "Note 3 of 4" matches what the eye counts. */
export interface NoteGroup { key: string; name?: string; start: number; notes: W3CAnnotation[] }

/** The chosen readings' notes come first, in the order they were chosen, because they are what the visitor asked
 *  for. Only the list has this order: the canvas and the whole-object frame read `annotations` general notes first.
 *  The groups are named only when there are two to tell apart. */
export function noteGroups(annotations: W3CAnnotation[], readings: readonly Reading[], chosen: readonly string[]): NoteGroup[] {
  const groups: NoteGroup[] = [];
  let start = 0;
  const add = (key: string, name: string, notes: W3CAnnotation[]) => {
    if (notes.length === 0) return;
    groups.push({ key, name, start, notes });
    start += notes.length;
  };
  const shown = chosen.flatMap((id) => readings.find((r) => r.id === id) ?? []);
  for (const r of shown) add(r.id, r.name, annotations.filter((a) => readingIdOf(a) === r.id));
  add("general", "General notes", annotations.filter((a) => !shown.some((r) => r.id === readingIdOf(a))));
  if (groups.length > 1) return groups;
  return [{ key: "general", start: 0, notes: annotations }];
}

/** The notes of a recording: first what is about all of it, then the rest in the order they are heard. */
export function recordingGroups(annotations: W3CAnnotation[]): NoteGroup[] {
  const at = (a: W3CAnnotation) => mediaFragmentOfAnnotation(a).time?.start;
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
