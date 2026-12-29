// The library that Studio holds, as the reader shows it: read, and published into memory. home-library.ts imports this
// file only where Studio has been, because it is larger than a quarter of the app's start code, and no other visitor needs it.
import { FsaFilesystem, MemoryFilesystem, loadWorkingLibrary, publicLibrary, publishLibrary, WORKING_IRI_BASE, WORKING_PROJECT, type FsDirectory, type WorkingLibrary } from "@render/core";
import type { LiveTree } from "@render/reader/library";
import { readWhole } from "./whole-library.js";

type StudioLibrary = { folder: () => Promise<FsDirectory>; read: () => Promise<WorkingLibrary | null> };
function inBrowser(storage: FileSystemDirectoryHandle): StudioLibrary {
  const store = new FsaFilesystem(storage);
  return { folder: async () => (await store.root()).getDirectory(WORKING_PROJECT), read: () => loadWorkingLibrary(store) };
}
async function onDesktop(): Promise<StudioLibrary> {
  const { desktopFolder, readDesktopLibrary } = await import("./desktop-library.js");
  return { folder: desktopFolder, read: readDesktopLibrary };
}

/** The working library as an in-memory published tree. Null when there is none; throws when it cannot be
 *  read. */
export async function readStudioLibrary(storage?: FileSystemDirectoryHandle): Promise<LiveTree | null> {
  const studio = storage ? inBrowser(storage) : await onDesktop();
  return readWhole(studio.folder, async () => treeOf(await studio.read())); // its pictures too: a move takes the files away at its end
}

async function treeOf(working: WorkingLibrary | null): Promise<LiveTree | null> {
  if (!working || working.library.exhibits.length === 0) return null;
  const fs = new MemoryFilesystem({ keepBlobs: true });
  // baseUrl = WORKING_IRI_BASE — the SAME namespace Studio mints its annotation targets against (NOT the
  // published base / real deploy origin): publishLibrary groups annotations by `targetSource(h) ===
  // ${baseUrl}{slug}/canvas/{id}` (site.ts), so a mismatched base silently drops EVERY live-source
  // annotation (exposed by maps — only the live source carries them). This base sets IRIs/identifiers
  // only; the in-memory tree is read by relative path. (Decoupling these two bases fixed live notes —
  // they were equal-by-coincidence until the published base moved to the real origin.)
  const shown = publicLibrary(working.library, working.getLog); // the author sees here what visitors will see
  await publishLibrary(fs, shown.library, shown.getLog, { baseUrl: WORKING_IRI_BASE, getAsset: working.getAsset, getThumbnail: working.getThumbnail });
  return { fs, slugs: new Set(working.library.exhibits.map((e) => e.slug)), store: working.store };
}
