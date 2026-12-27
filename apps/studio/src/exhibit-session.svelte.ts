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
import { AnnotationSession, type FsDirectory, type ClientId, type CorruptAnnotationPage } from "@render/core";
import { openExhibitAnnotationsDir } from "./store.js";
import { parkNotes, unparkNotes } from "./parked-notes.js";
import { enqueueSave, mayPersist } from "./save-queue.svelte.js";

export interface ExhibitSessionDeps {
  baseUrl: string;
  /** The live editor identity (reactive — read per call). */
  author: () => ClientId;
  /** Is this slug a bundled EXAMPLE (a playground — annotations never persist)? */
  isTemplate: (slug: string) => boolean;
  /** The per-slug seed factory (seededFor(author, slug)) — null for a user-created exhibit. */
  seedFor: (slug: string) => (() => AnnotationSession) | null;
  /** Mirror a folder-bound Project to disk after an OPFS save (no-op when unbound). `slug` is the
   *  exhibit whose notes just changed — the incremental mirror rewrites only its JSON (spike-0002). */
  autosaveToFolder: (slug: string) => void;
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
  let running = 0; // saves started and not finished
  let editedSlug = ""; // the exhibit of the latest scheduled or running save
  let parked: { slug: string; ticket: string; revs: string[] } | null = null; // what parkPending left
  let storedRevs = new Set<string>(); // the revisions known to be in annDir

