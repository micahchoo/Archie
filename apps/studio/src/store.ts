// Studio working store (UX-Q1/Q2): the author's working copy persists to OPFS so work survives a
// reload. OPFS's root is a FileSystemDirectoryHandle, so the already-built FsaFilesystem wraps it
// directly — no new backend. Browser-only (OPFS) — verified in the browser, not headless.
//
// Layout (multi-exhibit, 2026-05-25):
//   {PROJECT}/id-scheme.json                     — object-id scheme, or the directory `lib-<id>` that holds the
//                                                   library after another one was opened over the first. All
//                                                   below is then in there (@render/core library-dir.ts)
//   {PROJECT}/library.json                       — authored structure (exhibit list + objects)
//   {PROJECT}/annotations/                       — the "sample" exhibit's annotations (LEGACY path,
//                                                   kept so pre-multi-exhibit work isn't orphaned)
//   {PROJECT}/exhibits/{slug}/annotations/       — every OTHER exhibit's annotations
// The persisted working-store SHAPES live in core now (Q-3 archie-persistence: the Viewer's live
// source reads the same format via loadWorkingLibrary). Re-exported under their original Studio
// names so import sites stay stable; this module remains the WRITER of the layout.
import { startPart } from "./missing-part.svelte.js";
import { MEDIA_DIRS, type MediaDir } from "./asset-store.js";
import {
  ASSET_PREFIX, THUMB_PREFIX, mapLimit,
  ID_SCHEME_MARKER_FILE,
  WORKING_IRI_BASE,
  assertNoLibraryYet,
  holdsLibrary,
  isNotFound,
  openLibraryDir,
  type Filesystem,
  type FsDirectory,
  type MigrateIdsResult,
  type WorkingObjectProvenance as ObjectProvenance,
  type WorkingObjectMeta as ObjectMeta,
  type WorkingExhibitMeta as ExhibitMeta,
  type WorkingLibraryMeta as LibraryMeta,
  readReadings,
} from "@render/core";
export type { ObjectProvenance, ObjectMeta, ExhibitMeta, LibraryMeta };
import { openLibraryId } from "./open-library.js";
import { PROJECT } from "./opfs-project.js";
import { libraryIsStored, storingLibrary } from "./parked-library.js";
import { hasParkedNotes, keepParkedNotes, unparkNotes } from "./parked-notes.js";
import { assertMayPersist } from "./save-queue.svelte.js";
// Archie-623e Phase 2 — the flip. The resident store is a native folder on desktop, OPFS on web; every
// opener below routes through this ONE accessor instead of opening OPFS directly (web byte-identical).
import { noEditDir, residentRootFs, residentProjectDir, residentStoreRoot, residentProjectAtRoot, residentExternallyChanged, restampResident } from "./resident-store.js";

const SAMPLE_SLUG = "sample";
/** CURRENT_ID_SCHEME of the engine, whose module stays out of the first load. object-id-migration.test.ts compares them. */
export const PRESENT_IDS = 2;

/** The stable identity of Studio's single OPFS working library — the fixed path all tabs of this origin
 *  share. Used as the cross-tab single-writer lock name (ISSUES.md Issue 22 / docs/state/TABS.md). */
export const WORKING_STORE_ID = PROJECT;
export { assertLibraryStays } from "./resident-store.js";

/**
 * ADR-0026 object-id migration at the resident-store boundary (Archie-8439 — trigger 1 studio-open,
 * `migrateLibraryDir` in migrate-ids.ts is trigger 2, archive adoption). Runs the render-core engine over the OPFS working store: a
 * legacy (scheme-1) store is rewritten IN PLACE to the composed global scheme behind its
 * snapshot-then-marker protocol; a store already on the current scheme is a no-op pass-through.
 *
 * Returns the engine's report, or null when there is nothing to migrate. The engine
 * NEVER throws for a corrupt page (it skips-and-reports); a thrown error here is a genuine fs failure
 * and is left to PROPAGATE — a half-migrated store must not boot a session, and a torn run leaves the
 * marker absent (reads as legacy) so the next boot re-runs it idempotently.
 *
 * `fs` defaults to the resident root; it is injectable ONLY so the studio-open trigger can be tested over
 * a MemoryFilesystem (there is no OPFS/folder in the headless test env). Production always uses the default.
 *
 * Rooting (Archie-623e Phase 2): on the desktop folder-canonical store the folder root IS the project, so
 * the engine descends NO `{PROJECT}` subdir (`projectAtRoot`); web/OPFS keeps the subdir. An INJECTED fs
 * (tests) is always project-subdir-shaped, so it takes the default rooting.
 */
