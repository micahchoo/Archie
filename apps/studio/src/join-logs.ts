// Two copies of one log become one, for notes and for sections (docs/adr/0032). `mergeLogs` does the union. Here is what it
// cannot know: a copy without a history, two versions that say the same, and a note whose item stays.
//
// The versions that a join itself makes get an id from their parents, and not a random one. Then two people who each join
// the other's copy make the same version, and not two. ADR-0026 has the same reason for the ids that a migration makes.
import { asRevId, headsOf, mergeLogs, mintRevId, restoreRecord, type AnnotationRecord, type RevId, type SectionRecord } from "@render/core";

type Version = AnnotationRecord | SectionRecord;

/** Every version of both. For the same `rev` the one in `first` stays, but a public copy has no parents (ADR-0028), and
 *  then they come from `second`: without them the older version would be a second present one. */
export function union<R extends Version>(first: readonly R[], second: readonly R[]): R[] {
  const others = new Map(second.map((r) => [r.rev, r]));
  return (mergeLogs<Version>(first, second) as R[]).map((r) => {
    const other = r.parent === null && !r.mergeParents ? others.get(r.rev) : undefined;
    return other?.parent ? { ...r, parent: other.parent, ...(other.mergeParents ? { mergeParents: other.mergeParents } : {}) } : r;
  });
}

const canonical = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(canonical)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canonical(x)]))
  : v;
const listed = (v: unknown) => (v === undefined || Array.isArray(v) ? v : [v]);
/** What a version says, as text: all of it but who wrote it, when, and its place in the log. What is left out is named, so
 *  that a new field is compared until somebody decides otherwise. All deletions say the same. */
export function saying(version: Version): string {
  if (version.deleted) return "deleted";
  const { logicalId: _i, rev: _r, version: _v, parent: _p, mergeParents: _m, modifiedAt: _t, lastEditor: _e, deleted: _d, ...says } = version as AnnotationRecord;
  return JSON.stringify(canonical({ ...says, ...("target" in says ? { body: listed(says.body), motivation: listed(says.motivation), wholeObject: says.wholeObject || undefined } : {}) }));
}

/** An id that depends only on `parents` and on the act. In time it is beside the latest of them. */
function madeFrom(act: string, parents: readonly RevId[]): RevId {
  const from = [act, ...[...parents].sort()].join(" ");
  let at = 0;
  const next = () => { // FNV-1a over the text and the number of the letter
    let h = 0x811c9dc5;
    for (const c of `${at++} ${from}`) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32;
  };
  return asRevId([...parents].sort().at(-1)!.slice(0, 10) + mintRevId(0, next).slice(10));
}
/** `was` again, as the one version after `heads`, with its own author and date. */
export const after = <R extends Version>(act: string, was: R, heads: readonly R[]): R =>
  ({ ...restoreRecord(was as AnnotationRecord, heads as readonly AnnotationRecord[]), rev: madeFrom(act, heads.map((h) => h.rev)) }) as Version as R;

export const headsIn = <R extends Version>(versions: readonly R[]): R[] =>
  (versions.length === 0 ? [] : headsOf(versions, versions[0]!.logicalId) as R[]).sort((a, b) => (a.rev < b.rev ? -1 : 1));

/** Present versions that say the same become one, with all of them as its parents. No person is asked about them. */
export function settle<R extends Version>(versions: readonly R[]): R[] {
  const out = [...versions], same = new Map<string, R[]>();
  for (const head of headsIn(versions)) same.set(saying(head), [...same.get(saying(head)) ?? [], head]);
  for (const heads of same.values()) if (heads.length > 1) out.push(after("same", heads[0]!, heads));
  return out;
}

/** The last version before `deleted` that was not a deletion. */
export function lastWords(versions: readonly AnnotationRecord[], deleted: AnnotationRecord): AnnotationRecord | undefined {
  const byRev = new Map(versions.map((v) => [v.rev, v])), seen = new Set<string>();
  let line = [deleted];
  while (line.length > 0) {
    line = line.flatMap((v) => [v.parent, ...v.mergeParents ?? []]).flatMap((rev) => (rev && !seen.has(rev) && seen.add(rev) && byRev.get(rev)) || []);
    const alive = line.filter((v) => !v.deleted).sort((a, b) => (a.rev < b.rev ? -1 : 1));
    if (alive.length > 0) return alive[0];
  }
  return undefined;
}
