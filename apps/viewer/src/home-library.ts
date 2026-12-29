// What Archie's own site gives its reader (HomeLibrary): the tree that the site publishes beside this page, and
// the library that Studio holds: in this browser, or in the desktop app's folder.
import { isNotFound, WORKING_PROJECT } from "@render/core";
import { isTauri } from "@render/core/is-tauri";
import type { HomeLibrary, LiveTree } from "@render/reader/library";
import { BASE } from "./published-base.js";

/** Studio's library, from where Studio keeps it. Null when there is none; throws when it cannot be read. The desktop app
 *  does not look at the web view's storage: a copy from before the folder can still be there. */
async function readLiveTree(): Promise<LiveTree | null> {
  const tree = isTauri() ? await (await import("./studio-library.js")).readStudioLibrary() : await inThisBrowser();
  if (!tree) console.info("Archie: no local working library here — showing published exhibits only");
  return tree;
}

/** Most visitors have no folder of Studio. One look says so, and the code that reads the folder stays on the server. */
async function inThisBrowser(): Promise<LiveTree | null> {
  const storage = await (navigator as Navigator & { storage?: { getDirectory?: () => Promise<FileSystemDirectoryHandle> } }).storage?.getDirectory?.();
  if (!storage) return null; // no OPFS on this browser — published sources only
  try { await storage.getDirectoryHandle(WORKING_PROJECT); } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
  return (await import("./studio-library.js")).readStudioLibrary(storage);
}

export const HOME: HomeLibrary = { tree: `${import.meta.env.BASE_URL}published`, base: BASE, get keptIn() { return isTauri() ? "computer" : "browser"; }, readLiveTree };
