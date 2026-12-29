// The per-exhibit annotation-SESSION state machine (the DOMINO cut out of App.svelte). Owns the
// reactive lifecycle cluster for the exhibit currently open in the editor:
//   session    — the live AnnotationSession (the WADM log the canvas + form read/write)
//   annDir     — its OPFS annotations directory (null for a template playground / no-OPFS browser)
//   storeReady — annDir !== null (an object can only be added when its bytes can persist)
//   dirty      — unsaved-to-OPFS edits pending (drives the debounced autosave)
// plus the autosave lifecycle (save / scheduleSave) that reads exactly this cluster, and — the reason
// this cut exists (fix #3) — an ATOMIC `open` transition: it runs ALL the slow async work (flush the
// outgoing exhibit, resolve assets, load/seed the incoming log) into locals FIRST, then applies the
// session/annDir/storeReady swap in ONE synchronous batch, so a subscriber never renders a half-opened
// exhibit (the old inline openExhibit interleaved 7 mutations across 2 awaits — partial states visible).
//
// A `.svelte.ts` rune module (cf. library-meta.svelte.ts / binding-store.svelte.ts): the $state
// container is never reassigned, so getters stay live across the module boundary. The editor CURSOR
// (selected / editing / creating / currentObjectId / rev) stays in App — it is `bind:`-bound on the
// Canvas and mutated per-keystroke, where moving it behind a getter would break two-way binding.
import { AnnotationSession, readShapesWith, type AnnotationRecord, type FsDirectory, type ClientId, type CorruptAnnotationPage } from "@render/core";
import { outlineOf } from "@render/core/shapes";
import { openExhibitAnnotationsDir } from "./store.js";
import { openLibraryId } from "./open-library.js";
import { parkNotes, parkedNotes, unparkNotes } from "./parked-notes.js";
import { enqueueSave, mayPersist } from "./save-queue.svelte.js";
import { loadNotes } from "./stored-notes.js";

readShapesWith(outlineOf); // a note from a file can come at any time

export interface ExhibitSessionDeps {
  baseUrl: string;
  /** The live editor identity (reactive — read per call). */
  author: () => ClientId;
  /** Is this slug a bundled EXAMPLE (a playground — annotations never persist)? */
  isTemplate: (slug: string) => boolean;
  /** The notes that a bundled example comes with, by slug (seededFor). Asked for examples only. */
  seedFor: (slug: string) => (() => Promise<AnnotationSession>) | null;
  /** The notes of this exhibit were stored and differ from what the bound copy holds. */
  markExhibitDirty: (slug: string) => void;
  /** Mirror the library to a bound folder, if that folder is behind. */
  autosaveToFolder: () => void;
  /** Mark the bound location behind (binding chip) on every edit. */
  touchBinding: () => void;
  /** A torn/corrupt annotation store was detected on open (Issue 19): some history pages the index
   *  referenced could not be read. Surface it to the user; the open path keeps whatever survived and
   *  will NOT seed-fresh-over the store. Optional — a host that doesn't wire it just skips the toast. */
  onLoadCorruption?: (slug: string, corrupt: CorruptAnnotationPage[]) => void;
}

/** What `open` needs from the incoming exhibit, plus the side-effects App still owns (asset resolve +
 *  the post-swap view routing) so the WHOLE transition lands atomically from a subscriber's view. */
export interface OpenRequest {
  slug: string;
  /** The exhibit's items, so that a note at the address of a website shows on its item. */
  objects?: readonly { id: string }[];
  /** Resolve the incoming exhibit's EAGER assets (the grid/rail thumb blob URLs) BEFORE the swap, so the
   *  overview paints resolved plates. The current object's canvas MASTER is minted separately, on-demand
   *  (App's `assets` store — masters-on-demand, Phase 1.2). App owns that store + the editor cursor; this
   *  returns when ready. (The cursor — currentObjectId/selected/… — is set by App, not threaded here.) */
  resolveAssets: () => Promise<void>;
}

