// The per-exhibit STRUCTURE-log session (Archie-42f3) — the reactive owner of the section rev-log.
// A `.svelte.ts` rune module in the house pattern (exhibit-session.svelte.ts / library-meta.svelte.ts):
// the $state container is never reassigned, so getters stay live across the module boundary; the pure
// logic lives framework-free in structure-reconcile.ts (tested headless) and spine/structure*(-persist).ts.
//
// ENABLED (the DEFAULT since Archie-b0b1): section mutations reconcile into the log (appends), the log
// persists via writeStructure beside the annotation history (`{exhibit}/structure/history/*`), and the
// working Section[] the App patches into library.json becomes the log's projection — library.json keeps
// being written exactly as today (it is the projection's SNAPSHOT; the log is the source).
//
// KILL-SWITCH (archie.structureRevlog = "0") this module is INERT: every entry point returns before
// touching state, storage, or the fs seam — no `structure/` directory is ever created, nothing is read
// or written, and callers fall through to the array-only behavior byte-identically (pinned via the
// injected `enabled: () => false` in structure-session.svelte.test.ts).
import {
  asExhibitId,
  headsByLogicalId,
  hiddenNoteIds,
  readStructureReport,
  writeStructure,
  type AnnotationLog,
  type ClientId,
  type FsDirectory,
  type LogicalId,
  type Section,
  type SectionLog,
} from "@render/core";
import { catchUp, headsNow, reconcileSections, workingStructure, type WorkingStructure } from "./structure-reconcile.js";
import { structureRevlogEnabled } from "./feature-flags.js";
import { noEditDir } from "./resident-store.js";

export interface StructureSessionDeps {
  /** The live editor identity (reactive — read per append), stamped as lastEditor. */
  author: () => ClientId;
  /** The exhibit's OPFS structure dir (store.ts openExhibitStructureDir). Null = no persistence
   *  (OPFS unsupported) — the log still works in memory for the session. */
  openStructDir: (slug: string) => Promise<FsDirectory | null>;
  /** The save queue (save-queue.svelte.ts enqueueSave) — injectable for tests. */
  enqueue: (key: string, label: string, job: () => Promise<void>) => Promise<boolean>;
  /** Is this slug a bundled EXAMPLE (playground)? Template structure never persists — in-memory only,
   *  mirroring the annotation session's isTemplate gate. */
  isTemplate: (slug: string) => boolean;
  /** The flag read — defaults to the real localStorage flag; injectable for tests. */
  enabled?: () => boolean;
}

const EMPTY_LOCALS: ReadonlySet<string> = new Set();
const EMPTY_IDS: ReadonlySet<LogicalId> = new Set();