  /** Persist the current exhibit's log to OPFS (queued; serialized per-exhibit). Gated on a bound,
   *  non-template exhibit with notes. Clears `dirty` and mirrors to a bound folder on success. */
  async function save(currentSlug: string): Promise<void> {
    if (!(await store(currentSlug))) return;
    s.dirty = false;
    deps.autosaveToFolder(currentSlug);
  }
  /** The browser-storage half of `save`. False when there is nowhere to write or the write failed. */
  async function store(currentSlug: string): Promise<boolean> {
    if (!annDir || deps.isTemplate(currentSlug)) return false; // examples are playgrounds — notes aren't saved
    if (s.session.entries.length > 0) {
      const dir = annDir, sess = s.session, log = sess.entries;
      running += 1;
      editedSlug = currentSlug;
      const ok = await enqueueSave(`ann:${currentSlug}`, "Notes", () => sess.save(dir, { baseUrl: deps.baseUrl }));
      running -= 1;
      if (!ok) return false;
      const nowStored = new Set<string>(log.map((r) => r.rev));
      if (sess === s.session) storedRevs = nowStored;
      if (parked?.slug === currentSlug && parked.revs.every((rev) => nowStored.has(rev))) {
        unparkNotes(currentSlug, parked.ticket);
        parked = null;
      }
    }
    return true;
  }
  /** Debounced autosave (800ms). Touches the binding regardless; only schedules a write when bound to OPFS. */
  function scheduleSave(currentSlug: string) {
    deps.touchBinding();
    if (!annDir) return;
    editedSlug = currentSlug;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = undefined; void save(currentSlug); }, 800);
  }
  /** Cancel any pending debounced write (before a swap / destructive replace). */
  function cancelPendingSave() { clearTimeout(saveTimer); saveTimer = undefined; }
  /** Park what is not stored yet, at once, because the page may be closing (parked-notes.ts says why).
   *  It writes nothing to the store: a write from a dying page can stop half-way, or replace something
   *  newer. If the page lives, the autosave runs as planned and lets the parked notes go. Asks the timer
   *  and the running saves, not `dirty`: a save that ends just after a new edit clears `dirty` with that
   *  edit unwritten. Takes no slug: App's current exhibit can already be the next one while this session
   *  still holds the last. */
  function parkPending(): void {
    if (!annDir || (saveTimer === undefined && running === 0)) return;
    if (!mayPersist()) return; // a read-only tab's edits are refused on purpose; this would bring them back
    const log = s.session.entries;
    const revs = log.filter((r) => !storedRevs.has(r.rev));
    if (revs.length === 0) return;
    const touched = new Set(revs.map((r) => r.logicalId));
    const ticket = parkNotes(editedSlug, log.filter((r) => touched.has(r.logicalId)));
    parked = { slug: editedSlug, ticket, revs: revs.map((r) => r.rev) };
  }

  function forgetCurrent() { cancelPendingSave(); annDir = null; openSlug = null; s.storeReady = false; }

  /** Let the open exhibit go because the whole library is about to be replaced. Its log is stored first:
   *  the save queue runs that write after any save already in flight, so none can land in the new library.
   *  Only the browser store gets it; a folder mirror started here would read the library as it changes.
   *  Returns the way back for a replace that fails: it stores the exhibit's notes again and keeps them
   *  open, so that a write that fails can be tried again. */
  async function releaseForReplace(): Promise<() => Promise<void>> {
    const slug = openSlug;
    cancelPendingSave();
    if (slug) await store(slug);
    const log = s.session.entries;
    const wasStored = annDir !== null;
    forgetCurrent();
    return async () => {
      if (!slug || !wasStored || openSlug) return;
      annDir = await openExhibitAnnotationsDir(slug);
      openSlug = slug;
      s.session = new AnnotationSession(deps.author, log); // a new session writes every page, not only edits
      storedRevs = new Set();
      s.storeReady = annDir !== null;
      s.dirty = true;
      await save(slug);
    };
  }

  return {
    // — reactive reads (live getters) —
    get session(): AnnotationSession { return s.session; },
    /** The exhibit `session` belongs to: undefined before the first open, null once it was forgotten. App's
     *  current exhibit moves before the swap, so it can name one whose session is not here yet. */
    get openSlug(): string | null | undefined { return openSlug; },
    get storeReady(): boolean { return s.storeReady; },
    get dirty(): boolean { return s.dirty; },

    save, scheduleSave, cancelPendingSave, parkPending, releaseForReplace,

    /** Mark unsaved (an edit happened) — the bump() path. */
    markDirty() { s.dirty = true; },

    /** Forget the open exhibit's OPFS binding WITHOUT saving — for when that exhibit was just DELETED. Nulls
     *  annDir + storeReady so the NEXT open()'s outgoing-flush (`save(prevSlug)`) no-ops instead of
     *  resurrecting the just-cleared annotation dir on disk (Archie-79be). The session is left as-is; the
     *  next open() swaps it. Mirrors the swap's invariant (annDir and storeReady move together). */
    forgetCurrent,

    /**
     * ATOMIC open transition (fix #3). Flushes the OUTGOING exhibit, then does ALL the slow async work
     * (asset resolve + log load/seed) into LOCALS, and only then applies the session/annDir/storeReady
     * swap in one synchronous batch — no `await` sits between the related state writes, so subscribers
     * never observe a half-opened exhibit. `prevSlug` is flushed under the OLD annDir before the swap.
     */
    async open(prevSlug: string, req: OpenRequest): Promise<void> {
      // 1) Flush the outgoing exhibit against the CURRENT session/dir (Archie-788e) before anything moves.
      cancelPendingSave();
      await save(prevSlug);
      // 2) Resolve the incoming exhibit's eager thumbs (App owns the assets store; awaited so the overview
      //    paints resolved plates — the current object's master is minted on-demand, separately).
      await req.resolveAssets();
      // 3) Compute the incoming session + dir into LOCALS — all awaits happen here, BEFORE any state write.
      const seed = deps.seedFor(req.slug);
      // deps.author threads through as a thunk (Archie-7e5b S4) — see the boot session above.
      const freshSeed = () => (seed ? seed() : new AnnotationSession(deps.author));
      let nextDir: FsDirectory | null = null;
      let nextSession: AnnotationSession;
      let persistFreshSeed = false;
      if (deps.isTemplate(req.slug)) {
        // Example = playground: in-memory only — never touch OPFS, always seed fresh (no leak from a
        // prior session's persisted notes).
        nextSession = freshSeed();
      } else {
        nextDir = await openExhibitAnnotationsDir(req.slug);
        if (nextDir) {
          const loaded = await AnnotationSession.load(nextDir, deps.author);
          if (loaded.loadCorruption.length > 0) {
            // Torn store (Issue 19): keep whatever pages survived and NEVER seed-fresh-over it — a seed
            // save would rewrite the index without the unreadable pages, orphaning them for good. Surface
            // so the user knows their exhibit is partially unreadable rather than silently "empty".
            deps.onLoadCorruption?.(req.slug, loaded.loadCorruption);
            nextSession = loaded;
          } else if (loaded.notes().length > 0) nextSession = loaded;
          else { nextSession = freshSeed(); persistFreshSeed = true; }
        } else {
          nextSession = freshSeed();
        }
      }
      // 4) THE SWAP — one synchronous batch, no await between writes. annDir (non-reactive) + the
      //    reactive session/storeReady flip together; a render in between is impossible.
      annDir = nextDir;
      openSlug = req.slug;
      s.session = nextSession;
      storedRevs = new Set(persistFreshSeed ? [] : nextSession.entries.map((r) => r.rev));
      s.storeReady = nextDir !== null;
      s.dirty = false;
      // 5) A freshly-seeded NON-template exhibit persists its seed (now that annDir is set) — post-swap,
      //    so the very first save writes against the just-installed dir.
      if (persistFreshSeed) await save(req.slug);
    },
  };
}