export function createExhibitSession(deps: ExhibitSessionDeps) {
  const s = $state<{ session: AnnotationSession; storeReady: boolean; dirty: boolean }>({
    // deps.author is passed as a THUNK (Archie-7e5b S4): stamps resolve the CURRENT author at action
    // time, so a mid-session rename reaches the very next edit without reopening the exhibit.
    session: new AnnotationSession(deps.author),
    storeReady: false,
    dirty: false,
  });
  // annDir + saveTimer are NOT reactive (no template reads them) — plain module-local mutable state.
  let annDir: FsDirectory | null = null;
  let openSlug: string | null | undefined; // the exhibit `session` belongs to; see the getter
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const unparked = new Set<string>(); // left with notes that could be neither stored nor parked: to open one does not bring those back
  let running = 0; // saves started and not finished
  let opens = 0; // every open gets a number, and only the newest may take effect
  let stored = new Set<AnnotationRecord>(); // the versions known to be in annDir. Not by `rev`: a turned picture changes places in versions that are stored (ADR-0033)

  const unstored = () => s.session.entries.filter((r) => !stored.has(r));

  /** Persist the current exhibit's log to OPFS (queued; serialized per-exhibit). Gated on a bound,
   *  non-template exhibit. Every way out of an exhibit comes through here, so with nothing new it writes
   *  nothing and does not call the bound copy behind. It asks the revisions, not `dirty`, which
   *  no one sets for every edit. The folder is offered a write in any
   *  case, because an earlier one can have failed. Clears `dirty` when all of it is stored. */
  async function save(currentSlug: string): Promise<void> {
    if (!annDir || deps.isTemplate(currentSlug)) return; // examples are playgrounds — notes aren't saved
    if (unstored().length > 0) {
      const dir = annDir, sess = s.session, log = sess.entries;
      running += 1;
      // All of it in the job, because Try again runs only the job, also when another exhibit is open by then.
      const ok = await enqueueSave(`ann:${currentSlug}`, "Notes", async () => {
        if (sess === s.session && log.every((r) => stored.has(r))) return; // the store had them since (`isStoredAnyway`)
        await sess.save(dir, { baseUrl: deps.baseUrl });
        if (sess === s.session) stored = new Set(log);
        unparkNotes(currentSlug, new Set(log.map((r) => r.rev)));
        deps.markExhibitDirty(currentSlug);
      });
      running -= 1;
      if (!ok) { if (mayPersist()) parkUnstored(); return; } // the page can go before the next try
    }
    s.dirty = unstored().length > 0; // an edit can come while its save runs
    deps.autosaveToFolder();
  }
  /** A save failed. Read what the store has, because it can have these notes all the same: a change that was taken back
   *  leaves the store as it was. True: it has all of them, and nothing has to be written. */
  async function isStoredAnyway(currentSlug: string): Promise<boolean> {
    const dir = annDir, sess = s.session, log = sess.entries;
    if (!dir || openSlug !== currentSlug) return false;
    const has = new Map((await AnnotationSession.load(dir, deps.author)).entries.map((r) => [r.rev, JSON.stringify(r.target)]));
    if (sess !== s.session || !log.every((r) => has.get(r.rev) === JSON.stringify(r.target))) return false;
    stored = new Set(log);
    unparkNotes(currentSlug, new Set(log.map((r) => r.rev)));
    s.dirty = unstored().length > 0;
    return true;
  }
  /** Debounced autosave (800ms). Touches the binding regardless; only schedules a write when bound to OPFS. */
  function scheduleSave(currentSlug: string) {
    deps.touchBinding();
    if (!annDir) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = undefined; void save(currentSlug); }, 800);
  }
  /** Cancel any pending debounced write (before a swap / destructive replace). */
  function cancelPendingSave() { clearTimeout(saveTimer); saveTimer = undefined; }
  /** Park what is not stored yet, at once, because the page may be closing (parked-notes.ts says why).
   *  It writes nothing to the store: a write from a dying page can stop half-way, or replace something
   *  newer. If the page lives, the autosave runs as planned and lets the parked notes go. Asks the timer
   *  and the running saves, not `dirty`, for the reason given at `save`. Takes no slug: App's current
   *  exhibit can already be the next one while this session still holds the last. */
  function parkPending(): void {
    if (saveTimer === undefined && running === 0) return;
    if (!mayPersist()) return; // a read-only tab's edits are refused on purpose; this would bring them back
    parkUnstored();
  }
  /** Park every revision that is not in the store, whatever this tab may do: for the moment when the writer
   *  role moves. A tab that lost the role parks what it had not saved. A read-only tab parks its notes before
   *  it reloads to take the role, because taking over means that they are wanted. False: some could not be. */
  function parkUnstored(): boolean {
    return !annDir || !openSlug || parkNotes(openSlug, unstored());
  }

  /** Neither store takes these notes: let the browser ask the author before the page goes. Also in a tab that lost the
   *  writer role: what it has not stored was written while it could write. A tab that only reads makes no notes. */
  function askIfLost(e: Event): void {
    if (annDir && openSlug && !parkNotes(openSlug, unstored())) e.preventDefault();
  }

  function forgetCurrent() { cancelPendingSave(); annDir = null; openSlug = null; s.storeReady = false; }

  return {
    // — reactive reads (live getters) —
    get session(): AnnotationSession { return s.session; },
    /** The exhibit `session` belongs to: undefined before the first open, null once it was forgotten. App's
     *  current exhibit moves before the swap, so it can name one whose session is not here yet. */
    get openSlug(): string | null | undefined { return openSlug; },
    /** Opening `slug` shows all its notes, also those that the store refused. */
    keptNotes: (slug: string): boolean => !unparked.has(slug),
    get storeReady(): boolean { return s.storeReady; },
    get dirty(): boolean { return s.dirty; },

    save, isStoredAnyway, scheduleSave, cancelPendingSave, parkPending, parkUnstored,

    /** Mark unsaved (an edit happened) — the bump() path. */
    markDirty() { s.dirty = true; },

    /** Forget the open exhibit's OPFS binding WITHOUT saving — for when that exhibit was just DELETED, or its library replaced. Nulls
     *  annDir + storeReady so the NEXT open()'s outgoing-flush (`save(prevSlug)`) no-ops instead of
     *  resurrecting the just-cleared annotation dir on disk (Archie-79be). The session is left as-is; the
     *  next open() swaps it. Mirrors the swap's invariant (annDir and storeReady move together). */
    forgetCurrent,

    /**
     * ATOMIC open transition (fix #3). Flushes the OUTGOING exhibit, then does ALL the slow async work
     * (asset resolve + log load/seed) into LOCALS, and only then applies the session/annDir/storeReady
     * swap in one synchronous batch — no `await` sits between the related state writes, so subscribers
     * never observe a half-opened exhibit. `prevSlug` is flushed under the OLD annDir before the swap.
     * False: a later open, or another library, took its place, and this one changed nothing. Or the notes of an
     * example did not load. Then no notes are open: "Keep a copy" must not take those of the exhibit before it.
     */
    async open(prevSlug: string, req: OpenRequest): Promise<boolean> {
      // 1) Flush the outgoing exhibit against the CURRENT session/dir (Archie-788e) before anything moves.
      const library = openLibraryId(), turn = ++opens;
      cancelPendingSave();
      await save(prevSlug);
      // That save can fail, and this session is about to go.
      if (mayPersist() && !parkUnstored() && openSlug) unparked.add(openSlug);
      // 2) Resolve the incoming exhibit's eager thumbs (App owns the assets store; awaited so the overview
      //    paints resolved plates — the current object's master is minted on-demand, separately).
      await req.resolveAssets();
      // 3) Compute the incoming session + dir into LOCALS — all awaits happen here, BEFORE any state write.
      let nextDir: FsDirectory | null = null;
      let nextSession: AnnotationSession, nextStored: Set<AnnotationRecord> | undefined, loaded = true;
      if (deps.isTemplate(req.slug)) {
        // Example = playground: in-memory only — never touch OPFS, always seed fresh (no leak from a
        // prior session's persisted notes).
        const seeded = await deps.seedFor(req.slug)?.().catch((e: unknown) => {
          loaded = false;
          console.error("The notes of an example didn't load:", e); // the page says it: missing-part.svelte.ts
        });
        nextSession = seeded ?? new AnnotationSession(deps.author);
      } else {
        nextDir = await openExhibitAnnotationsDir(req.slug);
        nextSession = nextDir ? await loadNotes(nextDir, deps.author, req.slug, req.objects) : new AnnotationSession(deps.author);
        // Torn store (Issue 19): keep whatever pages survived, and say so. Otherwise the exhibit would only
        // look as if it had fewer notes.
        if (nextSession.loadCorruption.length > 0) deps.onLoadCorruption?.(req.slug, nextSession.loadCorruption);
        else if (nextDir && mayPersist()) {
          // What an earlier visit could not store. Without it here, the next save would drop it for good.
          const parked = parkedNotes(req.slug, req.objects);
          nextStored = new Set(nextSession.entries);
          if (parked.length > 0) nextSession.importChanges(parked);
        }
      }
      if (openLibraryId() !== library || turn !== opens) return false;
      // 4) THE SWAP — one synchronous batch, no await between writes. annDir (non-reactive) + the
      //    reactive session/storeReady flip together; a render in between is impossible.
      annDir = nextDir;
      openSlug = req.slug;
      s.session = nextSession;
      stored = nextStored ?? new Set(nextSession.entries);
      s.storeReady = nextDir !== null;
      s.dirty = unstored().length > 0;
      if (s.dirty) scheduleSave(req.slug);
      // Here, because App's own listener must run before it: that one takes the text that is still in a field.
      // To add the same function again does nothing.
      globalThis.addEventListener?.("beforeunload", askIfLost);
      return loaded;
    },
  };
}
