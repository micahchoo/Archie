// The Library-binding store.
// Owns invention #3's STATE MACHINE (CONTEXT three-configs persistence): where this Library's
// canonical bytes live (unbound OPFS / Chromium FSA folder / .archie.zip file), the dirty/busy/
// error chrome state, recents, handle re-acquisition, and the Save/Open/Close/autosave flows.
// The disk primitives are injected (publish-flows.svelte.ts, ingest-flows.ts).
// A `.svelte.ts` rune module (cf. library-meta.svelte.ts): the $state container is never
// reassigned, so getters stay live across the module boundary.
import { isNotFound, NotAnArchieLibraryError, recentFromBinding, addRecent, removeRecent, type Filesystem, type FsDirectory, type Binding, type Library, type PublishResult, type RecentProject } from "@render/core";
import { loadRecents, saveRecents, loadLastBinding, saveLastBinding, subscribeRecents } from "./binding.js";
import { isKept, linkSoFar, onLibraryChange, onLibraryRemovals, storedLink, type Removal, type StoredBinding } from "./link-record.js";
import { folderIn, folderSinkSupported, pickFolderBinding, placeIn, reopenFolderBinding, forgetFolderBinding, isSameFolder } from "./folder-backend.js";
import { FOLDER_QUEUE, ReadOnlyTabError, assertMayPersist, enqueueSave, forgetFolderFailure, mayPersist } from "./save-queue.svelte.js";
import { openLibraryId } from "./open-library.js";
import { writerFs } from "./writer-only-fs.js";
import { beforeFolderMarker, isOfNewerArchie, isWebsite, newMirrorToken, readFolderMarker, readMirrorToken, whoSaves, writeMirrorToken } from "./mirror-stamp.js";
import { changedText, inTheWayText, staysText, takenFoldersText } from "./folder-texts.js";
import type { FolderReceipt, FolderWritePlan } from "./publish-flows.svelte.js";

export type LoadedLibrary = Awaited<ReturnType<typeof import("./library-tree.js").loadLibrary>>;

/** What this session knows of one bound folder. A new binding gets a new one, so a write that ends late
 *  speaks only for the folder that it wrote. */
interface Mirror {
  fs: Filesystem | null; // cached so autosave doesn't re-acquire each tick; null = acquire it first
  receipt: FolderReceipt | null; // what the last good write left there; null = the next write looks at every image
  // Not in the folder yet. Every write rewrites all JSON and HTML, so an edit needs no entry here.
  reassets: Set<string>; // exhibits whose images the next write looks at; it writes those that the folder has not
  removals: Removal[]; // deleted in this visit
  // Deleted in an earlier visit. These may only go from the folder as Archie left it: in any other, a thing of
  // that name can be somebody else's. So they stay apart from `removals` until a write has ended well.
  owed: Removal[];
  marker: string | null; // the folder's `archie.json` after our last write
  next: string | null; // the token of the next write, stored before that begins (link-record.ts)
  nextMarker: string | null; // the folder's `archie.json` of the write under way, stored before that file lands
  silent: boolean; // it was asked for its names and has not answered yet: an import must not wait at each exhibit
}
const newMirror = (fs: Filesystem | null): Mirror => ({ fs, receipt: null, reassets: new Set(), removals: [], owed: [], marker: null, next: null, nextMarker: null, silent: false });
const FOLDER_ANSWERS_MS = 1_500;

/** Why autosave to the bound folder has stopped, until a click repairs it. `unreachable`: the browser gives no
 *  access without one. `changed`: the folder may hold work that this library does not. */
export type FolderStop = "unreachable" | "changed";

