// The Library-binding store.
// Owns invention #3's STATE MACHINE (CONTEXT three-configs persistence): where this Library's
// canonical bytes live (unbound OPFS / Chromium FSA folder / .archie.zip file), the dirty/busy/
// error chrome state, recents, handle re-acquisition, and the Save/Open/Close/autosave flows.
// The disk primitives are injected (publish-flows.svelte.ts, ingest-flows.ts).
// A `.svelte.ts` rune module (cf. library-meta.svelte.ts): the $state container is never
// reassigned, so getters stay live across the module boundary.
import { loadLibrary, NotAnArchieLibraryError, recentFromBinding, addRecent, removeRecent, type Filesystem, type Binding, type RecentProject } from "@render/core";
import { loadRecents, saveRecents, loadLastBinding, saveLastBinding, subscribeRecents } from "./binding.js";
import { folderSinkSupported, pickFolderBinding, reopenFolderBinding, forgetFolderBinding } from "./folder-backend.js";
import { enqueueSave } from "./save-queue.svelte.js";
import { createGenerationGuard } from "./generation-guard.js";
import type { FolderReceipt, FolderWritePlan } from "./publish-flows.svelte.js";

export type LoadedLibrary = Awaited<ReturnType<typeof loadLibrary>>;

/** One object pending orphan cleanup (spike-0002). */
type RemovedObject = { slug: string; objId: string; assetName?: string };
/** A cleared snapshot of the incremental dirty-set — passed to the mirror, restored on failure. */
interface DirtSnapshot { exhibits: Set<string>; reassets: Set<string>; removedExhibits: string[]; removedObjects: RemovedObject[]; library: boolean; }

export interface BindingDeps {
  /** Flush the CURRENT exhibit's edits to OPFS (App's save()) so a whole-library write is current. */
  flushExhibit: () => Promise<void>;
  /** Write the published tree into the bound folder's Filesystem (FSA or Tauri — the seam). `plan`
   *  (spike-0002) carries the images it may leave alone + orphan removals; omitted (or removals-only) = full
   *  publish. Removals apply to full writes too, so a resync / Save still prunes. A null `receipt` =
   *  something in the tree needs repair, so the next write must be full. */
  writeToFolder: (fs: Filesystem, plan?: FolderWritePlan) => Promise<{ receipt: FolderReceipt | null }>;
  /** Download the library as .archie.zip (size-guarded). False = the user declined/cancelled.
   *  `opts` = the Save dialog's custom name / exhibit subset (ZipExportFields); absent = bound
   *  name, whole library — what the automatic safety flushes always pass. */
  downloadProjectZip: (opts?: { name?: string; slugs?: string[] }) => Promise<boolean>;
  /** Replace the OPFS project from a loaded library (the shared open-zip/open-folder body).
   *  `srcFs` is the SOURCE tree it was loaded from — the flag-ON structure-log merge (Archie-2a9a)
   *  re-reads `{slug}/structure/history/` pages from it (they are not part of LoadedLibrary). */
  replaceProjectFrom: (loaded: LoadedLibrary, srcFs?: Filesystem) => Promise<void>;
  /** The zip-binding display name to establish on a fresh non-Chromium Save As. */
  zipName: () => string;
}

