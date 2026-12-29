// What a start reads from the working store, and what it may change there. App.svelte settles the tab's
// role first (writer-lock.svelte.ts). Only the writing tab migrates, replaces stale examples or stores
// the defaults: another tab may be writing, and a second writer would undo its work.
import { isBundledExample, LostLibraryError, NotAnArchieLibraryError } from "@render/core";
import { loadLastBinding, loadRecents, saveLastBinding } from "./binding.js";
import { adoptOldHome, forgetOtherSites, openLibrarySiteId } from "./deploy/remembered.js";
import { forgetFolderBinding } from "./folder-backend.js";
import { noteEmptyStore } from "./had-library.js";
import { openLibraryId } from "./open-library.js";
import { parkedLibrary } from "./parked-library.js";
import { asNoEdit, STORE_REFUSED } from "./resident-store.js";
import { returnDrafts } from "./typing-draft.svelte.js";
import type { ExampleMark, Examples } from "./seed-data.js";
import { mayPersist } from "./save-queue.svelte.js";
import { startPart, StartPartError } from "./missing-part.svelte.js";
import { finishJoin } from "./stopped-join.js";
import { EndingNotHereError, endLater, finishMoves, type EndedMove } from "./stopped-move.js";
import { fetchTurnsEnd, isInTheMiddle } from "./turns-on-demand.js";
import type { DamagedList } from "./damaged-list.js";
import { DamagedListError, exhibitHasAnnotations, loadLibraryMeta, migrateResidentStoreIds, type ExhibitMeta, type LibraryMeta } from "./store.js";

export interface BootLibraryDeps {
  examples: Examples;
  /** Show this library. */
  install: (meta: LibraryMeta) => void;
  /** Store the library on screen. */
  persist: () => Promise<unknown>;
  /** An earlier page stopped in the middle of a move, or of a join. It has ended now, and a linked folder does not know of it. */
  moved?: (end: EndedMove) => void;
}

/** A start could not end a join. StoppedJoin.svelte shows it. */
export interface StoppedJoin { stoppedJoin: true; message: string }

const ANSWER_KEY = "archie.damagedList";
/** What to put in the place of a damaged list: a new one, the last good one, or the one that a closing page left. */
export type ListChoice = "new" | "last" | "parked";
/** The person's answer. The next start acts on it: this page gave up the writer role when it refused, and a start looks
 *  at the old list once more first. Reload after this. */
export function startWith(list: ListChoice): void { sessionStorage.setItem(ANSWER_KEY, list); }
function answer(): string | null {
  try {
    const list = sessionStorage.getItem(ANSWER_KEY);
    sessionStorage.removeItem(ANSWER_KEY);
    return list;
  } catch { return null; } // storage denied, and then nobody could answer
}

/** Another list must not be saved over the copy of the old library. “Recent libraries” still opens that copy. */
export function endLink(): void {
  const { handleKey } = loadLastBinding();
  saveLastBinding({ kind: "unbound" });
  if (handleKey && !loadRecents().some((r) => r.id === handleKey)) void forgetFolderBinding(handleKey).catch(() => {});
}

/** While another tab saves the list, Chromium can say for a moment that it is not there. */
const LOOK_AGAIN_MS = [50, 100, 150, 200];

/** Its own copy is made before the first change, so nothing is lost when the change cannot end. */
export const NO_SPACE = "This device has no space left, so Archie can't open your library now. Your library is safe. Free some space on this device, then reload. Do not clear the data of this site, because that deletes your library.";
export const isFull = (e: unknown): boolean => (e as Error | null)?.name === "QuotaExceededError";

/** A bundled example is stale when its media or its seed content changed. */
const isStale = (d: ExampleMark, p: ExhibitMeta): boolean =>
  p.objects.length !== d.items || p.objects[0]?.source !== d.first
  || p.seedVersion !== d.seedVersion;

/** The stored library with its ids up to date, null before the first one, or why there is none to show. `waits`: how
 *  long to wait before each new look at a list that is not there, or that cannot be read. */