export interface BindingDeps {
  /** Flush the CURRENT exhibit's edits to OPFS (App's save()) so a whole-library write is current. */
  flushExhibit: () => Promise<void>;
  /** Write the published tree into the bound folder's Filesystem (FSA or Tauri — the seam). `plan`
   *  (spike-0002) carries the images it may leave alone + orphan removals; omitted (or removals-only) = full
   *  publish. Removals apply to full writes too, so a resync / Save still prunes. A null `receipt` =
   *  something in the tree needs repair, so the next write must be full. `taken`, `inTheWay`: what it does not
   *  have, because something else in the folder has the name. `changed`: what the person had changed there. `unproven`: what stays in the place of
   *  something deleted, because Archie did not make it. */
  writeToFolder: (fs: Filesystem, plan?: FolderWritePlan) => Promise<{ receipt: FolderReceipt | null } & Partial<Pick<PublishResult, "taken" | "inTheWay" | "changed" | "unproven" | "waiting">>>;
  /** Download the library as .archie.zip (size-guarded). False = the user declined/cancelled.
   *  `opts` = the Save dialog's custom name / exhibit subset (ZipExportFields); absent = bound
   *  name, whole library — what the automatic safety flushes always pass. */
  downloadProjectZip: (opts?: { name?: string; slugs?: string[] }) => Promise<boolean>;
  /** Put a loaded library in the place of the stored one, or throw and change nothing. `srcFs` is the tree it
   *  was loaded from. It detaches this store from the bound copy (`closeProject`), which is of the old library.
   *  Resolves to the media files that the source could not give. */
  replaceProjectFrom: (loaded: LoadedLibrary, srcFs?: Filesystem) => Promise<{ missing: string[] }>;
  /** Ask whether `incoming` may take the place of the library that is here. `from` names what is opened; it has
   *  a `key` when that is a folder. */
  confirmReplace: (incoming: LoadedLibrary, from: { name: string; key?: string; fs: Filesystem }) => Promise<boolean>;
  /** The folder `name` may not be complete. Ask whether to open it as it is. */
  confirmHalf: (name: string) => Promise<boolean>;
  /** Open a library file that was found in a chosen folder. */
  openFile: (file: File) => Promise<void>;
  /** The library as it is saved. Its name and its items find its place in a folder. */
  library: () => Library;
  /** Say how an open or a save ended, where it stays until the person has seen it. `ok` = it is no problem.
   *  `stands`: is it still true? */
  tell: (message: string, ok?: boolean, stays?: boolean, stands?: () => boolean) => void;
  /** The zip-binding display name to establish on a fresh non-Chromium Save As. */
  zipName: () => string;
}

