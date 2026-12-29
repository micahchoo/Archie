// The RESIDENT working store's mount point (Archie-623e Phase 2 — the flip). ONE accessor both store.ts
// (metadata: library.json, annotations, structure, pending-notes) and asset-store.ts (binary assets) open
// through, so the store lives in ONE place per platform:
//
//   • Web  — OPFS, unchanged. `FsaFilesystem` over `navigator.storage.getDirectory()`; the project is the
//            `{PROJECT}` subdir, exactly as before the flip (byte-identical — see store.ts history).
//   • Desktop (Tauri) — a NATIVE FOLDER on disk at `defaultLibraryRoot()` ({appDataDir}/library), authored
//            in place via `TauriFilesystem` with atomic temp-then-rename (.claude/rules/tauri-fs-seam.md).
//            No storage quota, no WebKitGTK eviction (freecut finding #2). The folder root IS the project
//            (no subdir) — the honest folder-canonical layout.
//
// On the FIRST desktop access this runs the one-time OPFS→folder migration (opfs-to-folder.ts): a shipped
// OPFS-canonical desktop user already has a real library, so it is COPIED into the folder (never moved,
// marker LAST, OPFS retained across the release — CANON kill criteria). The copy is memoized per process
// so every later opener short-circuits. ABORT-not-skip: a migration throw PROPAGATES — boot must surface it
// rather than author onto a half-migrated tree (see the a09d plan note).
//
// Web is byte-identical: nothing here runs off the `isTauri()` false branch that the pre-flip store.ts
// didn't already do, and the store's Tauri fs access stays in tauri-fs.ts.

import { FsaFilesystem, MemoryFilesystem, openLibraryDir, type Filesystem, type FsDirectory } from "@render/core";
import { isTauri, defaultLibraryRoot, makeTauriFilesystem } from "./tauri-fs.js";
import { PROJECT, type OpfsRoot } from "./opfs-project.js";
import { migrateOpfsToFolder } from "./opfs-to-folder.js";
import { createGenerationGuard } from "./generation-guard.js";
import { assertSameLibrary, libraryIsKnown, openLibraryId } from "./open-library.js";
import { safeGet, safeSet } from "./persisted.js";
import { writerDir } from "./writer-only-fs.js";

const HAD_STORE_KEY = "archie.hadStore.v1";
/** In a private window: this page's own store, in memory. All of Studio then works, until the page closes. */
let inMemory: Filesystem | null = null;
export const STORE_REFUSED = "This browser does not let Archie store anything on this site, so Archie did not open your library. A library that is stored here is still there. In the settings of the browser, let this site store data. Then reload.";

/** Can Archie keep anything here? Asks the browser itself, once, at the start. With false, the page works in memory, so
 *  that must never be the answer for a store that is there and fails: its library would look empty. */
export async function findStore(): Promise<boolean> {
  inMemory = null;
  if (isTauri() || !(await isRefused())) return true;
  inMemory = new MemoryFilesystem();
  return false;
}

async function isRefused(): Promise<boolean> {
  const storage = (navigator as Navigator & { storage?: OpfsRoot & Partial<StorageManager> }).storage;
  if (!storage?.getDirectory) return true;
  try {
    await storage.getDirectory();
    safeSet(HAD_STORE_KEY, "yes");
    return false;
  } catch (e) {
    // Firefox and WebKit give these in a private window. A broken store can give the second one too, so what was here
    // before decides: the answer of an earlier start, and else the space in use, which a private window starts without.
    if (!["SecurityError", "UnknownError"].includes((e as Error | null)?.name ?? "")) return false;
    const before = safeGet(HAD_STORE_KEY);
    if (before !== null) return before === "no";
    const space = await storage.estimate?.().catch(() => null);
    return space?.usage === 0 && safeSet(HAD_STORE_KEY, "no"); // refused too: all storage is blocked, which can hide a library
  }
}

/** False where the browser cannot hold a file for a moment either. */
export const canStage = (): boolean => inMemory === null;

/** The OPFS root as a Filesystem, or null where OPFS is unavailable (non-browser/headless). */
async function opfsRootFs(): Promise<Filesystem | null> {
  const storage = (navigator as Navigator & { storage?: OpfsRoot }).storage;
  if (inMemory) return inMemory;
  if (!storage?.getDirectory) return null;
  return new FsaFilesystem(await storage.getDirectory());
}

/**
 * The OPFS PROJECT dir wrapped as a Filesystem whose ROOT is the project's contents (library.json,
 * exhibits/, assets/…) — the migration SOURCE. Null when there is no prior OPFS project (a fresh
 * desktop install with no shipped-OPFS predecessor → nothing to migrate). Reads OPFS even under Tauri:
 * the desktop app shipped OPFS-canonical, so an existing user's library lives here (plan §1.2).
 */
