// What a start reads from the working store, and what it may change there. App.svelte settles the tab's
// role first (writer-lock.svelte.ts). Only the writing tab migrates, replaces stale examples or stores
// the defaults: another tab may be writing, and a second writer would undo its work.
import { isBundledExample, LostLibraryError, NotAnArchieLibraryError } from "@render/core";
import { loadLastBinding, loadRecents, saveLastBinding } from "./binding.js";
import { adoptOldHome, forgetOtherSites, openLibrarySiteId } from "./deploy/remembered.js";
import { forgetFolderBinding } from "./folder-backend.js";
import { openLibraryId } from "./open-library.js";
import { parkedLibrary } from "./parked-library.js";
import { returnDrafts } from "./typing-draft.svelte.js";
import { mayPersist } from "./save-queue.svelte.js";
import { DamagedListError, exhibitHasAnnotations, loadLibraryMeta, migrateResidentStoreIds, setListAside, type ExhibitMeta, type LibraryMeta } from "./store.js";
import { isTauri } from "./tauri-fs.js";

export interface BootLibraryDeps {
  /** The bundled example exhibits. */
  defaults: readonly ExhibitMeta[];
  /** Show this library. */
  install: (meta: LibraryMeta) => void;
  /** Store the library on screen. */
  persist: () => Promise<unknown>;
}

/** The list of exhibits cannot be read. StartupFailure.svelte shows this and the ways on. */
export interface DamagedList {
  /** It is enough by itself: that screen can fail to load. */
  message: string;
  /** What the damaged file holds. Null: there is no file. */
  bytes: ArrayBuffer | null;
  /** False in a tab that may not write. */
  mayStartNew: boolean;
  /** The folder or file that the library was saved to. It has a list of its own, so it is the best way back. */
  savedTo: { kind: "folder" | "file"; name: string } | null;
  /** Why the new list that the person asked for was not started. */
  problem?: string;
}

const NEW_LIST_KEY = "archie.startNewList";
/** The person agreed to a new list. The next start of this tab makes it: only a start has the writer role, and it
 *  looks at the old list once more first. Reload after this. */
export function startNewList(): void { sessionStorage.setItem(NEW_LIST_KEY, "1"); }
function newListWanted(): boolean {
  try {
    const wanted = sessionStorage.getItem(NEW_LIST_KEY) !== null;
    sessionStorage.removeItem(NEW_LIST_KEY);
    return wanted;
  } catch { return false; } // storage denied, and then nobody could ask for it
}

/** The folder or file that the stored library is linked to. */
function linkOfLibrary(): DamagedList["savedTo"] {
  const { kind, name, library } = loadLastBinding();
  return kind !== "unbound" && name !== undefined && (library ?? null) === openLibraryId() ? { kind, name } : null;
}
/** A new list must not be saved over the copy of the old library. “Recent libraries” still opens that copy. */
function endLink(): void {
  const { handleKey } = loadLastBinding();
  saveLastBinding({ kind: "unbound" });
  if (handleKey && !loadRecents().some((r) => r.id === handleKey)) void forgetFolderBinding(handleKey).catch(() => {});
}

/** While another tab saves the list, Chromium can say for a moment that it is not there. */
const LOOK_AGAIN_MS = [50, 100, 150, 200];

/** A bundled example is stale when its media or its seed content changed. */
const isStale = (d: ExhibitMeta, p: ExhibitMeta): boolean =>
  p.objects.length !== d.objects.length || p.objects[0]?.source !== d.objects[0]?.source
  || p.seedVersion !== d.seedVersion;

/** The stored library with its ids up to date, null before the first one, or why there is none to show. `waits`: how
 *  long to wait before each new look at a list that is not there, or that cannot be read. */
