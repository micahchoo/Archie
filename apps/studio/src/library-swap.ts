// Putting a whole other library in the place of the stored one, in one write (@render/core library-dir.ts).
import { holdsLibrary, isLibraryStore, isNotFound, openLibraryDir, pointToLibrary, type FsDirectory } from "@render/core";
import { forgetOtherSites, openLibrarySiteId } from "./deploy/remembered.js";
import { newMirrorToken } from "./mirror-stamp.js";
import { LibraryReplacedError, assertSameLibrary, libraryIsKnown, openLibraryId, openedLibrary } from "./open-library.js";
import { unparkOtherLibraries } from "./parked-notes.js";
import { assertLibraryStays, residentExternallyChanged, residentStoreRoot, restampResident } from "./resident-store.js";
import { LINK_FILE } from "./link-record.js";
import { LAST_LIST, ResidentExternalChangeError, removeWhenFree } from "./store.js";
import { JOINING_FILE, JOIN_MEDIA_FILE } from "./stopped-join.js";
import { DROPPED_FILE, STORING_FILE } from "./asset-store.js";
import { MOVING_FILE } from "./stopped-move.js";
import { TURNING_FILE } from "./turns-on-demand.js";
import { TYPING_FILE } from "./typing-draft.svelte.js";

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
const FIRST_LAYOUT = ["library.json", LAST_LIST, LINK_FILE, "pending-notes.json", "pending-notes.json.corrupt", TYPING_FILE, MOVING_FILE, TURNING_FILE, STORING_FILE, DROPPED_FILE, JOINING_FILE, JOIN_MEDIA_FILE, "annotations", "structure", "exhibits", "pre-migration", ".archie-cache"];
const DAMAGED_COPY = "library.json.corrupt";

/** Remove every library but the stored one: the one it replaced, and any that a page did not finish. Only for
 *  the tab that may write. The notes that were parked for them go too, and the record of where they were
 *  published. A library with a damaged library.json that was set aside stays, because its notes and images
 *  have no other copy. */
export async function removeOldLibraries(): Promise<void> {
  const root = await residentStoreRoot();
  if (!root) return;
  if (!libraryIsKnown()) await assertLibraryStays();
  unparkOtherLibraries();
  forgetOtherSites(openLibrarySiteId());
  const names: string[] = [];
  for await (const entry of root.entries()) names.push(entry.name);
  const own = openLibraryId();
  const old = names.filter((name) => isLibraryStore(name) && name !== own && !unfinished.has(name));
  const first = own === null || names.includes(DAMAGED_COPY) ? [] : FIRST_LAYOUT.filter((name) => names.includes(name));
  if (old.length + first.length === 0) return; // as at most starts: no need to look at the marker again
  const { dir, store } = await openLibraryDir(root);
  assertSameLibrary(store);
  // Whatever the marker says: while the library that it names is not whole, another one may be the only copy.
  if (!(await holdsLibrary(dir)) || await holdsDamagedCopy(dir)) return;
  for (const name of old) if (!(await holdsDamagedCopy(await root.getDirectory(name)))) await removeWhenFree(root, name);
  for (const name of first) await removeWhenFree(root, name);
}

/** Does a library stay only because the open one has a damaged copy? The next start removes it when that copy is gone. */
export async function damagedCopyKeepsAnother(): Promise<boolean> {
  const root = await residentStoreRoot(false);
  if (!root) return false;
  const { dir, store } = await openLibraryDir(root);
  if (!(await holdsDamagedCopy(dir))) return false;
  const others = store === null ? [] : [root];
  for await (const { name } of root.entries()) if (isLibraryStore(name) && name !== store && !unfinished.has(name)) others.push(await root.getDirectory(name));
  for (const other of others) if (await holdsLibrary(other) && !(await holdsDamagedCopy(other))) return true;
  return false;
}

/** Has another tab opened another library over the one that this page shows? */
export const libraryIsGone = (): Promise<boolean> =>
  assertLibraryStays().then(() => false, (e: unknown) => e instanceof LibraryReplacedError);

async function holdsDamagedCopy(dir: FsDirectory): Promise<boolean> {
  try { await dir.getFile(DAMAGED_COPY); return true; } catch (e) { if (isNotFound(e)) return false; throw e; }
}
