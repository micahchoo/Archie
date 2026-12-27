// Putting a whole other library in the place of the stored one, in one write (@render/core library-dir.ts).
import { isLibraryStore, isNotFound, openLibraryDir, pointToLibrary, type FsDirectory } from "@render/core";
import { newMirrorToken } from "./mirror-stamp.js";
import { LibraryReplacedError, assertSameLibrary, openedLibrary } from "./open-library.js";
import { unparkOtherLibraries } from "./parked-notes.js";
import { residentExternallyChanged, residentProjectDir, residentStoreRoot, restampResident } from "./resident-store.js";
import { ResidentExternalChangeError, removeWhenFree } from "./store.js";

/** A library that is being written beside the stored one. Nothing reads it before `commit`. */
export interface StagedLibrary {
  dir: FsDirectory;
  /** Make it the stored library. When this throws, the stored library is still the old one. */
  commit(): Promise<void>;
  /** Remove it, unless it became the stored library. Never throws: the next start removes what stays. */
  discard(): Promise<void>;
}

const unfinished = new Set<string>(); // being written by this page now

/** Null where this browser has no storage. */
export async function stageLibrary(): Promise<StagedLibrary | null> {
  const root = await residentStoreRoot();
  if (!root) return null;
  const name = `lib-${newMirrorToken()}`;
  unfinished.add(name);
  const dir = await root.getDirectory(name, { create: true });
  const isStored = async () => (await openLibraryDir(root)).store === name;
  return {
    dir,
    async commit() {
      if (await residentExternallyChanged()) throw new ResidentExternalChangeError();
      try {
        await pointToLibrary(root, name);
      } catch (e) {
        if (!(await isStored().catch(() => false))) throw e; // otherwise it failed after the write landed
      }
      openedLibrary(name);
      unfinished.delete(name);
      await restampResident().catch((e: unknown) => console.warn("[store] the library folder could not be stamped", e));
    },
    async discard() {
      unfinished.delete(name);
      try {
        if (!(await isStored())) await removeWhenFree(root, name);
      } catch (e) {
        console.warn(`[store] could not remove the unfinished library "${name}"; the next start tries again`, e);
      }
    },
  };
}

/** What a library in the first layout keeps in the root. Named one by one: on the desktop the root is a
 *  folder that a person can put other files in. */
const FIRST_LAYOUT = ["library.json", "pending-notes.json", "pending-notes.json.corrupt", "annotations", "structure", "exhibits", "pre-migration", ".archie-cache"];
const DAMAGED_COPY = "library.json.corrupt";

/** Remove every library but the stored one: the one it replaced, and any that a page did not finish. Only for
 *  the tab that may write. The notes that were parked for them go too. A library with a damaged library.json
 *  that was set aside stays, because its notes and images have no other copy. */
export async function removeOldLibraries(): Promise<void> {
  const root = await residentStoreRoot();
  if (!root) return;
  const { store } = await openLibraryDir(root);
  assertSameLibrary(store);
  unparkOtherLibraries();
  const names: string[] = [];
  for await (const entry of root.entries()) names.push(entry.name);
  for (const name of names) {
    if (isLibraryStore(name) && name !== store && !unfinished.has(name) && !(await holdsDamagedCopy(await root.getDirectory(name)))) await removeWhenFree(root, name);
  }
  if (store === null || names.includes(DAMAGED_COPY)) return;
  for (const name of FIRST_LAYOUT) if (names.includes(name)) await removeWhenFree(root, name);
}

/** Has another tab opened another library over the one that this page shows? */
export const libraryIsGone = (): Promise<boolean> =>
  residentProjectDir(false).then(() => false, (e: unknown) => e instanceof LibraryReplacedError);

async function holdsDamagedCopy(dir: FsDirectory): Promise<boolean> {
  try { await dir.getFile(DAMAGED_COPY); return true; } catch (e) { if (isNotFound(e)) return false; throw e; }
}