async function opfsProjectSource(): Promise<Filesystem | null> {
  const storage = (navigator as Navigator & { storage?: OpfsRoot }).storage;
  if (!storage?.getDirectory) return null;
  try {
    const root = await storage.getDirectory();
    return new FsaFilesystem(await root.getDirectoryHandle(PROJECT, { create: false }));
  } catch {
    return null; // no prior OPFS project (NotFoundError) — nothing to migrate
  }
}

/** Memoized once-per-process desktop mount: build the folder fs, run the copy-migration once, return it. */
let desktopReady: Promise<Filesystem> | null = null;

async function desktopResidentFs(): Promise<Filesystem> {
  return (desktopReady ??= (async () => {
    const folder = await makeTauriFilesystem(await defaultLibraryRoot());
    // COPY OPFS→folder once (marker LAST). ABORT-not-skip: if this throws we do NOT hand back a
    // half-migrated folder — the rejection propagates so boot surfaces it instead of authoring onto a
    // torn tree. The memo caches the REJECTED promise too, so a failed migration doesn't silently retry
    // mid-session as "ok"; a fresh process (relaunch) re-runs it idempotently (partials overwritten).
    await migrateOpfsToFolder(await opfsProjectSource(), folder);
    await generationGuard.adoptBaseline(folder); // Phase 5b: adopt/stamp the generation baseline for this session
    return folder;
  })());
}

// --- Phase 5b: resident-folder generation-token guard (defense-in-depth, ISSUES.md Issue 25 row c) ---
// The single-instance plugin (merged) already stops a SECOND Archie window. This is the belt-and-braces
// for the OTHER out-of-band writer: a sync tool (Dropbox/Syncthing over $APPDATA/$HOME) that touches the
// resident folder DURING a session. Uses the shared generation-guard protocol (generation-guard.ts):
// Archie stamps the folder, and before a working-store commit re-reads it — a mismatch means something
// else wrote, so refuse rather than blind-overwrite Archie's (now stale) copy over the external change.
// The baseline is ADOPTED at mount (the first commit can be incremental, so the pre-existing tree is
// trusted from commit #1 — the resident half of the baseline decision documented in generation-guard.ts).
// isTauri-gated; on WEB it is a pure no-op (OPFS is serialized across tabs by navigator.locks — there is
// no cross-process writer).

/** The session generation guard (baseline adopted at mount, restamped after each successful commit). */
const generationGuard = createGenerationGuard();

/** True iff the resident folder's on-disk token no longer matches the one Archie last wrote — an
 *  out-of-band writer touched the folder this session. Web / no baseline / no store → false (opts out). */
export async function residentExternallyChanged(): Promise<boolean> {
  if (!isTauri()) return false;
  const fs = await residentRootFs();
  if (!fs) return false;
  return generationGuard.verify(fs);
}

/** Re-stamp the resident folder with a fresh token after a SUCCESSFUL write + adopt it (Archie has
 *  reclaimed the folder), so the next commit's check passes. Web: no-op. */
export async function restampResident(): Promise<void> {
  if (!isTauri()) return;
  const fs = await residentRootFs();
  if (!fs) return;
  await generationGuard.restamp(fs);
}

/**
 * The resident working store's ROOT filesystem — the native folder on desktop (migrated once), else the
 * OPFS root. Null only where neither exists (headless / no-OPFS web). The object-id migration engine
 * (migrateLibraryObjectIds) roots off this; see `residentProjectAtRoot`. In a tab without the writer role,
 * every write and delete through it throws ReadOnlyTabError.
 */
export async function residentRootFs(): Promise<Filesystem | null> {
  const fs = isTauri() ? await desktopResidentFs() : await opfsRootFs();
  return fs && { root: async () => writerDir(await fs.root()) };
}

/** True when the resident root fs IS the project (desktop folder-canonical), so the id-migration engine
 *  and the openers descend NO `{PROJECT}` subdir. Web/OPFS keeps the subdir (false). */
export function residentProjectAtRoot(): boolean {
  return isTauri();
}

/**
 * The directory that everything of Studio's store is in: the folder root itself on desktop (folder-canonical),
 * the `{PROJECT}` subdir on OPFS. Null where no store exists (no OPFS / not yet mounted). `create` applies only
 * to the web subdir open (the desktop root always exists). For the library itself use `residentProjectDir`.
 */
export async function residentStoreRoot(create = true): Promise<FsDirectory | null> {
  const fs = await residentRootFs();
  if (!fs) return null;
  const root = await fs.root();
  return residentProjectAtRoot() ? root : root.getDirectory(PROJECT, { create });
}

