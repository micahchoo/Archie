// The library-meta store. Owns the reactive LibraryMeta + the single persist trigger. A `.svelte.ts`
// rune module on purpose: the reactive owner that CONSUMES the framework-free store.ts
// (saveLibraryMeta) — not folded into it.
//
// Cross-module rune rule: the $state CONTAINER is never reassigned (only `s.meta` is), so reads stay
// live across modules. `persist` is injected with `onAfterPersist` (the App's `touchBinding`) so the
// binding seam stays on the App side — the store owns persistence, not binding state.
import { openLibraryId } from "./open-library.js";
import { saveLibraryMeta, type LibraryMeta, type ExhibitMeta, type ObjectMeta } from "./store";
import { patchLibraryIn, patchExhibitIn, patchExhibitsIn, patchObjectsIn, patchItemsIn, appendObjectIn, addExhibitIn, removeExhibitsIn, removeObjectsIn, orderExhibitsIn, type ExhibitMetaPatch, type ObjectMetaPatch } from "./library-meta-reducers";
import { parkLibrary, unparkLibrary } from "./parked-library";
import { enqueueSave, saveStatus } from "./save-queue.svelte";
import { LIVE_CHANNEL } from "@render/core";

/** Tell a same-origin Viewer's live source the library structure changed (exhibit added/removed, or another library
 *  opened) so it refreshes without a reload. Best-effort: no channel API (older browser / SSR) → quiet no-op. */
export function signalLibraryChanged(): void {
  if (typeof BroadcastChannel === "undefined") return;
  const bc = new BroadcastChannel(LIVE_CHANNEL);
  bc.postMessage({ type: "library-changed" });
  bc.close();
}

/** Something that was added is not in the store, so a reload loses it. Its message tells a person that, and what
 *  to do. An import that did not hear of this said "Import complete" on a full device. */
export class NotStoredError extends Error {
  override name = "NotStoredError";
  constructor(what: string) { super(`${what} ${saveStatus.error ?? ""}`.trim()); }
}
const ADDED_NOT_STORED = "What you added is on the screen, but it is not stored: a reload loses it.";

/**
 * What changed in the Library on a mutation (spike-0002) — the studio maps this to the incremental
 * publish scope so a folder autosave rewrites only the affected files. Object REMOVAL is reported by
 * the App caller instead (it alone knows the removed object's asset name for orphan cleanup).
 */
export type LibraryDirt =
  | { kind: "library" } // library-global metadata (title / rights) — only global projections change
  | { kind: "exhibit"; slug: string } // exhibit or object metadata, or an object reorder — JSON only
  | { kind: "exhibit-assets"; slug: string } // object added / exhibit created — also rerun byte passes
  | { kind: "exhibit-removed"; slug: string }; // exhibit deleted — prune its `{slug}/` directory

const NOTES_STAMP_MS = 60_000;