export async function migrateResidentStoreIds(fs?: Filesystem, checkOnly = false): Promise<MigrateIdsResult | null> {
  const rootFs = fs ?? (await residentRootFs());
  if (!rootFs) return null;
  const projectAtRoot = !fs && residentProjectAtRoot();
  if (await hasPresentIds(rootFs, projectAtRoot)) return null;
  const { migrateIds } = await startPart(import("./migrate-ids.js")); // before the first change
  return migrateIds(rootFs, { checkOnly, projectAtRoot });
}
/** The answer of nearly every start, without the engine, which is no part of the first load: no library yet, or one whose
 *  marker says that all of it is done (`migrateLibraryObjectIds` writes it last, and says the same of it). */
async function hasPresentIds(fs: Filesystem, projectAtRoot: boolean): Promise<boolean> {
  const root = await fs.root();
  let project: FsDirectory;
  try { project = projectAtRoot ? root : await root.getDirectory(PROJECT); } catch { return true; } // no store at all
  const { dir } = await openLibraryDir(project); // it says so when a library is there and cannot be reached
  let marker: { idScheme?: unknown; notesAt?: unknown } | null;
  try { marker = JSON.parse(new TextDecoder().decode(await (await dir.getFile(ID_SCHEME_MARKER_FILE)).readable())) as typeof marker; }
  // No marker, or a damaged one. A list that cannot be read is not for the migration: the start looks at it again, and says what is wrong.
  catch { return !(await holdsLibrary(dir).catch(() => false)); }
  return marker?.idScheme === PRESENT_IDS && marker.notesAt === WORKING_IRI_BASE;
}

/**
 * The directory holding one exhibit's logs. The "sample" exhibit keeps the LEGACY project-root location
 * so work authored before the multi-exhibit refactor is not orphaned; every other exhibit lives under
 * `exhibits/{slug}/`. With `create` false a missing segment throws.
 */
export async function exhibitDir(project: FsDirectory, slug: string, create: boolean): Promise<FsDirectory> {
  if (slug === SAMPLE_SLUG) return project;
  return (await project.getDirectory("exhibits", { create })).getDirectory(slug, { create });
}

/** The OPFS annotations directory for one exhibit (creating if needed). Null if OPFS is unsupported. */
export async function openExhibitAnnotationsDir(slug: string): Promise<FsDirectory | null> {
  const project = await residentProjectDir();
  if (!project) return null;
  return (await exhibitDir(project, slug, true)).getDirectory("annotations", { create: true });
}

/**
 * The OPFS STRUCTURE directory for one exhibit (creating if needed) — the section rev-log's home
 * (spine/structure-persist.ts writes `history/` inside it), a SIBLING of the annotations dir so the
 * two logs live side by side per exhibit. Called by the structure session (archie.structureRevlog on).
 * Null if OPFS is unsupported.
 */
export async function openExhibitStructureDir(slug: string): Promise<FsDirectory | null> {
  const project = await residentProjectDir();
  if (!project) return null;
  return (await exhibitDir(project, slug, true)).getDirectory("structure", { create: true });
}

/**
 * The READ-ONLY sibling of openExhibitStructureDir: open an exhibit's structure dir only if it
 * already exists — NEVER creating it (or any parent). Null when absent or OPFS is unsupported.
 * The publish/export leg (Archie-aef4) probes with this, flag-independent: emission is driven by
 * log EXISTENCE, and an exhibit that never authored under archie.structureRevlog must not grow an
 * empty structure/ dir just because the library was published.
 */