export function createStructureSession(deps: StructureSessionDeps) {
  const enabled = deps.enabled ?? structureRevlogEnabled;
  // Reactive: per-slug logs (the source the projections derive from). Container never reassigned.
  const s = $state<{ logs: Record<string, SectionLog> }>({ logs: {} });
  // Non-reactive bookkeeping (no template reads these).
  const dirs = new Map<string, FsDirectory | null>();
  const loaded = new Set<string>();
  const loading = new Map<string, Promise<boolean>>();
  // The latest queued write per slug. Save/export flushes this before reading persisted structure; the
  // generation check in the job also prevents a delete from resurrecting a removed directory.
  const pendingWrites = new Map<string, Promise<boolean>>();
  // Slugs whose on-disk store is TORN (readStructureReport reported unreadable pages). Writes are
  // refused for them — an unreadable section would be missing from the log, and the next edit would
  // write it again as a new one over the damaged page (corrupt ≠ empty, rule #2 / the annotation session's Issue 19 posture).
  const corrupt = new Set<string>();
  // Per-slug forget generation (Archie-2a9a). ensureLoaded's job captures the generation at start
  // and abandons its commit if forget() bumped it mid-flight — otherwise deleting an exhibit while
  // its log is still loading would resurrect the stale log in memory AND schedulePersist would
  // recreate the structure/ dir the delete just removed on disk.
  const gens = new Map<string, number>();
  // Per-slug projection memo, keyed by log identity (every reconcile REPLACES the log array).
  const projMemo = new Map<string, { log: SectionLog; ws: WorkingStructure }>();

  function project(slug: string): WorkingStructure | null {
    const log = s.logs[slug]; // reactive read — $derived callers re-run when a reconcile lands
    if (log === undefined) return null;
    const memo = projMemo.get(slug);
    if (memo && memo.log === log) return memo.ws;
    const ws = workingStructure(log, EMPTY_LOCALS);
    projMemo.set(slug, { log, ws });
    return ws;
  }

  /**
   * Drop everything this session holds for `slug` (Archie-2a9a): the in-memory log, the dir
   * handle, the loaded/corrupt marks, and the projection memo. Called on exhibit delete so a
   * recreated same-slug exhibit (ids are deterministic `ex-${slug}`) loads/seeds CLEAN instead
   * of inheriting the deleted exhibit's cached log; an in-flight ensureLoaded for the slug is
   * abandoned via the generation bump (it must not resurrect the log — or, via schedulePersist,
   * the on-disk dir the delete removed). Deliberately flag-independent cache hygiene: with the
   * flag off nothing was ever cached, so it is a no-op.
   */
  function forget(slug: string): void {
    gens.set(slug, (gens.get(slug) ?? 0) + 1);
    delete s.logs[slug];
    dirs.delete(slug);
    loaded.delete(slug);
    corrupt.delete(slug);
    projMemo.delete(slug);
  }

  /** `isSeed`: the same sections in a second place. That is no edit, so a linked folder is not behind for it. */
  function schedulePersist(slug: string, isSeed = false): void {
    const dir = dirs.get(slug);
    if (!dir || corrupt.has(slug)) return; // unpersistable (no OPFS / template) or torn store (refuse)
    const gen = gens.get(slug) ?? 0;
    const write = deps.enqueue(`structure:${slug}`, "Narrative structure", async () => {
      if ((gens.get(slug) ?? 0) !== gen) return;
      const log = s.logs[slug];
      if (log !== undefined) await writeStructure(isSeed ? noEditDir(dir) : dir, "working", log);
    });
    pendingWrites.set(slug, write);
    void write.then(() => {
      if (pendingWrites.get(slug) === write) pendingWrites.delete(slug);
    }, () => {
      if (pendingWrites.get(slug) === write) pendingWrites.delete(slug);
    });
  }

  /** The log of a store that can be written. */
  function openLog(slug: string): SectionLog | undefined {
    return enabled() && !corrupt.has(slug) ? s.logs[slug] : undefined;
  }

  return {
    // The choice between competing versions is in section-versions.ts, which loads with the Review window. Here is
    // only what it works on, and the count that the pages show before that.
    openLog,
    /** Put another log in the place of this one, and store it. `next` gives null for no change. Returns the sections
     *  as they are then, for `library.json`. */
    change(slug: string, next: (log: SectionLog) => SectionLog | null): Section[] | null {
      const log = openLog(slug), changed = log && next(log);
      if (!changed) return null;
      s.logs[slug] = changed;
      schedulePersist(slug);
      return project(slug)!.sections;
    },
    /** How many sections have competing versions, those with a deletion too. */
    conflictCount(slug: string): number {
      return [...headsByLogicalId(openLog(slug) ?? [])].filter(([, heads]) => heads.length > 1).length;
    },

    /**
     * Load (once per slug) the exhibit's structure log — called on exhibit open when the flag is on.
     * An exhibit authored before the log existed has none: bring it up FROM the array (every section becomes a v1
     * root) and persist, so the projection round-trips the authored structure from the start.
     * `from`: the mark beside `seed`, which tells which of the two is newer.
     * `first`: what an act that stopped still has to change in the log. `seed` is as it is after that.
     * True: a stored history got versions by it, so a copy can lack them. A first history is no edit.
     */
    async ensureLoaded(slug: string, exhibitId: string, seed: readonly Section[], { from, first }: { from?: readonly string[] | undefined; first?: (log: SectionLog) => SectionLog | null } = {}): Promise<boolean> {
      if (!enabled() || loaded.has(slug)) return false;
      const inflight = loading.get(slug);
      if (inflight) return inflight;
      const gen = gens.get(slug) ?? 0; // captured at start; forget() bumps it (see `gens`)
      const job = (async () => {
        let log: SectionLog = [];
        let dir: FsDirectory | null = null;
        let torn = 0;
        if (!deps.isTemplate(slug)) {
          dir = await deps.openStructDir(slug);
          if (dir) {
            const report = await readStructureReport(dir, "working", asExhibitId(exhibitId));
            log = report.log;
            torn = report.corrupt.length;
          }
        }
        if ((gens.get(slug) ?? 0) !== gen) return false; // forgotten (exhibit deleted / project replaced) mid-load — abandon before ANY state lands
        if (torn > 0) {
          corrupt.add(slug);
          console.warn(`[structure] ${slug}: structure store is torn (${torn} unreadable page(s)) — keeping what survived; structure writes are paused for this exhibit.`);
        }
        // The array can have what the log has not: only some sections of a first write that stopped have a page, and
        // a page that closes with the cursor in a field stores the words in the array only (catchUp).
        const stored = log;
        if ((seed.length > 0 || from) && !corrupt.has(slug)) log = catchUp(first?.(log) ?? log, asExhibitId(exhibitId), seed, { lastEditor: deps.author(), from });
        dirs.set(slug, dir);
        s.logs[slug] = log;
        loaded.add(slug);
        // Only what was added is new to the disk. Writing back a log that was just read would replace every page,
        // and drop any item or field the reader skipped because a newer version wrote it.
        // The first history of an exhibit is no edit. Words that only the array had are one: a linked folder lacks them here.
        const isEdit = log !== stored && stored.length > 0;
        if (log !== stored) schedulePersist(slug, !isEdit); // no-op when dir is null
        return isEdit;
      })();
      loading.set(slug, job);
      try {
        return await job;
      } finally {
        loading.delete(slug);
      }
    },

    /**
     * Apply the editor's next working array as log APPENDS (create/edit/reorder/delete/un-delete),
     * persist, and return the log's working projection — the array the App should snapshot into
     * library.json. Null ⇒ the caller keeps its own array untouched (flag off, log not loaded yet,
     * or a torn store with writes paused). Synchronous on the in-memory log; the disk write rides
     * the save queue.
     */
    apply(slug: string, exhibitId: string, next: readonly Section[]): WorkingStructure | null {
      if (!enabled() || !loaded.has(slug) || corrupt.has(slug)) return null;
      const log = s.logs[slug] ?? [];
      const res = reconcileSections(log, asExhibitId(exhibitId), next, { lastEditor: deps.author() });
      if (res.changed) {
        s.logs[slug] = res.log;
        schedulePersist(slug);
      }
      return project(slug);
    },

    /** Local ids of sections with plural heads (unresolved concurrent edits) — the UI edit gate. */
    conflictedLocalIds(slug: string): ReadonlySet<string> {
      if (!enabled()) return EMPTY_LOCALS;
      return project(slug)?.conflicted ?? EMPTY_LOCALS;
    },

    /** Note logicalIds hidden by ancestry (attributed to a tombstoned section) — spine/visibility. */
    hiddenIds(slug: string, annLog: AnnotationLog): ReadonlySet<LogicalId> {
      if (!enabled()) return EMPTY_IDS;
      const tombstoned = project(slug)?.tombstoned;
      if (!tombstoned || tombstoned.size === 0) return EMPTY_IDS;
      return hiddenNoteIds(annLog, tombstoned);
    },

    /** What `library.json` has to hold of this log: the sections, and the mark that they were made from it. Null when it
     *  is not loaded, or has nothing, or can't be written. */
    snapshot(slug: string): { sections: Section[]; sectionsFrom: string[] } | null {
      const log = openLog(slug);
      return log && log.length > 0 && !deps.isTemplate(slug) ? { sections: project(slug)!.sections, sectionsFrom: headsNow(log) } : null;
    },

    /** Await the latest queued structure write for a slug before an export/save reads the tree. */
    async flush(slug: string): Promise<void> {
      while (true) {
        const write = pendingWrites.get(slug);
        if (!write) return;
        if (!(await write)) throw new Error(`Narrative structure for "${slug}" could not be stored`);
      }
    },

    forget,

    /** Forget every slug — the project-replace teardown (open zip/folder swaps the whole library,
     *  so every cached log is from the OUTGOING project; the merged/imported logs are on disk). */
    reset(): void {
      const slugs = new Set([...Object.keys(s.logs), ...loaded, ...loading.keys(), ...dirs.keys(), ...corrupt]);
      for (const slug of slugs) forget(slug);
    },
  };
}
export type StructureSession = ReturnType<typeof createStructureSession>;