interface LibraryWatch {
  /** This page has found its library, and has not read it yet. */
  opened(): void;
  /** Runs before each file of the open library lands or goes, and the change waits for it. `isContent`: the file holds
   *  what the author made, and not a picture that the list names, or something of Studio's own. */
  beforeChange(isContent: boolean): Promise<void>;
}
let watch: LibraryWatch | null = null;
export function watchLibrary(by: LibraryWatch): void { watch = by; }
const CONTENT = /^(?:library\.json$|(?:exhibits\/[^/]+\/)?(?:annotations|structure)(?:\/|$))/;
// What Studio stores of itself, with no change to the person's work, is no reason to write their linked folder: it would
// take the folder from another computer that is working in it. Such a write gets the same care, but is no content.
let isOwnWrite = false;
/** For a start, before anybody can edit: all that `write` stores is Studio's own, such as the examples of a new version. */
export async function asNoEdit<T>(write: () => Promise<T>): Promise<T> {
  isOwnWrite = true;
  try { return await write(); } finally { isOwnWrite = false; }
}
const ownWriters = new WeakMap<FsDirectory, () => FsDirectory>();
/** `dir` of the library, for a write of Studio's own while the person may be working. */
export const noEditDir = (dir: FsDirectory): FsDirectory => ownWriters.get(dir)?.() ?? dir;

function libraryDir(dir: FsDirectory, path = "", isOwn = false): FsDirectory {
  // The names with a dot are Archie's notes about the library. One of them is what the watch itself writes.
  const asked = (name: string): Promise<void> | undefined => (name.startsWith(".") ? undefined : watch?.beforeChange(!isOwn && !isOwnWrite && CONTENT.test(path + name)));
  const watched: FsDirectory = {
    entries: () => dir.entries(),
    getDirectory: async (name, opts) => libraryDir(await dir.getDirectory(name, opts), `${path}${name}/`, isOwn),
    getFile: async (name, opts) => {
      const file = await dir.getFile(name, opts);
      return { ...file, writable: async () => {
        const w = await file.writable();
        return { write: (data) => w.write(data), close: async () => { await asked(name); await w.close(); } };
      } };
    },
    remove: async (name) => { await asked(name); await dir.remove(name); },
  };
  ownWriters.set(watched, () => libraryDir(dir, path, true));
  return watched;
}

let kept: { store: string; dir: FsDirectory } | null = null;

/**
 * The directory of the library that this page has open, which both store.ts and asset-store.ts author into:
 * the store root, or the directory in it that a replace made (@render/core library-dir.ts). Null as for
 * `residentStoreRoot`.
 *
 * With `create`, for a write, it looks at the marker first, and throws when another tab has opened another
 * library since. Without, it does not look again: an export reads each image through here, and a look costs
 * two trips to the store. The old library may then be gone while it is read, so what must be complete calls
 * `assertLibraryStays` after its last read.
 */
export async function residentProjectDir(create = true): Promise<FsDirectory | null> {
  if (!create && libraryIsKnown()) {
    const id = openLibraryId();
    if (id === null) { const root = await residentStoreRoot(false); return root && libraryDir(root); }
    if (kept?.store === id) return kept.dir;
  }
  const root = await residentStoreRoot(create);
  if (!root) return null;
  const { dir: found, store } = await openLibraryDir(root), isFirst = !libraryIsKnown();
  assertSameLibrary(store);
  if (isFirst) watch?.opened();
  const dir = libraryDir(found);
  kept = store === null ? null : { store, dir };
  return dir;
}

/** Throws when another library is stored now. The change comes before the old library is removed, so when
 *  this passes, everything that was read before it was there to be read. */
export async function assertLibraryStays(): Promise<void> {
  const root = await residentStoreRoot();
  if (root) assertSameLibrary((await openLibraryDir(root)).store);
}

/**
 * The waveform-peaks CACHE dir for one exhibit (Archie-623e Phase 4, answer #3). Peaks are REGENERABLE,
 * Studio-only, never published — so on the DESKTOP folder they live in a HIDDEN `.archie-cache/peaks/{slug}`
 * dotdir, keeping the user-visible library folder clean; on WEB they stay in the exhibit's `assets-peaks/`
 * (OPFS is already hidden, so the pre-flip location is preserved byte-identically). Null where no store
 * exists. The platform branch lives HERE (resident-store owns platform selection), not in asset-store.
 */
export async function residentPeaksDir(slug: string, create: boolean): Promise<FsDirectory | null> {
  const project = await residentProjectDir(create);
  if (!project) return null;
  if (isTauri()) {
    const cache = await project.getDirectory(".archie-cache", { create });
    const peaks = await cache.getDirectory("peaks", { create });
    return peaks.getDirectory(slug, { create });
  }
  const exhibits = await project.getDirectory("exhibits", { create });
  const ex = await exhibits.getDirectory(slug, { create });
  return ex.getDirectory("assets-peaks", { create });
}