export function createBindingStore(deps: BindingDeps) {
  const canFolder = folderSinkSupported();
  const s = $state<{
    binding: Binding; // its `saved` is the one answer to "does the bound copy hold every edit?"
    recents: RecentProject[];
    running: number; // Saves and Opens in flight. A count, because a Save first can outlive the Open that asked for it
    error: string | null; // a bound location couldn't be used (lost-binding / failed-save recovery)
    stopped: FolderStop | null;
    staying: string[]; // files of the person's that stay at the old place of something, as it was told
  }>({ binding: { kind: "unbound" }, recents: [], running: 0, error: null, stopped: null, staying: [] });

  let mirror = newMirror(null);
  let edited = 0; // counts edits, so that a write can tell whether one came in after it read the library
  let readAt = 0; // that count for the last write
  let autosaving = false;

  /** What to show when Archie REFUSED the library (a newer version saved it, or it is empty), or null. */
  const refusalIn = (e: unknown): string | null => (e instanceof NotAnArchieLibraryError ? e.message : null);

  // Issue 25 row (c): the recovery copy when the bound folder was written by something other than Archie.
  const EXTERNAL_CHANGE_MSG =
    "This folder may have been changed outside Archie since this browser last wrote it (another computer, a sync tool, or a second Archie window). To avoid mixing versions, Archie paused folder autosave. You can overwrite the folder with your current library. What you deleted here stays in the folder, because it may be someone else's now. Only the old pages of notes that you moved go: those notes have new pages at their new place. Or open the folder again to load its version, which replaces your library in this browser.";

  // At a start the store has not said yet how the copy is. Until then it is not called saved, and no write to it begins.
  let known: Promise<void> | null = null;
  let keepLater = false;
  /** Store the binding for the next start. Every tab shares this record, so only the writing tab may set it. */
  function keepBinding() {
    if (!mayPersist()) return;
    if (known) { keepLater = true; return; } // it would replace what the last page knew
    const behind = s.binding.kind === "folder" && !s.binding.saved;
    if (behind) mirror.next ??= newMirrorToken();
    const library = openLibraryId(), removals = s.binding.kind === "folder" ? [...mirror.owed, ...mirror.removals] : [];
    saveLastBinding({
      ...s.binding, ...(library !== null ? { library } : {}),
      ...(mirror.marker !== null ? { folderMarker: mirror.marker } : {}), ...(mirror.nextMarker !== null ? { nextMarker: mirror.nextMarker } : {}), ...(removals.length > 0 ? { removals } : {}),
      ...(behind ? { nextToken: mirror.next! } : {}),
    });
  }
  let keeping = false;
  /** Store a change of the removals, once for all that one click deletes. */
  function keepRemovals() {
    if (keeping || s.binding.kind !== "folder") return;
    keeping = true;
    queueMicrotask(() => { keeping = false; keepBinding(); });
  }
  function bind(binding: Binding, fs: Filesystem | null) {
    mirror = newMirror(fs);
    s.binding = binding;
    s.error = null; s.stopped = null; s.staying = [];
    forgetFolderFailure();
  }
  /** Back to this browser only. The folder's stored handle stays while Recents offers the folder. */
  function detach() {
    const { kind, handleKey } = s.binding;
    if (kind === "folder" && handleKey && !s.recents.some((r) => r.id === handleKey)) void forgetFolderBinding(handleKey);
    bind({ kind: "unbound" }, null);
    keepBinding();
  }
  function callBehind() {
    if (!s.binding.saved) return;
    const { saved: _saved, ...behind } = s.binding;
    s.binding = behind;
    keepBinding();
  }
  /** An edit: the bound copy is behind. Stored at once, or a restart would call it saved. */
  let copied = 0; // the count of edits that the last copy of the whole library has
  function touch() { edited += 1; callBehind(); }
  onLibraryChange(touch); // also for a change that nobody told
  /** The one place that calls the bound copy saved. `at` = the edit count when the write read the library.
   *  `mirrorToken` = the token that the folder holds now. */
  function settle(at: number, mirrorToken?: string) {
    const { saved: _saved, mirrorToken: _token, ...place } = s.binding;
    s.binding = { ...place, ...(edited === at ? { saved: true as const } : {}), ...(mirrorToken !== undefined ? { mirrorToken } : {}) };
    keepBinding();
  }
  function rememberRecent() {
    const rec = recentFromBinding(s.binding, Date.now());
    if (rec) { s.recents = addRecent(s.recents, rec); saveRecents(s.recents); }
  }

  /** The bound folder's Filesystem, or null when the browser gives no access. `ask` = may prompt for it, which
   *  only works in a click (FSA; Tauri is direct). */
  async function reachFolder(ask: boolean): Promise<Filesystem | null> {
    if (mirror.fs) return mirror.fs;
    const m = mirror, { handleKey, name = "" } = s.binding;
    const found = handleKey ? await reopenFolderBinding(handleKey, name, ask) : null;
    if (m !== mirror) return null;
    if (!found) {
      s.stopped = "unreachable";
      if (ask) s.error = `Couldn't reach "${name}". Grant access again, or save as a new library.`;
      return null;
    }
    if (s.stopped === "unreachable") s.stopped = null;
    return (m.fs = found.fs);
  }

  interface WriteMode {
    /** Save: write every file. Autosave: leave what the folder has already. Of an image it looks only at the size and
     *  the end, when the folder's manifest says that the same item was there. So damage in the middle stays, and no Save
     *  comes to repair it while the screen says "Saved": then ⌘S writes nothing (SafetyState.svelte). */
    by: "save" | "autosave";
    /** Write even over a folder that someone else may have changed. */
    overwrite?: boolean;
  }
  const FOLDER_LABEL = "The folder copy";
  /** The only writer of the bound folder, on one queue key, so an older write cannot finish last. True = the
   *  folder holds what the library held. False = it does not: nothing was written, or files of the person's are in
   *  the way of a part (then `error` says which), or the binding is another one by now.
   *  Throws when a write failed, or when this tab lost the writer role: also in the middle. The token is then
   *  still the old one, so the tab that writes now completes the folder. */
  async function writeBound(fs: Filesystem, mode: WriteMode): Promise<boolean> {
    assertMayPersist();
    const m = mirror;
    let wrote = false, failure: unknown; // the save queue reports only true/false
    const ok = await enqueueSave(FOLDER_QUEUE, FOLDER_LABEL, async () => {
      try { wrote = await writeNow(m, fs, mode); } catch (e) { failure = e; throw e; }
    });
    if (!ok) throw failure;
    return wrote;
  }
  /** Both the token and `archie.json` come last, so while a save runs they say nothing of it. Its second list does: that has
   *  the token of the save, and the store had ours before the list was there. Beside our own list, or none, a tool that
   *  syncs can have brought files of another computer. A folder that cannot be read says nothing here: the write says why. */
  async function isOthersSave(m: Mirror, fs: Filesystem): Promise<boolean> {
    const by = await whoSaves(fs);
    return by !== null && ((by !== undefined && by !== m.next) || await import("./library-tree.js").then((tree) => tree.hasOthersWork(fs)).catch(() => false));
  }
  async function writeNow(m: Mirror, anyFs: Filesystem, { by, overwrite = false }: WriteMode): Promise<boolean> {
    if (m !== mirror) return false;
    const fs = writerFs(anyFs);
    if (by === "autosave") {
      if (s.running > 0) return false; // a Save writes all of it next, or a replace is about to change the library
      if (s.binding.saved) return true; // a Save that was ahead in the queue wrote it
    }
    const isOthers = await isOthersSave(m, fs); // first: when that save ends meanwhile, the next two are its own
    const onDisk = await readMirrorToken(fs), marker = await readFolderMarker(fs);
    // Ours: both are as we left them, or as a write of ours that a crash cut off left them. What is there while we stored
    // none is not ours, and one of ours beside one of somebody else's is a copy that has come in part.
    const isTheirs = (onDisk !== null && onDisk !== s.binding.mirrorToken && onDisk !== m.next)
      || (marker !== m.marker && (marker === null ? onDisk !== null : marker !== m.nextMarker))
      || isOthers;
    // The writer refuses the folder of a newer Archie and says why. So it does not become the one that we know: after an
    // update the next write would take its content for ours.
    const isNewer = isOfNewerArchie(marker);
    if (isTheirs && !overwrite && !isNewer) { // Issue 25 row (c)
      s.stopped = "changed"; s.error = EXTERNAL_CHANGE_MSG;
      return false;
    }
    // Something deleted here goes from the folder only when that is ours. In somebody else's it can be theirs.
    if (isTheirs) { m.removals = []; m.owed = []; }
    if (!isNewer) { m.marker = marker; m.nextMarker = null; }
    if (!isNewer && onDisk !== null && onDisk !== s.binding.mirrorToken) {
      // The folder has the save that was cut off, or one that the person writes over. Until our stamp is there, that
      // token is the known one, so after a crash the next start goes on and does not ask. Another computer may know the
      // token too, so what we write now gets one of its own: with the same one, that computer would take our work for
      // its copy and write over it.
      if (onDisk === m.next) m.next = null;
      s.binding = { ...s.binding, mirrorToken: onDisk };
    }
    await deps.flushExhibit(); // it can count as an edit, so read the count after it
    // From its first file the folder is not whole, also when a Save writes again what it has. The store knows that first.
    callBehind();
    keepBinding();
    await storedLink();
    if (m !== mirror) return false;
    const at = readAt = edited;
    const { reassets } = m, removals = [...m.owed, ...m.removals];
    m.reassets = new Set(); // edits during the write collect here
    const removedExhibits = removals.flatMap((r) => (r.objId === undefined ? r.slug : []));
    const removedObjects = removals.flatMap(({ objId, ...r }) => (objId !== undefined ? { ...r, objId } : []));
    let written: Awaited<ReturnType<BindingDeps["writeToFolder"]>>;
    try {
      const plan: FolderWritePlan = { ...(by === "autosave" ? { leaveSame: true as const } : {}), ...(by === "autosave" && m.receipt ? { reuse: { receipt: m.receipt, reassets } } : {}), ...(m.next !== null ? { savedBy: m.next } : {}), removedExhibits, removedObjects };
      written = await deps.writeToFolder(beforeFolderMarker(fs, async (text) => {
        if (m !== mirror) return;
        m.nextMarker = text;
        keepBinding();
        await storedLink();
      }), plan);
      m.receipt = written.receipt;
      assertMayPersist(); // the writer goes on after an image that it could not store
    } catch (e) {
      if (m !== mirror) return false; // the person has left this folder
      // The next write tries the same again. It acquires the folder first, because the handle may be dead
      // (Issue 25 row d: moved, deleted, or access taken away).
      for (const slug of reassets) m.reassets.add(slug);
      if (e instanceof ReadOnlyTabError) throw e;
      m.fs = null;
      s.error = refusalIn(e) ?? `Your work is safe in this browser, but “${s.binding.name ?? "the folder"}” does not have your last changes. Try again: the browser may then ask for access to the folder. If you moved or renamed it, choose “Save as a new library”.`;
      throw e;
    }
    if (m !== mirror) return false;
    const token = m.next ?? newMirrorToken();
    const stamped = await writeMirrorToken(fs, token);
    if (m !== mirror) return false;
    // For the next write: what was deleted during this one, and what stays until its new place is written.
    const waits = (r: Removal) => !removals.includes(r) || !!written.waiting?.some((w) => w.slug === r.slug && w.objId === r.objId);
    m.removals = [...m.owed, ...m.removals].filter(waits);
    // What we wrote, and not what is there now: another computer's can have come since.
    m.owed = []; m.marker = m.nextMarker ?? m.marker; m.nextMarker = null;
    if (stamped) m.next = null;
    s.error = null; s.stopped = null;
    if (written.changed?.length) deps.tell(changedText(written.changed, s.binding.name), true, true);
    const { taken = [], inTheWay = [] } = written;
    await tellStaying(fs, (written.unproven ?? []).filter((path) => !inTheWay.includes(path))); // the error names the others
    if (m !== mirror) return false;
    const whole = taken.length + inTheWay.length === 0;
    settle(whole ? at : -1, stamped ? token : s.binding.mirrorToken);
    if (whole) return true;
    // The rest is in the folder. This part has to be written with its images, after the person made room for it.
    for (const slug of [...taken.map((e) => e.slug), ...inTheWay.flatMap((path) => (path.includes("/") ? path.split("/")[0]! : []))]) m.reassets.add(slug);
    const again = "save again";
    s.error = `Your work is safe in this browser, but “${s.binding.name ?? "the folder"}” does not have all of it. ${[...(taken.length > 0 ? [takenFoldersText(taken, again)] : []), ...(inTheWay.length > 0 ? [inTheWayText(inTheWay, again)] : [])].join(" ")}`;
    return false;
  }

  /** A write names only what it met, so the ones from before are looked at again. */
  async function tellStaying(fs: Filesystem, met: readonly string[]): Promise<void> {
    const root = await fs.root(), before: string[] = [];
    for (const path of s.staying) {
      const names = path.split("/"), leaf = names.pop()!;
      let dir: FsDirectory | null = root;
      for (const name of names) dir = await dir?.getDirectory(name).catch(() => null) ?? null;
      if (!met.includes(path) && await dir?.getFile(leaf).catch(() => null)) before.push(path);
    }
    const all = [...before, ...met], has = (paths: readonly string[]) => paths.length === s.staying.length && paths.every((path) => s.staying.includes(path));
    if (has(all)) return;
    s.staying = all;
    if (all.length > 0) deps.tell(staysText(all, s.binding.name), true, true, () => has(all));
  }

  /** Mirror the library to the bound folder, if it is behind (spike-0002). Fire-and-forget; it never prompts.
   *  A failure shows through `error` and the save queue, a stop through `stopped`. */
  async function autosave(): Promise<void> {
    if (known) await known;
    if (s.binding.kind !== "folder" || s.binding.saved || s.stopped === "changed" || autosaving || s.running > 0 || !mayPersist()) return;
    autosaving = true;
    let again = false;
    try {
      const fs = await reachFolder(false);
      // A write that left an exhibit out was a good one for the rest, so it counts when there is an edit after it.
      if (fs) again = await writeBound(fs, { by: "autosave" }) || edited !== readAt;
    } catch { /* already shown */ }
    finally {
      autosaving = false;
      // Edits during the write could not start one of their own. Not after a failure: a failing folder must not be
      // tried in a loop.
      if (again) void autosave();
    }
  }

  /** The library has this exhibit (again), so its directory stays. */
  function keepExhibit(slug: string) {
    const stays = (r: Removal) => r.objId === undefined && r.slug === slug;
    if (![...mirror.owed, ...mirror.removals].some(stays)) return;
    mirror.owed = mirror.owed.filter((r) => !stays(r));
    mirror.removals = mirror.removals.filter((r) => !stays(r));
    keepRemovals();
  }
  function remove(r: Removal) { touch(); mirror.removals.push(r); keepRemovals(); }

  /** Has the bound folder something with a name? A new exhibit takes another one then, because that can be the
   *  person's own. When the browser gives no access without a click, or the folder does not answer soon, nobody knows:
   *  a new exhibit does not wait for a disk, and the write itself looks again and leaves the folder alone. */
  async function namesInFolder(): Promise<(name: string) => boolean> {
    const m = mirror, names = new Set<string>(), same = (a: string) => a.normalize("NFC").toLowerCase();
    if (s.binding.kind === "folder" && !m.silent) {
      let late: ReturnType<typeof setTimeout> | undefined;
      const looked = (async () => {
        const fs = await reachFolder(false);
        if (fs) for await (const e of (await fs.root()).entries()) names.add(same(e.name));
      })().catch(() => {}).finally(() => { clearTimeout(late); m.silent = false; });
      await Promise.race([looked, new Promise<void>((done) => { late = setTimeout(() => { m.silent = true; done(); }, FOLDER_ANSWERS_MS); })]);
    }
    return (name) => names.has(same(name));
  }

  /** Tell the person that opening `name` failed, and why. A tab that lost the writer role has its own words. */
  function replaceFailed(name: string, e: unknown): void {
    if (e instanceof ReadOnlyTabError) throw e;
    console.error("Open failed:", e);
    const refusal = refusalIn(e);
    const reason = (typeof e === "string" ? e : e instanceof Error && e.message ? e.message : "something went wrong")
      .replace(/^That file couldn't be opened: /, "").replace(/\.$/, ""); // the zip reader starts with what is said here already
    deps.tell(refusal ? `Couldn't open “${name}”. ${refusal}` : `Couldn't open “${name}”: ${reason}. Your library was not changed.`);
  }
  /** Tell the person that `name` was opened without some of its media, and that it is not bound for that reason. */
  function openedWithGaps(name: string, count: number): void {
    const [files, are] = count === 1 ? ["1 media file", "is"] : [`${count} media files`, "are"];
    deps.tell(`Opened “${name}”, but ${files} in it couldn't be read and ${are} missing here. Archie has not linked this library to “${name}”, so that Save cannot replace what is there. To try again, open it again.`);
  }
  /** The person chose the folder that a library is in, as for a Save. Open that one. False = there is none. */
  async function openInside(fb: { fs: Filesystem; name: string; key: string }): Promise<boolean> {
    const { librariesInside, severalLibraries } = await import("./folder-place.js");
    const { folders, files } = await librariesInside(fb.fs).catch(() => ({ folders: [], files: [] }));
    const names = [...folders, ...files];
    if (names.length > 1) deps.tell(severalLibraries(`“${fb.name}”`, names));
    else if (folders[0] !== undefined) await openFolder(await folderIn(fb, folders[0]));
    else if (files[0] !== undefined) await deps.openFile(await (await (await fb.fs.root()).getFile(files[0])).getFile());
    return names.length > 0;
  }
  /** Replace the library in the browser with the one in a folder, and bind to that folder. The caller holds
   *  `busy`. `asItIs`: the person knows that the folder may not be complete, and opens it. */
  async function openFolder(fb: { fs: Filesystem; name: string; key: string }, asItIs = false): Promise<void> {
    await enqueueSave(FOLDER_QUEUE, FOLDER_LABEL, async () => {}); // a write that still runs may be to this very folder
    // This browser's own save stopped there. It has the rest, so it completes the folder, and there is nothing to ask.
    // Of somebody else's save it has nothing. That one can be running now, so the question below comes.
    if (s.binding.kind === "folder" && !s.binding.saved && s.stopped !== "changed" && await whoSaves(fb.fs) !== undefined
      && await isSameFolder(s.binding.handleKey, fb.key) && !(await isOthersSave(mirror, fb.fs))) {
      try { await writeBound(fb.fs, { by: "save" }); } catch { return; } // `error` says why
    }
    const token = await readMirrorToken(fb.fs), marker = await readFolderMarker(fb.fs); // before the content: a change after this must show
    // On its own: a part that did not load must not be read as a folder that is no library.
    const tree = await import("./library-tree.js").catch(() => null);
    if (!tree) { replaceFailed(fb.name, "part of Archie didn't load"); return; }
    let loaded: LoadedLibrary;
    // After the read: a save that ran meanwhile has changed the marker.
    const isWhole = async () => await tree.isWholeTree(fb.fs).catch(() => false) && marker === await readFolderMarker(fb.fs);
    try { loaded = await tree.loadLibrary(fb.fs); }
    catch (e) {
      // A disk that did not answer says nothing about what the folder holds. (A desktop file error is a string.)
      const isKnown = refusalIn(e) !== null || (!isNotFound(e) && (e instanceof DOMException || typeof e === "string"));
      if (!isKnown && await openInside(fb)) return;
      replaceFailed(fb.name, isKnown ? e : new NotAnArchieLibraryError(await isWhole()
        ? "That folder isn't an Archie library."
        : "A save to that folder has not ended, or not all of its files are here yet. Open Archie on the computer that saved it, wait until it says “Saved”, then try again."));
      return;
    }
    const whole = await isWhole();
    if (!whole && !asItIs) {
      const opens = await deps.confirmHalf(fb.name).catch((e: unknown) => { replaceFailed(fb.name, e); return false; });
      return opens ? openFolder(fb, true) : undefined; // read again: the rest can have come while the question was open
    }
    let missing: string[];
    try {
      if (!(await deps.confirmReplace(loaded, fb))) return;
      ({ missing } = await deps.replaceProjectFrom(loaded, fb.fs));
    }
    catch (e) { replaceFailed(fb.name, e); return; }
    if (missing.length > 0) { openedWithGaps(fb.name, missing.length); return; }
    if (await isWebsite(fb.fs)) {
      // A save writes earlier versions and deleted notes, and this folder is what goes online.
      deps.tell(`Opened a copy of the website in “${fb.name}”. Your changes do not go to that folder. Save your library in another folder, then publish the website again.`);
      return;
    }
    if (!whole) {
      // Not linked, so no autosave from here meets the rest of that save, and the computer that has it needs no question.
      deps.tell(`Opened “${fb.name}” as it is. Archie has not linked your library to that folder, so your changes do not go there. When the folder is complete, open it again.`);
      return;
    }
    bind({ kind: "folder", name: fb.name, handleKey: fb.key }, fb.fs);
    mirror.marker = marker;
    settle(edited, token ?? undefined);
    rememberRecent();
  }

  /** Save to the bound location, or establish one. `opts`: see `saveProject`. `opening`: the library that takes
   *  the place of this one next. */
  async function save(opts?: { name?: string; slugs?: string[] }, opening?: { key?: string }): Promise<void> {
    s.running++; s.error = null;
    let wrote = false;
    try {
      if (known) await known;
      // Before another library opens, its own folder is no place for this one, and nor is a folder that another
      // computer changed: Save writes over that only for a person who was told.
      const elsewhere = opening !== undefined && (s.stopped === "changed" || await isSameFolder(s.binding.handleKey, opening.key));
      if (s.binding.kind === "folder" && !elsewhere) {
        const overwrite = s.stopped === "changed"; // the person was told, and saves anyway
        const fs = await reachFolder(true); // first: the browser allows the question only soon after the click
        if (!fs) return;
        wrote = await writeBound(fs, { by: "save", overwrite });
        if (!wrote && s.stopped) return; // `error` says why
      } else {
        await deps.flushExhibit(); // flush the current exhibit's edits so the published tree is current
        if ((s.binding.kind === "unbound" || elsewhere) && canFolder) {
          const chosen = await pickFolderBinding();
          if (!chosen) return;
          if (opening && await isSameFolder(chosen.key, opening.key)) {
            void forgetFolderBinding(chosen.key);
            s.error = `“${chosen.name}” is the folder that you are opening. Choose another folder for this library.`;
            return;
          }
          const fb = await placeIn(chosen, deps.library(), "library").catch((e: Error) => { s.error = e.message; throw e; });
          if (!fb) return;
          // The new mirror has no removals: what was deleted while unbound was never written to this folder,
          // so an entry of that name there belongs to the user.
          bind({ kind: "folder", name: fb.name, handleKey: fb.key }, fb.fs);
          // Before the write, so that what the write has to say takes its place.
          deps.tell(`Archie saves your library in ${fb.inside !== undefined ? `a new folder, “${fb.name}”, inside “${fb.inside}”. Your other files there stay as they are.` : `the folder “${fb.name}”.`} This folder is for you. Do not put it online: “Export…” makes the website.`, true);
          wrote = await writeBound(fb.fs, { by: "save", overwrite: true });
        } else {
          const at = edited;
          if (!(await deps.downloadProjectZip(opts))) return; // declined the large-library zip → stay unsaved
          if ((opts?.slugs?.length ?? 0) > 0) return; // a subset copy is not this project's save file
          s.binding = { kind: "file", name: opts?.name?.trim() || s.binding.name || deps.zipName() };
          settle(at);
          wrote = true;
        }
      }
      if (!wrote) throw new Error("the folder was not written");
      rememberRecent();
    } catch (err) {
      // Worklist 0.1: a failed ⌘S/Save must be loud — the recovery card renders this.
      console.error("Save failed:", err);
      s.error ??= err instanceof ReadOnlyTabError ? err.message : "Couldn't save your library. Try again, or save it as a new copy to be safe.";
    } finally {
      s.running--;
      if (wrote) void autosave(); // edits that came in during the write
    }
  }

  return {
    // — reactive chrome state (live getters) —
    get binding(): Binding { return s.binding; },
    get recents(): RecentProject[] { return s.recents; },
    /** The bound copy lacks an edit. Always false while unbound: there is no copy to fall behind. */
    get dirty(): boolean { return s.binding.kind !== "unbound" && !s.binding.saved; },
    /** How many edits this visit made. */
    get edits(): number { return edited; },
    /** How many of them are in a copy of the whole library that was saved to disk. */
    get copied(): number { return copied; },
    /** A copy of the whole library reads it now. Call what this gives when the copy is on the disk. */
    copying(): () => void { const at = edited; return () => { copied = Math.max(copied, at); }; },
    get busy(): boolean { return s.running > 0; },
    get error(): string | null { return s.error; },
    get canFolder(): boolean { return canFolder; },
    /** Why folder autosave has stopped, or null. */
    get stopped(): FolderStop | null { return s.stopped; },

    /** Boot: restore recents + the active-binding DESCRIPTOR (continuity chip), with what it says of unsaved
     *  edits. We never auto-reload from disk without a gesture. */
    boot(): Promise<void> {
      s.recents = loadRecents();
      const m = mirror, at = edited;
      onLibraryRemovals(async (gone) => {
        if (known) await known;
        if (s.binding.kind !== "folder") return;
        touch();
        mirror.removals.push(...gone);
        keepBinding();
      });
      const show = ({ folderMarker, nextMarker, nextToken, removals = [], saved, ...last }: StoredBinding): boolean => {
        // A page can die between a change of library and the binding of the new one. The binding is then of a
        // library that is gone, and autosave would write this one over its only copy.
        const isOfThis = (last.library ?? null) === openLibraryId();
        s.binding = isOfThis ? last : { kind: "unbound" };
        if (isOfThis) { m.marker = folderMarker ?? null; m.nextMarker = nextMarker ?? null; m.next = nextToken ?? null; m.owed = removals; }
        return isOfThis && saved === true;
      };
      show(loadLastBinding());
      // The store's own record counts. Without one nobody knows if the copy has every change, so it is written again.
      const believe = (link: StoredBinding | null): void => {
        known = null;
        if (m !== mirror) return; // the person opened something meanwhile
        const isSaved = link !== null && show(link);
        if (isSaved && edited === at) s.binding = { ...s.binding, saved: true };
        else if (isSaved) keepLater = true;
        if (keepLater || !isKept(link)) { keepLater = false; keepBinding(); }
      };
      const link = linkSoFar();
      if (link !== undefined) believe(link);
      else known = storedLink().then(believe);
      const looked = known ?? Promise.resolve();
      // Issue 22 (docs/state/TABS.md): adopt another tab's recents write the instant it lands, so this tab
      // never saves its stale boot-time snapshot over a project another tab just opened (lost update).
      subscribeRecents((list) => { s.recents = list; });
      return looked;
    },
    /** Mark the Library unsaved-to-disk. */
    touch,
    dismissError() { s.error = null; },
    /** An opened .archie.zip is now this Library's canonical file (the open-zip path). */
    bindToFile(name: string) {
      bind({ kind: "file", name }, null);
      settle(edited);
      rememberRecent();
    },
    replaceFailed,
    openedWithGaps,

    /** Save to the bound location; if unbound, establish a binding (Save As). ⌘S / the Save button.
     *  `opts` (zip sinks only) carries the Save dialog's custom file name / exhibit subset. A PARTIAL
     *  save (a strict subset) deliberately does NOT clear `dirty` or rebind: the file on disk isn't
     *  the whole project, so calling it "saved" would let unsaved exhibits read as safe. The automatic
     *  safety flushes pass no opts and keep the full-library behavior. */
    async saveProject(opts?: { name?: string; slugs?: string[] }) {
      if (s.running === 0) await save(opts);
    },
    /** Save this library before `opening` replaces it. Resolves to why it could not, or null. It runs while
     *  that open holds `busy`. */
    async saveBefore(opening: { key?: string }): Promise<string | null> {
      await save(undefined, opening);
      return s.error;
    },

    /** Open a folder as the project: pick → loadLibrary ← FolderBinding.fs (FSA or Tauri) → replace OPFS project. */
    async openProjectFolder() {
      if (s.running > 0) return;
      const fb = await pickFolderBinding();
      if (!fb) return;
      s.running++; s.error = null;
      try {
        await openFolder(fb);
      } finally { s.running--; void autosave(); } // edits that came in while the present library stayed
    },

    /** Re-open a remembered project. Folder + reopenable → re-acquire its stored handle; else the caller
     *  falls back to the picker (browser security forbids silent file re-open — recents are hints). */
    async openRecent(r: RecentProject, fallbackToPicker: () => void) {
      if (s.running > 0) return;
      if (!(r.kind === "folder" && r.reopenable)) { fallbackToPicker(); return; }
      s.running++; s.error = null;
      try {
        const reb = await reopenFolderBinding(r.id, r.name, true);
        if (!reb) { deps.tell(`Couldn't reach “${r.name}”. Open it again, and allow the access that the browser asks for.`); return; }
        await openFolder(reb);
      } finally { s.running--; void autosave(); } // edits that came in while the present library stayed
    },

    /** Not for the folder bound now: the binding needs the stored handle. */
    forgetRecent(r: RecentProject) {
      if (r.id === s.binding.handleKey) return;
      s.recents = removeRecent(s.recents, r.id);
      saveRecents(s.recents);
      if (r.kind === "folder") void forgetFolderBinding(r.id);
    },

    /** Detach from disk → back to this-browser-only. Keeps the OPFS working copy (Close ≠ delete). */
    closeProject: detach,

    autosaveToFolder: autosave,
    namesInFolder,

    // — incremental dirty-set seams (spike-0002): the studio mutation sites tag what changed; the next folder
    //   write drains it. Each is also an edit. A slug in `reassets` reruns the asset-copy + DZI-tiling
    //   passes, which write what the folder does not have. Any other mark only says a write is due: that write
    //   makes all JSON and HTML again. So a change to an image's BYTES must mark its assets, or the folder keeps the
    //   old image until the next start. A new image under an old name is known by its size and its last 4 KB. —
    // Re-marking a slug for WRITING cancels any pending EXHIBIT removal of it (a remove-then-recreate in one
    // drain must not both write and delete the exhibit).
    // A removed object is not purged here when it comes back (Undo): the writer keeps what the library has.
    /** A note edit / exhibit-metadata edit — a write is due, with no byte passes. */
    markExhibitDirty(slug: string) { touch(); keepExhibit(slug); },
    /** An object added / an asset changed — also rerun that exhibit's asset-copy + tiling byte passes. */
    markAssetsDirty(slug: string) { touch(); keepExhibit(slug); mirror.reassets.add(slug); },
    /** An object removed — rewrite the exhibit's manifest AND prune the object's orphaned tree files. */
    markObjectRemoved(slug: string, objId: string, assetName?: string, originalName?: string, history?: string) {
      remove({ slug, objId, ...(assetName !== undefined ? { assetName } : {}), ...(originalName !== undefined ? { originalName } : {}), ...(history !== undefined ? { history } : {}) });
    },
    /** The same for one that an act made up itself. */
    markRemoved: remove,
    /** An exhibit removed — prune its whole `{slug}/` directory. */
    markExhibitRemoved(slug: string) { mirror.reassets.delete(slug); remove({ slug }); },
    /** Library-global metadata (title / rights) changed. */
    markLibraryDirty: touch,
  };
}
