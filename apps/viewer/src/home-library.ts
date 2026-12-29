// What Archie's own site gives its reader (HomeLibrary): the tree that the site publishes beside this page, and
// the library that this browser's Studio holds.
import { FsaFilesystem, MemoryFilesystem, loadWorkingLibrary, publicLibrary, WORKING_IRI_BASE } from "@render/core";
import type { HomeLibrary, LiveTree } from "@render/reader/library";
import { BASE } from "./published-base.js";

/** The working library as an in-memory published tree. Null when this browser has none; throws when it
 *  cannot be read. */
async function readLiveTree(): Promise<LiveTree | null> {
  const storage = (navigator as Navigator & { storage?: { getDirectory?: () => Promise<FileSystemDirectoryHandle> } }).storage;
  if (!storage?.getDirectory) return null; // no OPFS on this browser — published sources only
  const working = await loadWorkingLibrary(new FsaFilesystem(await storage.getDirectory()));
  if (!working || working.library.exhibits.length === 0) {
    console.info("Archie: no local working library here — showing published exhibits only");
    return null;
  }
  const fs = new MemoryFilesystem({ keepBlobs: true });
  // baseUrl = WORKING_IRI_BASE — the SAME namespace Studio mints its annotation targets against (NOT the
  // published base / real deploy origin): publishLibrary groups annotations by `targetSource(h) ===
  // ${baseUrl}{slug}/canvas/{id}` (site.ts), so a mismatched base silently drops EVERY live-source
  // annotation (exposed by maps — only the live source carries them). This base sets IRIs/identifiers
  // only; the in-memory tree is read by relative path. (Decoupling these two bases fixed live notes —
  // they were equal-by-coincidence until the published base moved to the real origin.)
  const { publishLibrary } = await import("./live-publish.js");
  const shown = publicLibrary(working.library, working.getLog); // the author sees here what visitors will see
  await publishLibrary(fs, shown.library, shown.getLog, { baseUrl: WORKING_IRI_BASE, getAsset: working.getAsset, getThumbnail: working.getThumbnail });
  return { fs, slugs: new Set(working.library.exhibits.map((e) => e.slug)), store: working.store };
}

export const HOME: HomeLibrary = { tree: `${import.meta.env.BASE_URL}published`, base: BASE, readLiveTree };
