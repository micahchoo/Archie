// Notes that a closing page has no time to store. A browser does not wait for an asynchronous write when
// it tears a page down, and every OPFS write is asynchronous (measured: a note finished 0.4 s before the
// tab closed was lost 3 times in 3). localStorage is synchronous, so the last records are parked there and
// merged back at the next start. Nothing in the prior-art corpus does this; the design is our own.
import { AnnotationSession, type AnnotationLog, type ClientId, type FsDirectory } from "@render/core";
import { readJson, safeGet, safeRemove, safeSet } from "./persisted.js";

const keyFor = (slug: string): string => `archie.parkedNotes.${slug}`;

const isLog = (v: unknown): v is AnnotationLog =>
  Array.isArray(v) && v.every((r) => typeof r?.rev === "string" && typeof r?.logicalId === "string");

/** Park `records` for `slug`, synchronously. Returns the ticket that `unparkNotes` needs. */
export function parkNotes(slug: string, records: AnnotationLog): string {
  const ticket = JSON.stringify(records);
  safeSet(keyFor(slug), ticket);
  return ticket;
}

/** Drop what is parked for `slug`. With a ticket, only if nothing newer was parked since. */
export function unparkNotes(slug: string, ticket?: string): void {
  if (ticket === undefined || safeGet(keyFor(slug)) === ticket) safeRemove(keyFor(slug));
}

export function hasParkedNotes(slug: string): boolean {
  return safeGet(keyFor(slug)) !== null;
}

/** Merge the parked records into the stored log. The merge skips every revision that did reach storage.
 *  Over a damaged store it does nothing and keeps the records parked: a merge writes the whole index
 *  again, which would drop the pages that could not be read. */
export async function restoreParkedNotes(slug: string, dir: FsDirectory, author: () => ClientId, baseUrl: string): Promise<void> {
  const records = readJson(keyFor(slug), isLog);
  if (!records) return;
  const session = await AnnotationSession.load(dir, author);
  if (session.loadCorruption.length > 0) return;
  session.importChanges(records);
  await session.save(dir, { baseUrl });
  unparkNotes(slug);
}