export async function openExhibitStructureDirIfExists(slug: string): Promise<FsDirectory | null> {
  const project = await residentProjectDir(false);
  // A folder save deletes the folder's history when this says null, so null must mean "looked, and found none".
  if (!project) throw new Error("this browser has no storage to read section history from");
  try {
    return await (await exhibitDir(project, slug, false)).getDirectory("structure");
  } catch (e) {
    if (!isNotFound(e)) throw e;
    return null; // some segment absent — this exhibit has no persisted structure log
  }
}

const LIST = "library.json";
/** The list as the last start had it, for the day that LIST is lost (last-list.ts). It never names what the person has
 *  deleted or hidden since: saveLibraryMeta removes it first. */
export const LAST_LIST = "library.json.last";
const SET_ASIDE = ".corrupt";

/**
 * A corrupt authored sidecar reads as "absent" (JSON.parse throws → the loader returns empty), which
 * would then let the next save overwrite it and destroy the authored structure for good. Before an
 * overwrite, if the existing file is present but unparseable, copy it aside to `{name}.corrupt` so the
 * unreadable-but-maybe-recoverable bytes survive. No-op when the file is absent or parses cleanly.
 *
 * A file without text is set aside too. A power cut can empty a real library, and the copy then says that its
 * pictures are not unused. Only in a store that holds nothing else it is a first write that never ended: a reload
 * in the first moment of a first visit. Only a person removes the copy (unused-media.ts removeDamagedCopy).
 */
async function snapshotIfUnparseable(dir: FsDirectory, name: string): Promise<void> {
  let bytes: ArrayBuffer;
  try {
    bytes = await (await dir.getFile(name)).readable();
  } catch (e) {
    if (!isNotFound(e)) throw e; // unreadable, not absent: overwriting it would leave no copy
    return; // absent — nothing to protect
  }
  const text = new TextDecoder().decode(bytes);
  if (text === "" && !(await holdsMoreThan(dir, [name, ID_SCHEME_MARKER_FILE]))) return;
  if (name === LIST ? listIn(text) : parses(text)) return; // a normal overwrite is safe
  await setAside(dir, name, bytes);
}
export async function setAside(dir: FsDirectory, name: string, bytes: ArrayBuffer): Promise<void> {
  if (isBlank(new TextDecoder().decode(bytes)) && await holds(dir, name + SET_ASIDE)) return; // that one can have text
  const w = await (await dir.getFile(name + SET_ASIDE, { create: true })).writable();
  await w.write(bytes);
  await w.close();
  console.warn(`[store] ${name} could not be read; its bytes are in ${name}.corrupt.`);
}
/** A file that a power cut emptied has no text, or only NULs. */
export const isBlank = (text: string): boolean => /^[\s\0]*$/.test(text);
export function parses(text: string): boolean {
  try { JSON.parse(text); return true; } catch { return false; }
}
/** The library in `text`, or null: anything without a list of exhibits is a damaged file. */
export function listIn(text: string): LibraryMeta | null {
  try {
    const meta = JSON.parse(text) as LibraryMeta | null;
    return Array.isArray(meta?.exhibits) ? meta : null;
  } catch { return null; }
}

export async function holds(dir: FsDirectory, name: string): Promise<boolean> {
  try { await dir.getFile(name); return true; } catch (e) { if (isNotFound(e)) return false; throw e; }
}
/** Is there any file but these? A directory without files does not count: to open an exhibit makes some. Nor does a
 *  hidden one: on the desktop Archie, the system and a sync program put some in the library folder. */
async function holdsMoreThan(dir: FsDirectory, names: readonly string[]): Promise<boolean> {
  for await (const { name, kind } of dir.entries()) {
    if (name.startsWith(".") || names.includes(name)) continue;
    if (kind === "file" || await holdsMoreThan(await dir.getDirectory(name), [])) return true;
  }
  return false;
}
const PEAKS = "assets-peaks"; // drawn again from the sound, also for an example
/** The same for the directory `name` of `dir`, which can be absent. */
export async function holdsWorkIn(dir: FsDirectory, name: string): Promise<boolean> {
  try {
    const within = await dir.getDirectory(name);
    if (name !== "exhibits") return await holdsMoreThan(within, [PEAKS]);
    for await (const { name: slug, kind } of within.entries()) if (kind === "directory" && await holdsWorkIn(within, slug)) return true;
    return false;
  } catch (e) {
    if (isNotFound(e)) return false;
    throw e;
  }
}
/** The exhibits whose address is `base`, or begins with it and a dash, and that have something stored. The list need
 *  not name them: it can have been lost, and a deleted exhibit leaves its media. */
