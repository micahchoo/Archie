// The migration of a library to the present item ids (ADR-0026), with what it tells the console. It loads for a library that
// needs it: an old one at a start (store.ts), or one that comes from a file.
import { migrateLibraryObjectIds, type Filesystem, type FsDirectory, type MigrateIdsOptions, type MigrateIdsResult } from "@render/core";

export async function migrateIds(fs: Filesystem, options: MigrateIdsOptions): Promise<MigrateIdsResult> {
  return report(await migrateLibraryObjectIds(fs, options));
}
function report(result: MigrateIdsResult): MigrateIdsResult {
  if (result.migrated) {
    const r = result.rewrites;
    console.info(
      `[migrate] object-ids scheme ${result.fromScheme}→${result.toScheme}: ` +
        `${r.libraryObjects} objects, ${r.annotationTargets} targets, ${r.bodyLinks} links, ` +
        `${r.librarySectionObjectIds + r.sectionObjectIds} sections, ${r.pendingNotes} pending` +
        `${result.snapshotCreated ? " (pre-migration/ snapshot written)" : ""}.`,
    );
  }
  if (result.notesLeft !== undefined) console.warn("[migrate] the stored notes could not all get their present addresses; they show, and the next start tries again", result.notesLeft);
  if (result.corrupt.length > 0) {
    console.warn(`[migrate] object-ids: ${result.corrupt.length} unreadable page(s) skipped + left intact:`, result.corrupt);
  }
  return result;
}

/** Bring a library that nothing has open yet to the present id scheme: one that is written beside the stored
 *  one, whose `dir` has no marker and so reads as legacy. */
export async function migrateLibraryDir(dir: FsDirectory): Promise<MigrateIdsResult> {
  return migrateIds({ root: async () => dir }, { projectAtRoot: true });
}