async function openStored([wait, ...waits]: readonly number[]): Promise<LibraryMeta | DamagedListError | string | null> {
  // ADR-0026 trigger 1 (studio-open): object ids move to the composed global scheme BEFORE anything reads
  // them. The engine is idempotent and never throws for a corrupt page, so a throw is a real write or read
  // failure. A torn migration leaves the marker absent, so the next start runs it again.
  try {
    await migrateResidentStoreIds(undefined, !mayPersist());
  } catch (e) {
    if (e instanceof NotAnArchieLibraryError || e instanceof LostLibraryError) return e.message; // a newer Archie stored it, or it cannot be found
    // Without the role: another tab took it in the middle. It runs the migration again; this one only reads.
    if (mayPersist()) {
      console.error("[migrate] object-id migration failed — refusing to boot the session", e);
      return "Couldn't prepare your library for this version of Archie. Your work is safe and untouched — reload to try again. Your previous version is preserved either way (a pre-migration snapshot, or the retained desktop copy).";
    }
  }
  try {
    return await loadLibraryMeta();
  } catch (e) {
    if (e instanceof LostLibraryError) return e.message;
    if (wait !== undefined) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      return openStored(waits); // from the start: without its list, the migration did nothing
    }
    if (e instanceof DamagedListError) return e;
    console.error("[store] library.json could not be read — refusing to boot the session", e);
    return "Couldn't read your library, so Archie hasn't opened it. Nothing was changed. Reload to try again."; // booting on defaults would persist them over a library that is still there
  }
}

/** Load the stored library and bring it up to date. Resolves to null, or to what to tell the author when it
 *  could not be opened. Then nothing was installed, and the session must not start: it would write over a
 *  library that it could not read. */
export async function bootLibrary(deps: BootLibraryDeps): Promise<string | DamagedList | null> {
  const wantsNewList = newListWanted();
  const opened = await openStored(LOOK_AGAIN_MS);
  if (typeof opened === "string") return opened;
  let meta = opened instanceof DamagedListError ? null : opened;
  if (opened instanceof DamagedListError) {
    const { bytes, work } = opened, mayStartNew = mayPersist(), savedTo = linkOfLibrary();
    if (work || savedTo) {
      const damaged: DamagedList = {
        message: `Archie can't ${bytes ? "read" : "find"} your list of exhibits, so it did not open your library. Nothing was changed. Your pictures and notes are most likely still stored ${isTauri() ? "in the library folder on this computer. Do not delete that folder." : "in this browser. Do not clear the data of this site or this browser, because that deletes them."}`,
        bytes, mayStartNew, savedTo,
      };
      if (!wantsNewList || !mayStartNew) return damaged;
      try {
        await setListAside();
      } catch (e) {
        console.error("[store] the damaged list could not be set aside", e);
        return { ...damaged, problem: "Archie did not start a new list, because it could not store it. Free some space on this device, then try again." };
      }
    }
  }
  if (!meta) {
    if (mayPersist()) {
      endLink(); // before the save: autosave would write this library over the copy
      forgetOtherSites(); // of a library that was stored here once: this new one was never published
      await deps.persist(); // first run — persist the defaults
    }
    return null;
  }
  if (mayPersist()) adoptOldHome(openLibrarySiteId());

  const parked = mayPersist() ? parkedLibrary() : null;
  if (parked) meta = parked;
  // Words that were in a field when the last page crashed. After what was parked: that can hold them already.
  const typed = mayPersist() ? await returnDrafts(meta) : { meta, stored() {} };
  const returned = typed.meta !== meta;
  meta = typed.meta;

  // Whose an exhibit is comes from its stored seedVersion, never from its slug: an author may choose the
  // name of an example, or have worked in one that Archie no longer bundles.
  let stale = false;
  const examples: ExhibitMeta[] = [];
  for (const d of deps.defaults) {
    const p = meta.exhibits.find((e) => e.slug === d.slug);
    if (p && !isBundledExample(p)) continue; // the author's exhibit holds this slug, so the example gives way
    if (p && !isStale(d, p)) { examples.push(p); continue; }
    // Notes in an example are never stored, so a stale copy with STORED notes was the author's for a time
    // (e.g. `bidar` during its sunset). It is theirs now, and the bundled one gives way.
    if (p && (await exhibitHasAnnotations(d.slug))) continue;
    stale = true; // nothing is cleared: notes that are stored at this address are of an exhibit that the list lost
    examples.push(d);
  }
  const shown = new Set(examples.map((e) => e.slug));
  const rest = meta.exhibits.filter((e) => !shown.has(e.slug));
  const released = rest.some(isBundledExample);
  // Reconcile only the exhibit collection. The loaded record is authoritative for library-level
  // title/summary/rights/metadata; spreading the startup defaults here erased those fields on every boot,
  // including a saved library with zero exhibits.
  deps.install({ ...meta, exhibits: [...examples, ...rest.map(({ seedVersion: _, ...own }) => own)] });
  if ((!stale && !released && !parked && !returned) || !mayPersist()) { typed.stored(); return null; }
  if ((await deps.persist()) !== false) typed.stored();
  return null;
}