async function openStored([wait, ...waits]: readonly number[]): Promise<LibraryMeta | DamagedListError | string | null> {
  // ADR-0026 trigger 1 (studio-open): object ids move to the composed global scheme BEFORE anything reads
  // them. The engine is idempotent and never throws for a corrupt page, so a throw is a real write or read
  // failure. A torn migration leaves the marker absent, so the next start runs it again.
  try {
    // It changes notes everywhere, so not while a move or a turn is in the middle. The start after its end does it.
    await migrateResidentStoreIds(undefined, !mayPersist() || await isInTheMiddle());
  } catch (e) {
    if ((e as Error | null)?.name === "SecurityError") return STORE_REFUSED;
    if (e instanceof NotAnArchieLibraryError || e instanceof LostLibraryError) return e.message; // a newer Archie stored it, or it cannot be found
    // Without the role: another tab took it in the middle. It runs the migration again; this one only reads.
    if (mayPersist()) {
      if (e instanceof StartPartError) return e.message;
      console.error("[migrate] object-id migration failed — refusing to boot the session", e);
      if (isFull(e)) return NO_SPACE;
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
export async function bootLibrary(deps: BootLibraryDeps): Promise<string | DamagedList | StoppedJoin | null> {
  const wanted = answer();
  // A new list needs the examples. Without them nothing may be set aside yet, and the next start has the answer again.
  if (wanted === "new") {
    try { await startPart(deps.examples.load()); } catch (e) { startWith("new"); return (e as Error).message; }
  }
  // Before anything reads the library: until then it can be half at the old address. When it fails, the record stays for
  // the next start, and `openStored` says what is wrong with the store.
  // The part that ends a turn comes first, because `finish` runs when the library is open already, and because a move that
  // has ended here must reach `moved`.
  let move: EndedMove | null = null;
  try {
    await fetchTurnsEnd();
    move = await finishMoves();
  } catch (e) {
    console.error("[store] a move or a turn could not be ended; the next start tries again", e);
    if (e instanceof EndingNotHereError) return e.message;
    endLater();
  }
  if (move) deps.moved?.(move);
  try {
    const join = await finishJoin();
    if (join) deps.moved?.(join);
  } catch (e) {
    // A session on a half of it would write over what the next start still has to write.
    console.error("[store] a join could not be ended", e);
    if (e instanceof EndingNotHereError) return e.message;
    return { stoppedJoin: true, message: "Archie was adding a library to yours when the page closed, and it couldn't finish it now. Nothing is lost. Free some space on this device, then try again." };
  }
  let opened = await openStored(LOOK_AGAIN_MS);
  if (opened instanceof DamagedListError) {
    let next;
    try {
      next = await (await import("./damaged-list.js")).settle(opened, wanted);
    } catch (e) {
      console.error("[store] the damaged list could not be looked at", e);
      return "Archie can't read your list of exhibits, so it did not open your library. Nothing was changed. Do not clear the data of this site or this browser, because that deletes your pictures and notes. Reload to try again.";
    }
    if (typeof next === "object") return next;
    opened = next === "new" ? null : await openStored([]);
    if (opened instanceof DamagedListError) return opened.message;
  }
  if (typeof opened === "string") return opened;
  let meta = opened;
  if (!meta) {
    let examples;
    try { examples = await startPart(deps.examples.load()); } catch (e) { return (e as Error).message; }
    deps.install({ exhibits: [...examples] });
    if (mayPersist()) {
      if (wanted !== "new") noteEmptyStore();
      endLink(); // before the save: autosave would write this library over the copy
      forgetOtherSites(); // of a library that was stored here once: this new one was never published
      await deps.persist(); // first run — store the examples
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
  let whole: readonly ExhibitMeta[] | undefined;
  const examples: ExhibitMeta[] = [];
  for (const d of deps.examples.marks) {
    const p = meta.exhibits.find((e) => e.slug === d.slug);
    if (p && !isBundledExample(p)) continue; // the author's exhibit holds this slug, so the example gives way
    if (p && !isStale(d, p)) { examples.push(p); continue; }
    // Notes in an example are never stored, so a stale copy with STORED notes was the author's for a time
    // (e.g. `bidar` during its sunset). It is theirs now, and the bundled one gives way.
    if (p && (await exhibitHasAnnotations(d.slug))) continue;
    const now = (whole ??= await deps.examples.load().catch((e: unknown) => { console.warn("[store] the examples did not load; the next start brings them", e); return []; })).find((e) => e.slug === d.slug);
    if (!now) { if (p) examples.push(p); continue; }
    stale = true; // nothing is cleared: notes that are stored at this address are of an exhibit that the list lost
    examples.push(now);
  }
  const shown = new Set(examples.map((e) => e.slug));
  const rest = meta.exhibits.filter((e) => !shown.has(e.slug));
  const released = rest.some(isBundledExample);
  // Reconcile only the exhibit collection. The loaded record is authoritative for library-level
  // title/summary/rights/metadata; spreading the startup defaults here erased those fields on every boot,
  // including a saved library with zero exhibits.
  deps.install({ ...meta, exhibits: [...examples, ...rest.map(({ seedVersion: _, ...own }) => own)] });
  if ((!stale && !released && !parked && !returned) || !mayPersist()) { typed.stored(); return null; }
  // New examples are no work of the person, so a linked folder is not behind for them.
  if ((await (parked || returned ? deps.persist() : asNoEdit(deps.persist))) !== false) typed.stored();
  return null;
}
