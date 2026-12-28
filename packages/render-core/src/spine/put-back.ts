// Take back one change of a note, and nothing else. A change led from `was` to `wrote`; `now` can have more in it by
// then: a later edit, a tag that was set on another screen, a colleague's text. So an Undo is not "the old record
// again" but a three-way merge, with `wrote` as the base.
import type { AnnotationRecord, W3CBody } from "../wadm/types.js";
import type { CarryDisposition } from "../model/carry.js";

type Body = AnnotationRecord["body"];
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const partsOf = (body: Body): W3CBody[] => (body === undefined ? [] : Array.isArray(body) ? body : [body]);
const purposeOf = (part: W3CBody): unknown => ("purpose" in part ? part.purpose : undefined);
const without = (from: readonly W3CBody[], parts: readonly W3CBody[]) => from.filter((p) => !parts.some((q) => same(p, q)));

/** The body is a comment with any number of tags beside it, so it is merged part by part. */
function putBodyBack(now: Body, wrote: Body, was: Body): Body {
  if (same(wrote, was)) return now;
  if (same(now, wrote)) return was;
  const added = without(partsOf(wrote), partsOf(was)), taken = without(partsOf(was), partsOf(wrote));
  const back: W3CBody[] = [];
  for (const part of partsOf(now)) {
    if (!added.some((a) => same(a, part))) { back.push(part); continue; }
    // A text that the change replaced takes the place of the new one. Tags have no such pairs.
    const old = purposeOf(part) === "tagging" ? -1 : taken.findIndex((t) => purposeOf(t) === purposeOf(part));
    if (old >= 0) back.push(...taken.splice(old, 1));
  }
  // What is left was removed by the change. A text that somebody wrote since stands in its place.
  for (const part of taken) {
    const isThere = purposeOf(part) === "tagging" ? back.some((b) => same(b, part)) : back.some((b) => purposeOf(b) === purposeOf(part));
    if (!isThere) back.push(part);
  }
  return same(back, partsOf(now)) ? now : back;
}

// EXHAUSTIVENESS GUARD (model/carry.ts): a new content field must be taken back too.
const _putBackCarry = {
  logicalId: { drop: "identity — the note stays the same one" },
  rev: { drop: "DAG — the version that is there now; an append mints the next" },
  version: { drop: "DAG — as rev" },
  parent: { drop: "DAG — as rev" },
  mergeParents: { drop: "DAG — as rev" },
  deleted: { drop: "a delete is taken back whole, by restoreRecord" },
  modifiedAt: "carry", // with lastEditor, as one
  lastEditor: "carry",
  body: "carry", // part by part
  target: "carry",
  motivation: "carry",
  reading: "carry",
  section: "carry",
  emphasis: "carry",
  wholeObject: "carry",
  geo: "carry",
} satisfies Record<keyof AnnotationRecord, CarryDisposition>;
const PLAIN = ["target", "motivation", "reading", "section", "emphasis", "wholeObject", "geo"] as const;

/** `now` without the change that led from `was` to `wrote`. A field that somebody changed since keeps what it has.
 *  The same record comes back when nothing of the change is left. Editor and time go back with the change, because
 *  an Undo is no edit; but after a later edit they are of that edit. */
export function putBack(now: AnnotationRecord, wrote: AnnotationRecord, was: AnnotationRecord): AnnotationRecord {
  if (now === wrote) return was;
  const next: AnnotationRecord = { ...now };
  const set = <K extends keyof AnnotationRecord>(field: K, value: AnnotationRecord[K]) => {
    if (value === undefined) delete next[field]; else next[field] = value;
  };
  let changed = false;
  for (const field of PLAIN) {
    if (same(wrote[field], was[field]) || !same(now[field], wrote[field])) continue;
    set(field, was[field]);
    changed = true;
  }
  const body = putBodyBack(now.body, wrote.body, was.body);
  if (body !== now.body) { set("body", body); changed = true; }
  if (!changed) return now;
  if (now.modifiedAt === wrote.modifiedAt && now.lastEditor === wrote.lastEditor) {
    next.modifiedAt = was.modifiedAt;
    next.lastEditor = was.lastEditor;
  }
  return next;
}