export async function storedAddresses(base: string): Promise<Set<string>> {
  const stored = new Set<string>();
  const isLike = (slug: string) => slug === base || slug.startsWith(`${base}-`);
  try {
    for (const [slug, notes] of Object.entries(await loadPendingNotes())) if (isLike(slug) && notes.length > 0) stored.add(slug);
    const exhibits = await (await residentProjectDir(false))?.getDirectory("exhibits");
    if (!exhibits) return stored;
    const like: string[] = [];
    for await (const { name, kind } of exhibits.entries()) if (kind === "directory" && isLike(name)) like.push(name);
    for (const slug of like) if (await holdsWorkIn(exhibits, slug)) stored.add(slug);
  } catch (e) {
    if (!isNotFound(e)) throw e;
  }
  return stored;
}

/** library.json has no list of exhibits, or it is gone. */
export class DamagedListError extends Error {
  override name = "DamagedListError";
  constructor(
    /** What the file holds. Null: there is no file. */
    readonly bytes: ArrayBuffer | null,
    /** It lost all its text and is where the first library of a browser is, so it can be a first visit that stopped. */
    readonly canBeFirstVisit: boolean,
  ) { super("Archie can't read your list of exhibits. Reload to try again."); }
}

/** Read the authored library structure. Null if OPFS unsupported, or if nothing is stored yet. Throws DamagedListError
 *  when something is stored and the list is not there to be read. */
export async function loadLibraryMeta(): Promise<LibraryMeta | null> {
  const project = await residentProjectDir();
  if (!project) return null;
  const bytes = await readLibraryBytes(project); // unreadable throws: null would let boot persist the defaults over it
  const text = bytes && new TextDecoder().decode(bytes);
  const meta = text === null ? null : listIn(text);
  if (!meta) {
    const first = openLibraryId() === null, blank = isBlank(text ?? "");
    const alone = blank && !(await holdsMoreThan(project, [LIST]));
    if (first || alone) await assertNoLibraryYet((await residentStoreRoot())!);
    // A library that is not in the first layout was whole when it was opened.
    if (!alone) throw new DamagedListError(bytes, first && blank);
  }
  libraryIsStored(text);
  named = meta && namedIn(meta);
  // A library that was imported before colours were checked at import can still have one that is no colour.
  for (const exhibit of meta?.exhibits ?? []) if (exhibit.readings) exhibit.readings = readReadings(exhibit.readings);
  return meta;
}

/**
 * An out-of-band writer (a sync tool over $APPDATA, or a process the single-instance plugin didn't
 * catch) changed the resident folder this session — refusing to blind-overwrite it (Phase 5b). Reload
 * to re-adopt the folder's version as the session baseline, then saves resume.
 */
export class ResidentExternalChangeError extends Error {
  override name = "ResidentExternalChangeError";
  constructor() {
    super("The library folder was changed outside Archie (a sync tool or another process). Reload to load its version — your work is safe. Saving was paused to avoid mixing versions.");
  }
}

/** What the stored list names. Null: not known. */
let named: Set<string> | null = null;
/** Each exhibit that a visitor can find, each item with its file, each section. */
const namedIn = ({ exhibits }: LibraryMeta) => new Set(exhibits.flatMap(({ slug, unlisted, objects, sections }) =>
  [slug, ...(unlisted ? [] : [`${slug} /`]), ...(objects ?? []).map((o) => `${slug} ${o.id} ${String(o.source)}`), ...(sections ?? []).map((s) => `${slug} ${s.id}`)]));

/** Persist the authored library structure. No-op if OPFS unsupported. `isNoEdit`: Archie notes something for itself, so a
 *  linked folder is not behind. */
