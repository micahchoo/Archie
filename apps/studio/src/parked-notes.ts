// Notes that a closing page has no time to store. A browser does not wait for an asynchronous write when
// it tears a page down, and every OPFS write is asynchronous (measured: a note finished 0.4 s before the
// tab closed was lost 3 times in 3). localStorage is synchronous, so the last records are parked there and
// merged back at the next start. Nothing in the prior-art corpus does this; the design is our own.
//
// Each revision has its own key, so a second parking, or one by another tab, adds and never replaces. The key
// names the library too: the notes of a library that was replaced must not go into an exhibit of the same
// address in the new one.
import { AnnotationSession, WORKING_IRI_BASE as BASE, objIdFromCanvasId, readdressLog, targetSource, toWorkingAddresses, type AnnotationLog, type AnnotationRecord, type ClientId, type FsDirectory } from "@render/core";
import { openLibraryId } from "./open-library.js";
import { readJson, safeGet, safeKeys, safeRemove, safeSet } from "./persisted.js";

/** Until 2026-12 this key held all the parked records of an exhibit as one array. It is still read. */
const oldKeyFor = (slug: string): string => `archie.parkedNotes.${libraryPrefix()}${slug}`;
/** Empty for a library in the first layout, whose keys had no name of a library. */
const libraryPrefix = (): string => { const id = openLibraryId(); return id === null ? "" : `${id}.`; };
/** Neither a slug (slug.ts) nor a library's name has a dot, so one exhibit's prefix never matches another's keys. */
const prefixFor = (slug: string): string => `${oldKeyFor(slug)}.`;

const isRecord = (r: unknown): r is AnnotationRecord =>
  typeof (r as AnnotationRecord | null)?.rev === "string" && typeof (r as AnnotationRecord).logicalId === "string";
const isLog = (v: unknown): v is AnnotationLog => Array.isArray(v) && v.every(isRecord);

/** Park `records` for `slug`, synchronously, beside what is parked already. False: some could not be parked. */
export function parkNotes(slug: string, records: AnnotationLog): boolean {
  return records.map((r) => safeSet(prefixFor(slug) + r.rev, JSON.stringify(r))).every(Boolean);
}

/** Drop the parked revisions that `stored` holds. Without `stored`, drop all that is parked for `slug`. */
export function unparkNotes(slug: string, stored?: ReadonlySet<string>): void {
  const prefix = prefixFor(slug);
  for (const key of safeKeys(prefix)) if (!stored || stored.has(key.slice(prefix.length))) safeRemove(key);
  if (!stored) safeRemove(oldKeyFor(slug));
}

/** Drop what is parked for any library but the open one. */
export function unparkOtherLibraries(): void {
  const all = "archie.parkedNotes.";
  for (const key of safeKeys(all)) {
    const parts = key.slice(all.length).split("."); // [library, slug, revision], or without a library
    if ((parts.length === 3 ? parts[0] : null) !== openLibraryId()) safeRemove(key);
  }
}

const keysFor = (slug: string): string[] =>
  safeKeys(oldKeyFor(slug)).filter((key) => key === oldKeyFor(slug) || key.startsWith(prefixFor(slug)));

export function hasParkedNotes(slug: string): boolean { return keysFor(slug).length > 0; }

/** Remember what is parked for `slug`. The result parks it again. */
export function keepParkedNotes(slug: string): () => void {
  const kept = keysFor(slug).map((key) => [key, safeGet(key)] as const);
  return () => { for (const [key, value] of kept) if (value !== null) safeSet(key, value); };
}

/** What is parked for `slug`, in the order of the edits. `objects`: the items of the exhibit. With them, a note that was
 *  parked at the address of a website comes back at the one that Studio uses, as the stored notes have it. */
export function parkedNotes(slug: string, objects: readonly { id: string }[] = []): AnnotationLog {
  const parked = safeKeys(prefixFor(slug)).sort() // a revision id starts with its time
    .map((key) => readJson(key, isRecord)).filter((r): r is AnnotationRecord => r !== null);
  return toWorkingAddresses([...(readJson(oldKeyFor(slug), isLog) ?? []), ...parked], slug, objects.map((o) => o.id));
}

/** Another tab can park a note under an address that its exhibit, or its item, has left since. Park it where the item
 *  is now, or nothing would ever take it back. */
export function followParkedNotes(exhibits: readonly { slug: string; objects: readonly { id: string }[] }[]): void {
  const all = `archie.parkedNotes.${libraryPrefix()}`;
  for (const key of safeKeys(all)) {
    const [slug, rev, more] = key.slice(all.length).split("."), record = rev && more === undefined ? readJson(key, isRecord) : null;
    if (!slug || !record) continue;
    const item = objIdFromCanvasId(targetSource(record));
    const homes = exhibits.filter((e) => e.objects.some((o) => o.id === item)), home = homes[0];
    if (!home || homes.some((e) => e.slug === slug)) continue; // an example and the author's copy of it have the same item
    if (parkNotes(home.slug, readdressLog(toWorkingAddresses([record], slug, [item]), [{ from: { slug }, to: { slug: home.slug } }], BASE, () => undefined))) safeRemove(key);
  }
}

/** Merge the parked records into the stored log. The merge skips every revision that did reach storage.
 *  Over a damaged store it does nothing and keeps the records parked: a merge writes the whole index
 *  again, which would drop the pages that could not be read. */
export async function restoreParkedNotes(slug: string, dir: FsDirectory, author: () => ClientId, baseUrl: string, objects?: readonly { id: string }[]): Promise<void> {
  const records = parkedNotes(slug, objects);
  if (records.length === 0) return;
  const session = await AnnotationSession.load(dir, author);
  if (session.loadCorruption.length > 0) return;
  session.importChanges(records);
  await session.save(dir, { baseUrl });
  unparkNotes(slug, new Set(records.map((r) => r.rev)));
  safeRemove(oldKeyFor(slug));
}
