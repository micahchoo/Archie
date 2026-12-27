// Notes that a closing page has no time to store. A browser does not wait for an asynchronous write when
// it tears a page down, and every OPFS write is asynchronous (measured: a note finished 0.4 s before the
// tab closed was lost 3 times in 3). localStorage is synchronous, so the last records are parked there and
// merged back at the next start. Nothing in the prior-art corpus does this; the design is our own.
//
// Each revision has its own key, so a second parking, or one by another tab, adds and never replaces.
import { AnnotationSession, type AnnotationLog, type AnnotationRecord, type ClientId, type FsDirectory } from "@render/core";
import { readJson, safeKeys, safeRemove, safeSet } from "./persisted.js";

/** Until 2026-12 this key held all the parked records of an exhibit as one array. It is still read. */
const oldKeyFor = (slug: string): string => `archie.parkedNotes.${slug}`;
/** A slug has no dot (slug.ts), so one exhibit's prefix never matches another's keys. */
const prefixFor = (slug: string): string => `${oldKeyFor(slug)}.`;

const isRecord = (r: unknown): r is AnnotationRecord =>
  typeof (r as AnnotationRecord | null)?.rev === "string" && typeof (r as AnnotationRecord).logicalId === "string";
const isLog = (v: unknown): v is AnnotationLog => Array.isArray(v) && v.every(isRecord);

/** Park `records` for `slug`, synchronously, beside what is parked already. */
export function parkNotes(slug: string, records: AnnotationLog): void {
  for (const r of records) safeSet(prefixFor(slug) + r.rev, JSON.stringify(r));
}

/** Drop the parked revisions that `stored` holds. Without `stored`, drop all that is parked for `slug`. */
export function unparkNotes(slug: string, stored?: ReadonlySet<string>): void {
  const prefix = prefixFor(slug);
  for (const key of safeKeys(prefix)) if (!stored || stored.has(key.slice(prefix.length))) safeRemove(key);
  if (!stored) safeRemove(oldKeyFor(slug));
}

export function hasParkedNotes(slug: string): boolean {
  return safeKeys(oldKeyFor(slug)).some((key) => key === oldKeyFor(slug) || key.startsWith(prefixFor(slug)));
}

/** Merge the parked records into the stored log. The merge skips every revision that did reach storage.
 *  Over a damaged store it does nothing and keeps the records parked: a merge writes the whole index
 *  again, which would drop the pages that could not be read. */
export async function restoreParkedNotes(slug: string, dir: FsDirectory, author: () => ClientId, baseUrl: string): Promise<void> {
  const parked = safeKeys(prefixFor(slug)).sort() // a revision id starts with its time, so this is the order of the edits
    .map((key) => readJson(key, isRecord)).filter((r): r is AnnotationRecord => r !== null);
  const records = [...(readJson(oldKeyFor(slug), isLog) ?? []), ...parked];
  if (records.length === 0) return;
  const session = await AnnotationSession.load(dir, author);
  if (session.loadCorruption.length > 0) return;
  session.importChanges(records);
  await session.save(dir, { baseUrl });
  unparkNotes(slug, new Set(records.map((r) => r.rev)));
  safeRemove(oldKeyFor(slug));
}