export function createLibraryStore(initial: LibraryMeta, hooks: { onAfterPersist?: () => void; onDirty?: (d: LibraryDirt) => void } = {}) {
  const s = $state<{ meta: LibraryMeta }>({ meta: initial });
  let lastStored = $state.raw(s.meta); // unsaved = `s.meta` is not this one; every change makes a new object
  let marked = $state.raw<LibraryMeta | null>(null); // `s.meta`, when only a mark of the section history is new in it
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let noteChanges = $state(0);
  /** For "Recently changed" in the library. */
  function stampChanged(slug: string): void { s.meta = patchExhibitIn(s.meta, slug, { changedAt: new Date().toISOString() }); }
  // Every edit of an exhibit says so here before it is stored, so this is the one place that dates them.
  const opts = { ...hooks, onDirty(d: LibraryDirt) {
    if (d.kind === "exhibit" || d.kind === "exhibit-assets") stampChanged(d.slug);
    hooks.onDirty?.(d);
  } };
  // Routed through the save queue (worklist 0.1): writes to library.json serialize, and a failure
  // lands in saveStatus instead of vanishing into the `void persist()` sites below.
  async function persist(): Promise<boolean> {
    clearTimeout(saveTimer); // an explicit / awaitable persist supersedes any pending debounced write
    let meta = s.meta, isEdit = true;
    const stored = await enqueueSave("library-meta", "Library details", () => { meta = s.meta; isEdit = meta !== marked; return saveLibraryMeta(meta, !isEdit); });
    if (stored) {
      lastStored = meta;
      if (s.meta === meta) unparkLibrary(); // otherwise a newer edit may be parked over this save
      if (isEdit) opts.onAfterPersist?.();
    }
    return stored;
  }
  // PERF: debounce the high-frequency metadata edits. Title/description inputs fire `oninput` → patch*
  // PER KEYSTROKE, and each write serializes the WHOLE library.json — so a 50-char description was ~50
  // full-library writes. Coalesce a burst into ONE write (mirrors the annotation autosave debounce). The
  // awaitable methods below stay immediate (navigation needs the write durable first).
  const DEBOUNCE_MS = 500;
  function schedulePersist(): void {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { if (s.meta !== lastStored) void persist(); }, DEBOUNCE_MS); // another library can be open by then
  }
  return {
    /** Live read path for `$derived`, child props, and the publish builders. */
    get meta(): LibraryMeta { return s.meta; },
    /** An edit is not in the store yet, also while it waits for its turn. */
    get unsaved(): boolean { return s.meta !== lastStored && s.meta !== marked; },
    /** Explicit persist for the set-only / conditional callers (onMount reconcile, replaceProjectFrom). */
    persist,

    // Auto-persist (DEBOUNCED, fire-and-forget) — the meta is updated synchronously (reactive UI is
    // instant); the library.json write coalesces across a burst of keystrokes.
    patchLibrary(fields: Partial<LibraryMeta>) { s.meta = patchLibraryIn(s.meta, fields); opts.onDirty?.({ kind: "library" }); schedulePersist(); },
    patchExhibit(slug: string, fields: Partial<ExhibitMeta>) { s.meta = patchExhibitIn(s.meta, slug, fields); opts.onDirty?.({ kind: "exhibit", slug }); schedulePersist(); },
    /** The order of the exhibits, which visitors get. No exhibit changed, so none gets another date. */
    orderExhibits(ids: readonly string[]) { s.meta = orderExhibitsIn(s.meta, ids); opts.onDirty?.({ kind: "library" }); schedulePersist(); signalLibraryChanged(); },
    /** From which versions of its history the sections of an exhibit are. The author changed nothing by it, so no copy is
     *  behind. `isEdit`: the history got words with it that a copy can lack. */
    markSections(slug: string, sectionsFrom: string[], isEdit = false) {
      const hasEdit = isEdit || (s.meta !== lastStored && s.meta !== marked);
      s.meta = patchExhibitIn(s.meta, slug, { sectionsFrom });
      if (!hasEdit) marked = s.meta;
      schedulePersist();
    },
    /** Many exhibits in one change and one write, each with its own patch, by slug. No signalLibraryChanged: a live
     *  Viewer refreshes when exhibits come or go, not when their details change. */
    patchExhibits(patches: ReadonlyMap<string, ExhibitMetaPatch>) {
      s.meta = patchExhibitsIn(s.meta, patches);
      for (const e of s.meta.exhibits) if (patches.has(e.slug)) opts.onDirty?.({ kind: "exhibit", slug: e.slug });
      schedulePersist();
    },
    /** The same for the objects of one exhibit, by object id. */
    patchObjects(slug: string, patches: ReadonlyMap<string, ObjectMetaPatch>) { s.meta = patchObjectsIn(s.meta, slug, patches); opts.onDirty?.({ kind: "exhibit", slug }); schedulePersist(); },
    /** The same for items of many exhibits: one change and one write. */
    patchItems(bySlug: ReadonlyMap<string, ReadonlyMap<string, ObjectMetaPatch>>) {
      s.meta = patchItemsIn(s.meta, bySlug, new Date().toISOString());
      for (const slug of bySlug.keys()) hooks.onDirty?.({ kind: "exhibit", slug });
      schedulePersist();
    },

    /** How often notes changed in this page: their exhibit's date does not follow each time. */
    get noteChanges(): number { return noteChanges; },
    /** Its notes changed. They have a store of their own, so the whole library.json is written for the date alone:
     *  only when the order changes by it, or after a minute. */
    notesChanged(slug: string) {
      noteChanges += 1;
      const at = s.meta.exhibits.find((e) => e.slug === slug)?.changedAt ?? "";
      const newest = s.meta.exhibits.every((e) => (e.changedAt ?? "") <= at);
      if (newest && Date.now() - Date.parse(at) < NOTES_STAMP_MS) return;
      stampChanged(slug);
      schedulePersist();
    },

    // Awaitable — for the sites that `await persistLibrary()` before navigating. The adding ones throw
    // NotStoredError when the write failed. Added media stays on screen: it may carry notes by then, and the
    // next save that succeeds stores it.
    async appendObject(slug: string, obj: ObjectMeta) { s.meta = appendObjectIn(s.meta, slug, obj); opts.onDirty?.({ kind: "exhibit-assets", slug }); if (!(await persist())) throw new NotStoredError(ADDED_NOT_STORED); },
    /** Bulk append (ingest-batch scale-fix) — append N objects to ONE exhibit in ONE meta mutation + ONE
     *  awaited persist, never the N sequential full-library.json rewrites appendObject drove (the O(N²)
     *  ingest blocker: every imported object serialized the whole library). Folds through appendObjectIn —
     *  the SAME reducer the singular appendObject uses — so object order + identity match a run of
     *  appendObject calls exactly. Emits ONE `exhibit-assets` dirt (object-added → rerun the exhibit's byte
     *  passes), keyed by slug like patchExhibits/removeExhibits: App scopes incremental publish by slug, so
     *  a per-object emit would only buy an internal loop. Empty batch → no mutation, no persist, no dirt
     *  (cf. removeObjects). Awaitable — the import flows await it before returning/navigating (durable-
     *  before-navigate). No signalLibraryChanged: like the singular appendObject, adding objects to an
     *  existing exhibit is not a library-STRUCTURE change (exhibit add/remove) — a live Viewer refreshes on
     *  those, not on an object append. */
    async appendObjects(slug: string, objects: readonly ObjectMeta[]) {
      if (objects.length === 0) return; // no-op — preserve identity (no spurious persist/re-render)
      let next = s.meta;
      for (const obj of objects) next = appendObjectIn(next, slug, obj);
      s.meta = next;
      opts.onDirty?.({ kind: "exhibit-assets", slug });
      if (!(await persist())) throw new NotStoredError(ADDED_NOT_STORED);
    },
    /** An exhibit that could not be stored is taken away again: nobody has opened it, so nothing is lost. */
    async addExhibit(ex: ExhibitMeta) {
      const library = openLibraryId();
      s.meta = addExhibitIn(s.meta, ex);
      opts.onDirty?.({ kind: "exhibit-assets", slug: ex.slug });
      if (!(await persist())) {
        // Another library can be open by now, with an exhibit of its own at this address.
        if (openLibraryId() === library) {
          s.meta = removeExhibitsIn(s.meta, [ex.slug]);
          opts.onDirty?.({ kind: "exhibit-removed", slug: ex.slug });
        }
        throw new NotStoredError(`“${ex.title}” wasn't created.`);
      }
      signalLibraryChanged();
    },
    /** Undo of a removal: the exhibit's objects with the removed ones in place again. The bound folder may have
     *  deleted their files, so it copies the exhibit's media once more. Also for an item with another picture.
     *  False: the new list is not stored. */
    async setObjects(slug: string, objects: ObjectMeta[]): Promise<boolean> { s.meta = patchExhibitIn(s.meta, slug, { objects }); opts.onDirty?.({ kind: "exhibit-assets", slug }); return persist(); },

    // Destructive removes (Archie-3f4c) — meta-only; the caller tombstones/clears annotations separately
    // (object → session.deleteNote per note; exhibit → clearExhibitAnnotations) before navigating away.
    /** Bulk delete (collection-import bulk-delete / undo-import) — drop N exhibits in ONE meta mutation +
     *  ONE persist + ONE signalLibraryChanged, never N sequential writes for a 520-exhibit undo. onDirty
     *  fires one `exhibit-removed` per slug: its only consumer
     *  (App.svelte onDirty → bnd.markExhibitRemoved, which pushes each slug onto dRemovedEx to prune that
     *  exhibit's `{slug}/` directory) is inherently per-slug, so a plural dirty kind would buy nothing but
     *  an internal consumer loop. Only for slugs that were actually present (removal is idempotent) so an
     *  unknown slug can't queue a prune of a directory that never existed. False: the new list is not stored. */
    async removeExhibits(slugs: string[]): Promise<boolean> {
      const present = new Set(s.meta.exhibits.map((e) => e.slug));
      s.meta = removeExhibitsIn(s.meta, slugs);
      for (const slug of slugs) if (present.has(slug)) opts.onDirty?.({ kind: "exhibit-removed", slug });
      const stored = await persist();
      signalLibraryChanged();
      return stored;
    },
    /** Undo of a deletion: all exhibits, with those of `slugs` in place again. The bound folder may have deleted
     *  their directories, so it copies their media once more. Not an edit: each keeps the date of its last change,
     *  and with it its place among the recently changed. */
    async restoreExhibits(exhibits: ExhibitMeta[], slugs: readonly string[]) {
      s.meta = { ...s.meta, exhibits };
      for (const slug of slugs) hooks.onDirty?.({ kind: "exhibit-assets", slug });
      await persist();
      signalLibraryChanged();
    },
    /** Drop N objects from one exhibit in ONE meta mutation + ONE persist. The caller reports each
     *  removal's asset for orphan cleanup (App.removeItems → bnd.markObjectRemoved) BEFORE calling this, so no onDirty here (that channel is the App's). */
    async removeObjects(slug: string, ids: ReadonlySet<string> | readonly string[]) { s.meta = removeObjectsIn(s.meta, slug, ids); stampChanged(slug); await persist(); },

    /** Show the library that the store holds, or that the caller stores next. Not an edit: it is not parked. */
    setMeta(next: LibraryMeta) { s.meta = next; lastStored = s.meta; },
    /** Park the library if it holds an edit that is not stored, because the page may be closing. Only for a
     *  tab that may write: the edits of a read-only tab are not wanted. */
    parkUnsaved() { if (s.meta !== lastStored && s.meta !== marked) parkLibrary(s.meta); },
  };
}
export type LibraryStore = ReturnType<typeof createLibraryStore>;