export function createBindingStore(deps: BindingDeps) {
  const canFolder = folderSinkSupported();
  const s = $state<{
    binding: Binding;
    recents: RecentProject[];
    dirty: boolean; // unsaved-to-disk at the Library scale (distinct from per-exhibit edit dirty)
    busy: boolean; // a Save/Open is in flight (guards overlap + disables chrome)
    error: string | null; // a bound location couldn't be used (lost-binding / failed-save recovery)
    externalChange: boolean; // the bound folder was written by something other than Archie (Issue 25 row c)
  }>({ binding: { kind: "unbound" }, recents: [], dirty: false, busy: false, error: null, externalChange: false });

  let folderFs: Filesystem | null = null; // cached so autosave doesn't re-acquire each tick
  let autosaving = false;
  // Folder-mirror generation guard (Issue 25 row c, docs/state/MIRROR.md): the shared
  // adopt/verify/restamp protocol (generation-guard.ts) owning the opaque token Archie last wrote into
  // the bound folder. Before an INCREMENTAL mirror the on-disk token is compared to this — a definite
  // mismatch means an external writer (or a second Archie window) touched the folder, so the mirror
  // stops instead of blind-overwriting. The baseline is RESET at bind and established only by the first
  // full write's re-stamp (the first mirror of a session always resyncs, so the pre-existing tree is
  // never trusted incrementally — see the baseline decision in generation-guard.ts).
  const guard = createGenerationGuard();

  /** What to show when Archie REFUSED the folder's library (a newer version saved it), or null. */
  const refusalIn = (e: unknown): string | null => (e instanceof NotAnArchieLibraryError ? e.message : null);
  let mirrorFailure: unknown = null; // the save queue reports only true/false, so the mirror keeps its error here
  const keepFailure = (e: unknown): never => { mirrorFailure = e; throw e; };

  /** Issue 25 row (d): a WRITE failure means the cached handle may be dead (folder moved/deleted/perm
   *  revoked). Drop the cache so the next attempt RE-ACQUIRES instead of hitting the same dead handle,
   *  and surface the one recovery that works — reopen the folder. (A permission-not-yet-granted miss is
   *  handled separately/quietly; this fires only after an actual write rejection.) */
  function invalidateFolderOnWriteFailure(): void {
    folderFs = null;
    const refusal = refusalIn(mirrorFailure);
    mirrorFailure = null;
    if (s.binding.kind === "folder") {
      s.error = refusal ?? `Couldn't store to "${s.binding.name ?? "the folder"}". If you moved, renamed, or lost access to it, reopen the folder (Open → choose it again) to reconnect — your work is safe in this browser.`;
    }
  }

  // Issue 25 row (c): the recovery copy when the bound folder was written by something other than Archie.
  const EXTERNAL_CHANGE_MSG =
    "This folder was changed outside Archie since it was last written (another program, a sync tool, or a second Archie window). To avoid mixing versions, Archie paused folder autosave. Save to overwrite the folder with your current library, or reopen the folder to load its version — your work is safe in this browser either way.";

  /** Re-stamp the folder with a fresh generation token after a SUCCESSFUL write, recording it as the
   *  baseline the next incremental mirror checks. An Archie write reclaims the folder, so this also
   *  clears any prior external-change block. */
  async function stampMirror(fs: Filesystem): Promise<void> {
    await guard.restamp(fs); // fresh token on disk + new session baseline (Archie reclaimed the folder)
    if (s.externalChange) {
      s.externalChange = false;
      if (s.error === EXTERNAL_CHANGE_MSG) s.error = null;
    }
  }
  // Incremental folder-mirror state (spike-0002). folderResynced: a FULL publish has landed for this
  // binding session, so the on-disk tree is complete and the incremental recover-from-manifest path is
  // safe; the first autosave of a session forces a full resync. The dirty-set below is accumulated by the
  // studio mutation seams (mark* methods) and drained by autosaveToFolder — cleared on a successful write,
  // retained on failure so the same scope retries. Non-reactive: the mirror doesn't drive UI.
  let folderResynced = false;
  let receipt: FolderReceipt | null = null; // what the last good write left there; null = the next write is full
  let dEx = new Set<string>(); // edited exhibits. Every write rewrites ALL JSON/HTML; this says one is due
  let dAssets = new Set<string>(); // subset of dEx also needing the asset/tile byte passes rerun
  let dRemovedEx: string[] = []; // exhibit slugs to delete from the tree
  let dRemovedObj: RemovedObject[] = []; // objects to prune
  let dLibrary = false; // library-global metadata changed — rewrite the always-cheap global projections
  function resetDirt() { dEx = new Set(); dAssets = new Set(); dRemovedEx = []; dRemovedObj = []; dLibrary = false; }
  function dirtEmpty(): boolean { return dEx.size === 0 && dAssets.size === 0 && dRemovedEx.length === 0 && dRemovedObj.length === 0 && !dLibrary; }
  /** Snapshot the WHOLE dirty-set (writes + removals + the library bit) and clear the LIVE sets, so edits
   *  during the in-flight write accrue fresh. Restored verbatim on a failed write (never drop a save). */
  function takeDirt(): DirtSnapshot {
    const snap = { exhibits: dEx, reassets: dAssets, removedExhibits: dRemovedEx, removedObjects: dRemovedObj, library: dLibrary };
    resetDirt();
    return snap;
  }
  function restoreDirt(snap: DirtSnapshot) {
    for (const x of snap.exhibits) dEx.add(x);
    for (const x of snap.reassets) dAssets.add(x);
    dRemovedEx.unshift(...snap.removedExhibits);
    dRemovedObj.unshift(...snap.removedObjects);
    if (snap.library) dLibrary = true;
  }
  /** New or no binding: the next mirror must resync and has no generation baseline. */
  function resetMirror(fs: Filesystem | null) {
    folderFs = fs;
    folderResynced = false; receipt = null; resetDirt();
    guard.reset(); s.externalChange = false;
  }

  /** Write, and keep the receipt. False = the binding changed while the write ran, so what landed says
   *  nothing about the folder bound now. */
  async function writeFolder(fs: Filesystem, plan: FolderWritePlan): Promise<boolean> {
    const written = await deps.writeToFolder(fs, plan);
    if (folderFs !== fs) return false;
    receipt = written.receipt;
    return true;
  }

  function rememberBinding() {
    saveLastBinding(s.binding);
    const rec = recentFromBinding(s.binding, Date.now());
    if (rec) { s.recents = addRecent(s.recents, rec); saveRecents(s.recents); }
  }
  /** Re-acquire the folder binding's Filesystem (FSA needs a permission gesture; Tauri is direct).
   *  Null + error if lost / declined. */
  async function reacquireFolder(): Promise<Filesystem | null> {
    if (s.binding.kind !== "folder") return null;
    if (folderFs) return folderFs;
    const reb = s.binding.handleKey ? await reopenFolderBinding(s.binding.handleKey, s.binding.name ?? "") : null;
    if (!reb) { s.error = `Couldn't reach "${s.binding.name}". Grant access again, or save as a new library.`; return null; }
    folderFs = reb.fs;
    return folderFs;
  }

  /** Folder autosave-in-place (spike-0002 incremental): mirror the accumulated dirty-set to the bound
   *  folder after an OPFS save(). Fire-and-forget, guarded against overlap; a permission miss stays quiet
   *  (expected without a gesture); a WRITE failure lands in saveStatus via the queue (worklist 0.1). The
   *  first mirror of a session forces a full resync. Later ones rewrite all JSON and HTML, but only the
   *  images of exhibits whose images changed, so a damaged image waits for the next Save or session. */
  async function mirrorToFolder(): Promise<void> {
    // `s.busy` guard: an explicit Save/Open/replace is in flight — it owns the write (or is about to reset
    // the binding for a resync), so an autosave must not race it or mirror to a folder mid-swap.
    if (s.binding.kind !== "folder" || autosaving || s.busy) return;
    autosaving = true;
    let progressed = false; // a write actually landed → safe to drain any dirt that accrued mid-flight
    try {
      const fs = folderFs ?? (s.binding.handleKey ? (await reopenFolderBinding(s.binding.handleKey, s.binding.name ?? ""))?.fs ?? null : null);
      if (!fs) return;
      folderFs = fs;
      if (!folderResynced) {
        // First mirror of the session → FULL resync: incremental recovery reads the existing manifest,
        // so the tree must be complete first. A full write flushes all pending write-dirt, but it still
        // must PRUNE pending removals (a full republish overwrites but never deletes) — pass them along.
        const snap = takeDirt();
        let current = false;
        if (await enqueueSave("folder-mirror", "Folder autosave", async () => { current = await writeFolder(fs, { removedExhibits: snap.removedExhibits, removedObjects: snap.removedObjects }).catch(keepFailure); })) {
          if (!current) return;
          folderResynced = true; s.dirty = false; progressed = true;
          await stampMirror(fs); // establish the generation baseline for later incremental checks
        } else { restoreDirt(snap); invalidateFolderOnWriteFailure(); }
        return;
      }
      if (dirtEmpty()) return; // a redundant trigger — the tree is already current
      // Issue 25 row (c): before overwriting (and TRUSTING the images of the on-disk
      // tree), verify the folder is still the one Archie last wrote. A definite token mismatch means an
      // external writer / a second Archie window touched it — stop and warn instead of mixing versions.
      // (verify is false with no baseline yet — the pre-first-write tree is never incrementally trusted,
      // the first mirror always resyncs above.)
      if (await guard.verify(fs)) {
        s.externalChange = true;
        s.error = EXTERNAL_CHANGE_MSG;
        return; // dirt retained; the user resolves via Save (mine wins) or reopen (theirs wins)
      }
      const snap = takeDirt();
      const plan: FolderWritePlan = { ...(receipt ? { reuse: { receipt, reassets: snap.reassets } } : {}), removedExhibits: snap.removedExhibits, removedObjects: snap.removedObjects };
      let current = false;
      if (await enqueueSave("folder-mirror", "Folder autosave", async () => { current = await writeFolder(fs, plan).catch(keepFailure); })) {
        if (!current) return;
        s.dirty = false; progressed = true;
        await stampMirror(fs); // re-stamp: this write is now the latest generation
      } else { restoreDirt(snap); invalidateFolderOnWriteFailure(); } // failed → retry the SAME scope next trigger (never drop a save), but drop the maybe-dead handle
    } catch { /* not yet reacquirable (FSA permission needs a gesture) — keep dirty; explicit Save asks */ }
    finally {
      autosaving = false;
      // Dirt accrued while the write was in flight turned its own triggers into no-ops (the guard);
      // drain it now, but ONLY after a successful write (never hot-loop on a persistent failure).
      if (progressed && !dirtEmpty() && s.binding.kind === "folder") void mirrorToFolder();
    }
  }

  /** A FULL folder write for the explicit-Save / Save-As paths — rewrites the whole tree AND prunes pending
   *  removals. Takes the dirty-set snapshot BEFORE the write so edits that accrue DURING the in-flight write
   *  (s.busy guards the mirror, not the mark* seams) stay live for the next autosave; on success the taken
   *  snapshot is simply discarded (already written), on failure it is restored so ⌘S can retry. Mirrors
   *  mirrorToFolder's take/restore contract. Throws on write failure (saveProject's catch surfaces it). */
  async function fullFolderWrite(fs: Filesystem): Promise<void> {
    const snap = takeDirt();
    try {
      await writeFolder(fs, { removedExhibits: snap.removedExhibits, removedObjects: snap.removedObjects });
    } catch (e) {
      restoreDirt(snap); // Save failed → keep the dirt (incl. removals) for a retry
      folderFs = null; // Issue 25 row (d): drop the maybe-dead handle so the retry RE-ACQUIRES (saveProject's catch surfaces the error)
      throw e;
    }
    folderResynced = true; // the tree is complete; mid-flight accruals (post-snapshot) remain for the next mirror
    await stampMirror(fs); // an explicit full write reclaims the folder + clears any external-change block
  }

  return {
    // — reactive chrome state (live getters) —
    get binding(): Binding { return s.binding; },
    get recents(): RecentProject[] { return s.recents; },
    get dirty(): boolean { return s.dirty; },
    get busy(): boolean { return s.busy; },
    get error(): string | null { return s.error; },
    get canFolder(): boolean { return canFolder; },
    /** The bound folder was written by something other than Archie since the last save (Issue 25 row c);
     *  folder autosave is paused until the user Saves (mine wins) or reopens (theirs wins). */
    get externalChange(): boolean { return s.externalChange; },

    /** Boot: restore recents + the active-binding DESCRIPTOR (continuity chip). Boot counts as
     *  in-sync — the next edit marks unsaved (we never auto-reload from disk without a gesture). */
    boot() {
      s.recents = loadRecents();
      s.binding = loadLastBinding();
      s.dirty = false;
      // Issue 22 (docs/state/TABS.md): adopt another tab's recents write the instant it lands, so this tab
      // never saves its stale boot-time snapshot over a project another tab just opened (lost update).
      subscribeRecents((list) => { s.recents = list; });
    },
    /** Mark the Library unsaved-to-disk (only meaningful once bound). */
    touch() { if (s.binding.kind !== "unbound") s.dirty = true; },
    dismissError() { s.error = null; },
    /** An opened .archie.zip is now this Library's canonical file (the open-zip path). */
    bindToFile(name: string) {
      resetMirror(null);
      s.binding = { kind: "file", name };
      s.error = null;
      s.dirty = false;
      rememberBinding();
    },

    /** Save to the bound location; if unbound, establish a binding (Save As). ⌘S / the Save button.
     *  `opts` (zip sinks only) carries the Save dialog's custom file name / exhibit subset. A PARTIAL
     *  save (a strict subset) deliberately does NOT clear `dirty` or rebind: the file on disk isn't
     *  the whole project, so calling it "saved" would let unsaved exhibits read as safe. The automatic
     *  safety flushes pass no opts and keep the full-library behavior. */
    async saveProject(opts?: { name?: string; slugs?: string[] }) {
      if (s.busy) return;
      s.busy = true; s.error = null;
      const partial = (opts?.slugs?.length ?? 0) > 0;
      try {
        await deps.flushExhibit(); // flush the current exhibit's edits so the published tree is current
        if (s.binding.kind === "unbound") {
          if (canFolder) {
            const fb = await pickFolderBinding();
            if (!fb) return;
            folderFs = fb.fs;
            // Deletions made while unbound were never written to this folder. A same-named entry in it
            // belongs to the user, so it must not be pruned.
            dRemovedEx = []; dRemovedObj = [];
            s.binding = { kind: "folder", name: fb.name, handleKey: fb.key };
            await fullFolderWrite(fb.fs); // full tree + pruned removals; preserves mid-flight dirt
          } else {
            if (!(await deps.downloadProjectZip(opts))) return; // declined the large-library zip → stay unsaved
            if (partial) return; // a subset copy is not this project's save file — stay unbound + dirty
            s.binding = { kind: "file", name: opts?.name?.trim() || deps.zipName() };
          }
        } else if (s.binding.kind === "folder") {
          const fs = await reacquireFolder();
          if (!fs) return;
          await fullFolderWrite(fs); // full tree + pruned removals; preserves mid-flight dirt
        } else {
          if (!(await deps.downloadProjectZip(opts))) return; // declined the large-library zip → stay unsaved
          if (partial) return; // as above: the bound file still holds the last FULL save
          if (opts?.name?.trim()) s.binding = { kind: "file", name: opts.name.trim() }; // renamed → the new file is the binding
        }
        s.dirty = false;
        rememberBinding();
      } catch (err) {
        // Worklist 0.1: a failed ⌘S/Save must be loud — the recovery card renders this.
        console.error("Save failed:", err);
        s.error = refusalIn(err) ?? "Couldn't save your library. Try again, or save it as a new copy to be safe.";
      } finally { s.busy = false; }
    },

    /** Open a folder as the project: pick → loadLibrary ← FolderBinding.fs (FSA or Tauri) → replace OPFS project. */
    async openProjectFolder() {
      if (s.busy) return;
      const fb = await pickFolderBinding();
      if (!fb) return;
      s.busy = true; s.error = null;
      try {
        let loaded: LoadedLibrary;
        try { loaded = await loadLibrary(fb.fs); }
        catch (e) { window.alert(refusalIn(e) ?? "That folder isn't an Archie library."); return; }
        if (loaded.library.exhibits.length === 0) { window.alert("That folder has no exhibits."); return; }
        if (!window.confirm("Open this folder as your library? Your current library will be replaced.")) return;
        await deps.replaceProjectFrom(loaded, fb.fs);
        resetMirror(fb.fs);
        s.binding = { kind: "folder", name: fb.name, handleKey: fb.key };
        s.dirty = false; rememberBinding();
      } finally { s.busy = false; }
    },

    /** Re-open a remembered project. Folder + reopenable → re-acquire its stored handle; else the caller
     *  falls back to the picker (browser security forbids silent file re-open — recents are hints). */
    async openRecent(r: RecentProject, fallbackToPicker: () => void) {
      if (s.busy) return;
      if (!(r.kind === "folder" && r.reopenable)) { fallbackToPicker(); return; }
      s.busy = true; s.error = null;
      try {
        const reb = await reopenFolderBinding(r.id, r.name);
        if (!reb) { s.error = `Couldn't reopen "${r.name}" — grant access again to reconnect it.`; return; }
        let loaded: LoadedLibrary;
        try { loaded = await loadLibrary(reb.fs); }
        catch (e) { s.error = refusalIn(e) ?? `"${r.name}" is no longer an Archie library.`; return; }
        if (!window.confirm(`Open "${r.name}"? Your current library will be replaced.`)) return;
        await deps.replaceProjectFrom(loaded, reb.fs);
        resetMirror(reb.fs);
        s.binding = { kind: "folder", name: reb.name, handleKey: r.id };
        s.dirty = false; rememberBinding();
      } finally { s.busy = false; }
    },

    forgetRecent(r: RecentProject) {
      s.recents = removeRecent(s.recents, r.id);
      saveRecents(s.recents);
      if (r.kind === "folder") void forgetFolderBinding(r.id);
    },

    /** Detach from disk → back to this-browser-only. Keeps the OPFS working copy (Close ≠ delete). */
    closeProject() {
      if (s.binding.kind === "folder" && s.binding.handleKey) void forgetFolderBinding(s.binding.handleKey);
      resetMirror(null);
      s.binding = { kind: "unbound" };
      s.error = null; s.dirty = false;
      saveLastBinding(s.binding);
    },

    autosaveToFolder: mirrorToFolder,

    // — incremental dirty-set seams (spike-0002): the studio mutation sites tag what changed; the next
    //   autosaveToFolder drains it. A slug in `reassets` reruns the expensive asset-copy + DZI-tiling
    //   passes. Any other mark only says a write is due: that write rewrites all JSON and HTML. So a change
    //   to an image's BYTES must mark its assets, or the folder keeps the old image until the next Save. —
    // Re-marking a slug for WRITING cancels any pending EXHIBIT removal of it (a remove-then-recreate in one
    // drain must not both write and delete the exhibit) — the inverse of markExhibitRemoved's dEx.delete.
    // dRemovedObj is not purged here: object ids are minted fresh (mintObjectId, ADR-0026), so a re-add never
    // reuses a removed id, and a re-add marks the exhibit's assets, so the prune is followed by a new copy. A
    // removed object's file can still be a remaining object's file; `writeToFolder` checks for that.
    /** A note edit / exhibit-metadata edit — a write is due, with no byte passes. */
    markExhibitDirty(slug: string) { dEx.add(slug); dRemovedEx = dRemovedEx.filter((x) => x !== slug); },
    /** An object added / an asset changed — also rerun that exhibit's asset-copy + tiling byte passes. */
    markAssetsDirty(slug: string) { dEx.add(slug); dAssets.add(slug); dRemovedEx = dRemovedEx.filter((x) => x !== slug); },
    /** An object removed — rewrite the exhibit's manifest AND prune the object's orphaned tree files. */
    markObjectRemoved(slug: string, objId: string, assetName?: string) {
      dEx.add(slug);
      dRemovedObj.push({ slug, objId, ...(assetName !== undefined ? { assetName } : {}) });
    },
    /** An exhibit removed — drop it from the rewrite set and prune its whole `{slug}/` directory. */
    markExhibitRemoved(slug: string) { dEx.delete(slug); dAssets.delete(slug); dRemovedEx.push(slug); },
    /** Library-global metadata (title / rights) changed — rewrite only the cheap global projections. */
    markLibraryDirty() { dLibrary = true; },
  };
}
