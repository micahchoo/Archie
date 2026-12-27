// Structure-log persistence (Archie-a911) — write the section rev-log to disk through the
// Filesystem seam and reload it. The structure sibling of persist.ts, layout kept parallel to
// the annotation store (within an exhibit's structure directory, beside `annotations/`):
//   history/index.json          — localId -> history page url (published trees only, written LAST)
//   history/{localId}.json      — full version chain for one section
// No heads page: sections have no external WADM consumer — the consumer projection is
// `projectSections` at the publish seam, derived from the reloaded log.
//
// Crash-consistency (rule render-core-data-integrity #1): in a published tree, content pages FIRST,
// index LAST. A torn write leaves either no index (reads as EMPTY — stale, safe) or a stale index
// that the next full write overwrites. The working store has no index (page-store.ts says why): a torn
// write leaves the pages that landed, and library.json still holds every section, so the next section
// edit adds the missing ones. In-place page replacement does not provide snapshot isolation.

import { toStructureHistory, sectionRecordsFromPage } from "./structure-serialize.js";
import type { SectionLog } from "./structure.js";
import type { ExhibitId } from "../wadm/brand.js";
import type { FsDirectory } from "../fs/seam.js";
import { readHistoryRecords, writeHistoryPages, type HistoryStore } from "./page-store.js";

/**
 * Write the structure log into `structDir` (the exhibit's structure directory): one history page
 * per section, and in a published tree the index. A pure idempotent projection of the log. WRITE
 * ORDER (rule #1): the pages are written first (concurrently — distinct paths, race-free across fs
 * backends); an index is written last, so it never names a page that isn't on disk yet.
 */
export async function writeStructure(structDir: FsDirectory, store: HistoryStore, log: SectionLog): Promise<void> {
 await writeHistoryPages(structDir, store, toStructureHistory(log));
}

/** A history page that could not be read (unparseable or wrong-schema JSON, or missing while an index
 *  names it) — a torn write or on-disk corruption. Distinct from an ABSENT store. */
export interface CorruptStructurePage {
 /** The section localId whose history page failed to read. */
 localId: string;
 /** The page url as recorded in the index. */
 url: string;
 /** The underlying read/parse failure message. */
 reason: string;
 /** The read itself failed, so the page may be good. Absent = its bytes are damaged, or it is missing. */
 unread?: true;
}

/** The outcome of a tolerant structure read: the log reconstructed from every page that DID read,
 *  plus the pages that did not (empty when the store is clean or absent). */
export interface StructureReadResult {
 log: SectionLog;
 corrupt: CorruptStructurePage[];
}

/**
 * Thrown when a structure store holds pages or an index that cannot be read — the
 * "corrupt ≠ empty" distinction (rule #2, sibling of AnnotationsCorruptError). A caller that must
 * not present corruption as "no sections authored" (and must not clobber the torn store with a
 * fresh write) throws or surfaces this instead of swallowing the read to `[]`.
 */
export class StructureCorruptError extends Error {
 constructor(
  readonly corrupt: CorruptStructurePage[],
  label = "structure store",
 ) {
  super(`${label} is corrupt: ${corrupt.length} unreadable page(s) — ${corrupt.map((c) => c.localId).join(", ")}`);
  this.name = "StructureCorruptError";
 }
}

/**
 * Reload the full append-only structure log from `structDir`, PER-PAGE TOLERANT (rule #2): a page
 * that is unparseable, not a structure page, or missing while an index names it is skipped and
 * REPORTED in `corrupt` — one torn page never rejects the whole log, and corruption is never
 * collapsed to "nothing authored". An absent store (no history dir, no pages, or a
 * published tree whose index was never written) is genuinely empty: `{ log: [], corrupt: [] }`.
 * `exhibitId` recomposes the on-disk local ids into SectionKeys — the exhibit context comes from
 * where the pages live, not from the pages themselves.
 */
export async function readStructureReport(structDir: FsDirectory, store: HistoryStore, exhibitId: ExhibitId): Promise<StructureReadResult> {
 const { log, corrupt } = await readHistoryRecords(structDir, store,
  (page) => sectionRecordsFromPage(page, exhibitId),
  ({ id, url, reason }) => new StructureCorruptError([{ localId: id, url, reason }], "structure index.json"),
 );
 return { log, corrupt: corrupt.map(({ id, ...page }) => ({ localId: id, ...page })) };
}