export async function saveLibraryMeta(meta: LibraryMeta, isNoEdit = false): Promise<void> {
  const resident = await residentProjectDir();
  if (!resident) return;
  const project = isNoEdit ? noEditDir(resident) : resident;
  // Phase 5b (desktop defense-in-depth): library.json is the working-store commit point. If the resident
  // folder's generation token no longer matches ours, an out-of-band writer touched it — THROW rather
  // than blind-overwrite (surfaces via the normal save-error chrome; a reload re-baselines). Web: no-op.
  if (await residentExternallyChanged()) throw new ResidentExternalChangeError();
  await snapshotIfUnparseable(project, "library.json");
  const now = namedIn(meta);
  // The spare copy must not name what goes now. When it cannot be removed, the save goes on, because new work is worth
  // more: nothing opens that copy without a person, and the next save tries again.
  const kept = (!named || [...named].some((name) => !now.has(name)))
    && await project.remove(LAST_LIST).then(() => false, (e: unknown) => !isNotFound(e));
  const text = JSON.stringify(meta, null, 2);
  await storingLibrary(text, () => writeLibraryText(project, text));
  if (!kept) named = now;
  await restampResident(); // Archie reclaimed the folder — re-stamp so the next commit's check passes
}
export async function readLibraryBytes(project: FsDirectory, name = LIST): Promise<ArrayBuffer | null> {
  try {
    return await (await project.getFile(name)).readable();
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}
/** The library.json, or its copy `name`, of the library in `project`, which need not be the stored one. Null when there is none. */
export async function readLibraryText(project: FsDirectory, name = LIST): Promise<string | null> {
  const bytes = await readLibraryBytes(project, name);
  return bytes && new TextDecoder().decode(bytes);
}
/** Write it. */
export async function writeLibraryText(project: FsDirectory, text: string, name = LIST): Promise<void> {
  const w = await (await project.getFile(name, { create: true })).writable();
  await w.write(text);
  await w.close();
}

// --- pending notes (coordinate-free imports awaiting "Place on image"; Archie-79c0 sub-cycle B) ---
// A CSV may carry note TEXT without pixel regions. Such notes can't enter the annotation log (it refuses
// degenerate geometry — session.ts), so they're staged in a project-level sidecar, keyed by exhibit slug,
// until the author draws each one's box in the editor. NOT authored structure (kept out of library.json /
// the published library) — purely editor scratch that survives a reload. One small JSON, whole-map I/O.

/** A note imported with text but no region yet. `id` keys it for tray selection/removal. */
export interface PendingNote {
  id: string;
  objectId: string;
  comment: string;
  tags: string[];
  reading?: string;
}

export const PENDING_FILE = "pending-notes.json";
/** The names of the damaged copies that `snapshotIfUnparseable` makes. */
export const DAMAGED_COPIES: readonly string[] = ["library.json", PENDING_FILE].map((name) => name + SET_ASIDE);

/** Read every exhibit's pending notes (slug → list). Empty map on first run / OPFS-unsupported. */
export async function loadPendingNotes(): Promise<Record<string, PendingNote[]>> {
  const project = await residentProjectDir(false);
  if (!project) return {};
  let bytes: ArrayBuffer;
  try {
    bytes = await (await project.getFile(PENDING_FILE)).readable();
  } catch (e) {
    if (!isNotFound(e)) throw e; // unreadable: {} would let the next save drop every other exhibit's notes
    return {}; // absent — no coordinate-free import has happened
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, PendingNote[]>;
  } catch {
    console.warn("[store] pending-notes.json is present but unparseable; treating as empty until it is replaced (a .corrupt copy is kept on the next save).");
    return {};
  }
}

/** Persist the pending-notes sidecar (slug → list). No-op if OPFS unsupported. */
export async function savePendingNotes(map: Record<string, PendingNote[]>): Promise<void> {
  const project = await residentProjectDir();
  if (!project) return;
  await snapshotIfUnparseable(project, PENDING_FILE);
  const file = await project.getFile(PENDING_FILE, { create: true });
  const w = await file.writable();
  await w.write(JSON.stringify(map, null, 2));
  await w.close();
}

// Imported assets live in asset-store.ts and media-files.ts; re-exported here for existing importers.
export {
  ASSET_PREFIX,
  isAsset,
  AssetReadFailedError,
  readAssetUrl,
  residentAssetUrl,
  readThumbUrl,
} from "./asset-store.js";
export {
  saveAssetFile,
  saveOriginalFile,
  saveThumbFile,
  copyMediaFrom,
  storedThumbNames,
  readPeaks,
  savePeaks,
  assetSize,
  readAssetBlob,
  readOriginalBlob,
  readThumbBytes,
} from "./media-files.js";

/** Remove `name` from `dir`; no-op when it is not there. A browser refuses to remove a file that a save has
 *  open, so that refusal is tried again while the save ends. Any other failure rejects. */
export async function removeWhenFree(dir: FsDirectory, name: string, tries = 40): Promise<void> {
  try {
    await dir.remove(name);
  } catch (e) {
    if (isNotFound(e)) return;
    if (tries <= 1 || !(e instanceof DOMException) || e.name !== "NoModificationAllowedError") throw e;
    await new Promise((resolve) => setTimeout(resolve, 50));
    await removeWhenFree(dir, name, tries - 1);
  }
}

/**
 * Remove an exhibit's `{sub}` dir through the resident seam (folder on desktop, OPFS on web). No-op if
 * nothing is stored (absent dir chain / no store). A failure rejects: every page in the directory
 * is read back, so one that stays behind returns in the next exhibit with this slug.
 */
async function removeExhibitSubdir(slug: string, sub: string): Promise<void> {
  try {
    const project = await residentProjectDir(false);
    if (project) await removeWhenFree(await exhibitDir(project, slug, false), sub);
  } catch (e) {
    if (!isNotFound(e)) throw e;
  }
}

/**
 * Remove an exhibit's annotations dir so it reseeds from code on next open. Used when a bundled
 * default exhibit's definition changed (e.g. a fixture was re-imported) and its stale persisted
 * notes must be discarded. No-op if nothing is stored.
 */
export async function clearExhibitAnnotations(slug: string): Promise<void> {
  assertMayPersist(); // the parked notes are not in the store, so its own check cannot save them
  unparkNotes(slug); // or the next exhibit under this slug would receive them
  await removeExhibitSubdir(slug, "annotations");
}

/**
 * Remove an exhibit's structure/ dir (the section rev-log's home — openExhibitStructureDir) on
 * exhibit delete, the structure sibling of clearExhibitAnnotations above (Archie-2a9a, deliverable
 * 2). Deliberately FLAG-INDEPENDENT: the dir may exist from a previous archie.structureRevlog
 * session even when the flag is now off, and exhibit ids are deterministic (`ex-${slug}`), so a
 * lingering log would be inherited wholesale by the next exhibit created under the same slug.
 * No-op if nothing is stored (absent dir / no store).
 */
export async function clearExhibitStructure(slug: string): Promise<void> {
  await removeExhibitSubdir(slug, "structure");
}

/** Did somebody write in this exhibit: is there a note, a section's history, or a note that waits for a place? What cannot
 *  be read counts. Titles and details are in the list, and not asked here. */
export async function holdsWriting(slug: string): Promise<boolean> {
  if (hasParkedNotes(slug)) return true;
  try {
    if (((await loadPendingNotes())[slug] ?? []).length > 0) return true;
    const project = await residentProjectDir(false);
    if (!project) return false;
    const dir = await exhibitDir(project, slug, false);
    return await holdsWorkIn(dir, "annotations") || await holdsWorkIn(dir, "structure");
  } catch (e) {
    return !isNotFound(e);
  }
}

/** Remove the media of these exhibits, so that their addresses are free again. Only for exhibits that nobody can bring
 *  back: a deleted one keeps its media, because its Undo puts back only the list and the logs. By the names that the
 *  items have, so a file that the person put there stays (ADR-0029). What stays does no harm: its address is then taken. */
export async function removeOwnMedia(gone: readonly ExhibitMeta[]): Promise<void> {
  try {
    // Asked for once: this is the directory of the library that is open now, also when another one is opened meanwhile.
    const exhibits = await (await residentProjectDir(false))?.getDirectory("exhibits");
    if (exhibits) await mapLimit(gone.filter((e) => e.slug !== SAMPLE_SLUG), 8, (e) => removeMediaOf(exhibits, e));
  } catch (e) {
    if (!isNotFound(e)) console.warn("[store] files of an undone import stay behind", e);
  }
}
async function removeMediaOf(exhibits: FsDirectory, { slug, objects }: ExhibitMeta): Promise<void> {
  const within = (at: FsDirectory, name: string) => at.getDirectory(name).catch((e: unknown) => { if (isNotFound(e)) return null; throw e; });
  const dir = await within(exhibits, slug);
  if (!dir) return;
  const after = (prefix: string, ref: string | undefined) => (ref?.startsWith(prefix) ? [ref.slice(prefix.length)] : []);
  const own: Record<MediaDir, string[]> = {
    assets: objects.flatMap((o) => after(ASSET_PREFIX, o.source)),
    "assets-thumb": objects.flatMap((o) => after(THUMB_PREFIX, o.thumbnail)),
    "assets-original": objects.flatMap((o) => o.provenance?.originalName ?? []),
  };
  const isEmpty = async (at: FsDirectory) => { for await (const _ of at.entries()) return false; return true; };
  for (const sub of MEDIA_DIRS) {
    const media = await within(dir, sub);
    if (!media) continue;
    for (const name of own[sub]) await removeWhenFree(media, name);
    if (await isEmpty(media)) await removeWhenFree(dir, sub);
  }
  if (await isEmpty(dir)) await removeWhenFree(exhibits, slug);
}

type KeptDir = Map<string, ArrayBuffer | KeptDir>;
async function readDir(dir: FsDirectory): Promise<KeptDir> {
  const kept: KeptDir = new Map(), reads: Promise<unknown>[] = [];
  for await (const { name, kind } of dir.entries()) {
    const read = kind === "directory" ? dir.getDirectory(name).then(readDir) : dir.getFile(name).then((f) => f.readable());
    reads.push(read.then((content) => kept.set(name, content)));
  }
  await Promise.all(reads);
  return kept;
}
async function writeDir(dir: FsDirectory, kept: KeptDir): Promise<void> {
  await Promise.all([...kept].map(async ([name, content]) => {
    if (content instanceof Map) return writeDir(await dir.getDirectory(name, { create: true }), content);
    const w = await (await dir.getFile(name, { create: true })).writable();
    await w.write(content);
    await w.close();
  }));
}

/** Read what `clearExhibitStructure` and `clearExhibitAnnotations` delete, byte for byte. The result writes it
 *  back, for the Undo of a deleted exhibit. */
export async function keepExhibitLogs(slug: string): Promise<() => Promise<void>> {
  const kept: [sub: string, content: KeptDir][] = [];
  for (const sub of ["annotations", "structure"]) {
    let dir: FsDirectory;
    try {
      const project = await residentProjectDir(false);
      if (!project) continue;
      dir = await (await exhibitDir(project, slug, false)).getDirectory(sub);
    } catch (e) {
      if (!isNotFound(e)) throw e;
      continue; // nothing stored
    }
    kept.push([sub, await readDir(dir)]);
  }
  const parkAgain = keepParkedNotes(slug);
  return async () => {
    const project = await residentProjectDir();
    if (project) for (const [sub, content] of kept) {
      await writeDir(await (await exhibitDir(project, slug, true)).getDirectory(sub, { create: true }), content);
    }
    parkAgain();
  };
}

/**
 * Does an exhibit's annotations dir hold anything? Templates never save (the isTemplate gate in
 * save()), so stored annotations mean a USER worked here — the boot reconcile must not clear them
 * when a bundled-default slug is reclaimed (a sunset slug can spend time as a user exhibit). Reads
 * through the resident seam (folder on desktop, OPFS on web); absent chain / no store → false.
 */
export async function exhibitHasAnnotations(slug: string): Promise<boolean> {
  try {
    const project = await residentProjectDir(false);
    if (!project) return false;
    const ann = await (await exhibitDir(project, slug, false)).getDirectory("annotations");
    for await (const _ of ann.entries()) return true;
    return false;
  } catch (e) {
    if (isNotFound(e)) return false; // nothing stored for this exhibit
    // Boot clears the annotations of an exhibit that answers false, so doubt has to answer true.
    console.warn(`[store] could not read the stored annotations of "${slug}"; keeping the exhibit.`, e);
    return true;
  }
}
