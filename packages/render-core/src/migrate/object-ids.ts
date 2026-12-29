// Object-id migration engine (Archie-8c10) — the five-class, in-place, fs-seam rewrite that carries a
// library from the legacy exhibit-LOCAL object-id scheme (`o1`, `o2`, …; ADR-0001 drift, id-reuse bug —
// see object-id.ts) to the library-GLOBAL composed scheme (`<exhibitId>.<ordinal>`). Platform-free: it
// runs on any Filesystem backend (OPFS/FSA/Tauri/zip/memory), rewrites the library IN PLACE keeping the
// FULL history — every version, every tombstone — and the DAG shape (rev/parent/version/logicalId) exactly.
//
// EXACTLY FIVE classes of id-bearing data carry an object id; nothing else is touched (assets/thumbnails
// are name-keyed and never move):
//   1. object metas          — library.json `exhibits[].objects[].id`
//   2. annotation targets    — the canvas-IRI tail `…/canvas/<objId>` on every page (heads.json + history/*)
//   3. in-body `archie:` refs — `[text](archie:<slug>/#/o/<objId>)` inside note/annotation bodies
//   4. section object refs   — `SectionRecord.objectId` through the structure history log
//   5. pending-notes sidecar — `pending-notes.json` `{slug: [{ objectId }]}`
//
// DETERMINISTIC mapping (object-id.ts, the ONLY detector/composer): a legacy id `id` under exhibit `E`
// becomes `composeLegacyObjectId(E, id)`; a non-legacy id (already composed, or a ULID) passes through
// UNTOUCHED (`isLegacyObjectId` is the sole gate). This is what makes the whole engine idempotent —
// re-running over already-composed ids is a no-op per field.
//
// SAFETY protocol (render-core-data-integrity rule 1 — content first, marker LAST):
//   • SNAPSHOT FIRST: the pre-rewrite id-bearing tree is copied verbatim into `pre-migration/` before a
//     single byte is rewritten (kept until the USER deletes it — never by this engine). The copy is made at
//     the first rewrite, so a library in which nothing is old gets no copy, only the marker. Assets are
//     excluded (never rewritten). A COMPLETE snapshot (its `snapshot-complete.json` sentinel is present)
//     is KEPT, never clobbered by a re-run; a partial one is recopied. So a library that has one from an
//     earlier migration gets no new copy when only its note addresses change.
//   • REWRITE the five classes in place.
//   • MARKER LAST: `id-scheme.json` (`{ idScheme: 2, notesAt }`) is the sole COMMIT POINT, written last. A torn
//     migration (crash before the marker) leaves the marker ABSENT, so the library reads as un-migrated
//     (legacy scheme) and the next run re-does it idempotently — already-rewritten composed ids pass
//     through, and the preserved snapshot is not re-taken.
//
// CORRUPT-TOLERANCE (rule 2 — corrupt ≠ absent): a page the tolerant readers would skip-and-report is
// skipped-and-reported HERE too — a JSON file that fails to parse is left byte-identical, recorded in
// `result.corrupt`, and the run CONTINUES. Corruption is never converted into silence (a rewritten-empty
// page) nor into a whole-run abort. The corrupt page also sits verbatim in the snapshot.
//
// This module only provides the engine; Studio triggers it (apps/studio/src/store.ts `migrateResidentStoreIds`).

import { isLegacyObjectId, composeLegacyObjectId } from "../object-id.js";
import { remapArchieRefs, type LinkTarget } from "../link/link.js";
import { objIdFromCanvasId } from "../iiif/canvas-id.js";
import { toWorkingAddress } from "./note-addresses.js";
export { toWorkingAddresses } from "./note-addresses.js"; // here, so that index.ts and with it the bytes of the reader stay the same
import { WORKING_IRI_BASE, WORKING_PROJECT } from "../publish/working.js";
import { ID_SCHEME_MARKER_FILE, newerArchie, openLibraryDir } from "../publish/library-dir.js";
import { writeJson } from "../spine/page-store.js";
import { mapLimit } from "../concurrency.js";
import { copyDir } from "../fs/copy-tree.js";
import { isNotFound, type Filesystem, type FsDirectory } from "../fs/seam.js";
import type { CarryDisposition } from "../model/carry.js";

/** The legacy exhibit-local object-id scheme — the state of a library with no `id-scheme.json` marker. */
export const LEGACY_ID_SCHEME = 1;
/** The library-global composed object-id scheme this engine migrates TO. */
export const CURRENT_ID_SCHEME = 2; // 3 is taken: publish/library-dir.ts
/** The verbatim pre-migration snapshot directory (kept until the user deletes it). Made only when a file changes. */
export const PRE_MIGRATION_DIR = "pre-migration";
/** The snapshot's COMPLETION sentinel, written LAST inside `pre-migration/` — the copy's commit point.
 *  Directory existence alone is not proof of a complete multi-file copy (a crash mid-copy leaves a
 *  partial snapshot); the sentinel is. Present ⇒ a trustworthy snapshot to keep; absent ⇒ recopy. */
export const SNAPSHOT_SENTINEL_FILE = "snapshot-complete.json";

// The legacy "sample" exhibit keeps its annotations/structure at the PROJECT ROOT
// (`{project}/annotations`, `{project}/structure`) instead of `exhibits/{slug}/…` — a fixed layout fact
// mirrored from apps/studio/src/store.ts (the writer) and publish/working.ts (the reader), both of which
// hard-code the same private constant.
const SAMPLE_SLUG = "sample";
const HISTORY_DIR = "history";
const INDEX_FILE = "index.json";
const LIBRARY_FILE = "library.json";
const HEADS_FILE = "heads.json";
const PENDING_FILE = "pending-notes.json";
/** Studio's spare copy of the list. Its ids would be of the old scheme, so it goes, and the next start makes a new one. */
const LAST_LIST_FILE = "library.json.last";
// Excluded from the snapshot: the snapshot dir itself (don't recurse into it), and the name-keyed asset
// trees (never rewritten — copying their bytes would just bloat the backup). And the words that Studio keeps while
// an author types: a backup must not hold unfinished words.
const SNAPSHOT_SKIP = new Set([PRE_MIGRATION_DIR, "assets", "assets-thumb", "assets-original", "typing.json", LAST_LIST_FILE]);

/** History pages in progress at once. Each is a small file, and the time goes into the trips to the store. */
const PAGES_AT_ONCE = 8;

type WriteJson = (dir: FsDirectory, name: string, data: unknown) => Promise<void>;
const decode = (b: ArrayBuffer): string => new TextDecoder().decode(b);

export interface MigrateIdsOptions {
  /** Working-store root directory name. Default `WORKING_PROJECT`. */
  project?: string;
  /**
   * When true, the working store IS the filesystem root — there is NO `project` subdir to descend into
   * (`project` is ignored). This is the Tauri folder-canonical layout where the library folder itself is
   * the project (Archie-623e Phase 2); OPFS/web keeps the `{PROJECT}` subdir (default false).
   */
  projectAtRoot?: boolean;
  /** Refuse a store that a newer Archie wrote, and change nothing. For a tab that may not write. */
  checkOnly?: boolean;
}

/** Resolve the project directory per the rooting mode — the folder root itself (projectAtRoot), else the
 *  `{project}` subdir. One helper so readIdScheme and migrateLibraryObjectIds root identically. */
async function openProjectDir(fs: Filesystem, opts: MigrateIdsOptions): Promise<FsDirectory> {
  const root = await fs.root();
  return opts.projectAtRoot === true ? root : root.getDirectory(opts.project ?? WORKING_PROJECT);
}

/** A JSON file the index/tree referenced but that could not be parsed — skipped and reported, never
 *  rewritten (corrupt ≠ absent, rule 2). The path is relative to the project root. */
export interface CorruptMigrationFile {
  path: string;
  reason: string;
}

/** Per-class count of id fields actually rewritten (legacy → composed). Zero across the board on a
 *  pass-through / already-composed re-run. */
export interface RewriteCounts {
  libraryObjects: number;
  /** Section `objectId`s rewritten in library.json (the DEFAULT structure home — rev-log flag OFF). */
  librarySectionObjectIds: number;
  annotationTargets: number;
  /** `archie:` object refs remapped in note bodies AND section prose (both cross-link mapped). */
  bodyLinks: number;
  /** Section `objectId`s rewritten in the flag-ON structure history log pages. */
  sectionObjectIds: number;
  pendingNotes: number;
}

export interface MigrateIdsResult {
  /** True iff this call performed the id migration (scheme was legacy and a library existed); false for a store
   *  already on `CURRENT_ID_SCHEME`, also when its notes got their working addresses now, or a no-store project. */
  migrated: boolean;
  fromScheme: number;
  toScheme: number;
  /** True iff this call created `pre-migration/`; false when it was already present (kept), when nothing had to
   *  change, or when no migration ran. */
  snapshotCreated: boolean;
  rewrites: RewriteCounts;
  corrupt: CorruptMigrationFile[];
  /** Why some notes of a store with the present ids could not get their working addresses now, or the marker could not
   *  be written. The library can be opened, and the next call does the rest. */
  notesLeft?: unknown;
}

const zeroCounts = (): RewriteCounts => ({ libraryObjects: 0, librarySectionObjectIds: 0, annotationTargets: 0, bodyLinks: 0, sectionObjectIds: 0, pendingNotes: 0 });

/** Read a project's object-id scheme from its marker. Absent OR unparseable ⇒ `LEGACY_ID_SCHEME` (a
 *  corrupt marker reads as un-migrated, so the idempotent engine simply re-runs). Production
 *  triggers do not call this (the engine gates itself); tests use it to check the commit point. */
export async function readIdScheme(fs: Filesystem, opts: MigrateIdsOptions = {}): Promise<number> {
  try {
    return (await readMarker((await openLibraryDir(await openProjectDir(fs, opts))).dir)).idScheme;
  } catch {
    return LEGACY_ID_SCHEME; // no project dir at all
  }
}

/** `notesAt`: the base of the addresses that all notes were brought to. An Archie from before it leaves it out. */
async function readMarker(projectDir: FsDirectory): Promise<{ idScheme: number; notesAt?: unknown }> {
  try {
    const data = JSON.parse(decode(await (await projectDir.getFile(ID_SCHEME_MARKER_FILE)).readable())) as { idScheme?: unknown; notesAt?: unknown };
    return { idScheme: typeof data.idScheme === "number" ? data.idScheme : LEGACY_ID_SCHEME, notesAt: data.notesAt };
  } catch {
    return { idScheme: LEGACY_ID_SCHEME }; // absent / unparseable
  }
}

/**
 * Migrate a working store's object ids from the legacy exhibit-local scheme to the composed global scheme,
 * IN PLACE across all five id-bearing classes, behind the snapshot-then-marker safety protocol. In the same pass over
 * the note pages it brings each note to the working address of its item (note-addresses.ts). A store on
 * `CURRENT_ID_SCHEME` whose notes were not brought there yet gets that part only. Idempotent:
 * a store whose marker says both is a pass-through (no snapshot, no rewrites); a torn prior run
 * re-completes without clobbering its snapshot. Returns a report of what changed. Never throws for a corrupt
 * page — it is skipped, reported, and left byte-identical. A write that fails throws while ids are old; with the
 * present ids it is reported as `notesLeft`. Throws, with a message for the author, for a
 * store that a newer Archie wrote.
 */
export async function migrateLibraryObjectIds(fs: Filesystem, opts: MigrateIdsOptions = {}): Promise<MigrateIdsResult> {
  const passThrough = (fromScheme: number): MigrateIdsResult => ({
    migrated: false, fromScheme, toScheme: fromScheme, snapshotCreated: false, rewrites: zeroCounts(), corrupt: [],
  });

  let projectDir: FsDirectory;
  try {
    projectDir = await openProjectDir(fs, opts);
  } catch {
    return passThrough(LEGACY_ID_SCHEME); // no working store here — nothing to migrate
  }
  projectDir = (await openLibraryDir(projectDir)).dir; // throws when the library is there and cannot be reached

  // Before library.json: a newer Archie may store it in a form that this version cannot read.
  const { idScheme: fromScheme, notesAt } = await readMarker(projectDir);
  if (fromScheme > CURRENT_ID_SCHEME) throw newerArchie();

  if (opts.checkOnly) return passThrough(fromScheme);

  // library.json is the source of truth for slug → exhibitId; an absent OR corrupt one means we cannot
  // build the exhibit-id map (and must not clobber), so we treat the store as nothing-to-migrate. (A
  // corrupt library.json would already read as an empty library everywhere else — the studio keeps a
  // `.corrupt` aside; we do not touch it here.)
  let libraryRaw: LibraryShape | null;
  try {
    libraryRaw = JSON.parse(decode(await (await projectDir.getFile(LIBRARY_FILE)).readable())) as LibraryShape | null;
  } catch {
    return passThrough(fromScheme);
  }

  const exhibits = libraryRaw?.exhibits;
  if (!Array.isArray(exhibits)) return passThrough(fromScheme); // damaged too, although it parses

  const oldIds = fromScheme !== CURRENT_ID_SCHEME;
  if (!oldIds && notesAt === WORKING_IRI_BASE) return passThrough(fromScheme);
  if (oldIds && await projectDir.getFile(LAST_LIST_FILE).then(() => true, (e: unknown) => { if (isNotFound(e)) return false; throw e; })) await projectDir.remove(LAST_LIST_FILE);

  const exhibitIdBySlug = new Map<string, string>();
  for (const ex of exhibits) {
    if (ex && typeof ex.slug === "string" && typeof ex.id === "string") exhibitIdBySlug.set(ex.slug, ex.id);
  }

  const counts = zeroCounts();
  const corrupt: CorruptMigrationFile[] = [];

  // The cross-link mapper (class 3): an in-body / in-prose `archie:` object ref names its TARGET exhibit
  // by SLUG, so its objectId is composed under THAT exhibit's id (not the enclosing exhibit's). A dangling
  // slug (target exhibit absent from library.json) is left unresolved — we cannot compose without its id.
  const mapCrossLink = (t: LinkTarget): LinkTarget => {
    if (!oldIds || t.objectId === undefined || !isLegacyObjectId(t.objectId)) return t;
    const exhibitId = exhibitIdBySlug.get(t.exhibitSlug);
    if (exhibitId === undefined) return t;
    counts.bodyLinks++;
    return { ...t, objectId: composeLegacyObjectId(exhibitId, t.objectId) };
  };

  // --- SNAPSHOT FIRST (kept if already complete — first snapshot wins) -------------------------------
  // Taken just before the first write, so a library that needs no change is not copied. Every write except the
  // marker goes through `write`. A complete copy from an earlier migration is kept and no new one is made, so for the
  // note addresses it can be older than the notes. What protects those is that each page is replaced as a whole and
  // each version keeps its id. Pages are rewritten several at a time, so they wait for one shared copy.
  let snapshot: Promise<boolean> | undefined;
  const write: WriteJson = async (dir, name, data) => {
    await (snapshot ??= ensureSnapshot(projectDir));
    await writeJson(dir, name, data);
  };

  // --- 1. object metas + sections-in-library.json (the DEFAULT structure home — the structure rev-log
  //        is flag-OFF by default, so sections live ONLY here unless the flag is on). Each section carries
  //        an `objectId` and `prose` (markdown that can embed `archie:` object refs); `start` (a media
  //        fragment) is left alone. -------------------------------------------------------------------
  let libraryChanged = false;
  for (const ex of oldIds ? exhibits : []) {
    if (!ex || typeof ex.id !== "string") continue;
    if (Array.isArray(ex.objects)) {
      for (const obj of ex.objects) {
        if (obj && typeof obj.id === "string" && isLegacyObjectId(obj.id)) {
          obj.id = composeLegacyObjectId(ex.id, obj.id);
          counts.libraryObjects++;
          libraryChanged = true;
        }
      }
    }
    if (Array.isArray(ex.sections)) {
      for (const sec of ex.sections) {
        if (!isObject(sec)) continue;
        if (typeof sec.objectId === "string" && isLegacyObjectId(sec.objectId)) {
          sec.objectId = composeLegacyObjectId(ex.id, sec.objectId);
          counts.librarySectionObjectIds++;
          libraryChanged = true;
        }
        if (typeof sec.prose === "string") {
          const next = remapArchieRefs(sec.prose, mapCrossLink); // increments counts.bodyLinks on a hit
          if (next !== sec.prose) {
            sec.prose = next;
            libraryChanged = true;
          }
        }
      }
    }
  }
  if (libraryChanged) await write(projectDir, LIBRARY_FILE, libraryRaw);

  let notesLeft: unknown;
  try {
    // --- 2 + 3 (annotations) & 4 (structure), per exhibit ---------------------------------------------
    for (const [slug, exhibitId] of exhibitIdBySlug) {
      const mapObjId = (id: string): string => (oldIds && isLegacyObjectId(id) ? composeLegacyObjectId(exhibitId, id) : id);
      const objects = exhibits.find((ex) => ex?.slug === slug)?.objects; // with the new ids
      const ids = new Set((Array.isArray(objects) ? objects : []).map((o) => o?.id).filter((id) => typeof id === "string"));
      const mapIri = (iri: string): string => toWorkingAddress(mapCanvasIri(iri, mapObjId), slug, ids);
      const annDir = await exhibitSubdir(projectDir, slug, "annotations");
      if (annDir) await rewriteAnnotationsDir(annDir, `exhibits/${slug}/annotations`, mapIri, mapCrossLink, counts, corrupt, write);
      if (!oldIds) continue;
      const structDir = await exhibitSubdir(projectDir, slug, "structure");
      if (structDir) await rewriteStructureDir(structDir, `exhibits/${slug}/structure`, exhibitId, mapCrossLink, counts, corrupt, write);
    }

    // --- 5. pending-notes sidecar ---------------------------------------------------------------------
    if (oldIds) await rewritePendingNotes(projectDir, exhibitIdBySlug, counts, corrupt, write);

    // --- MARKER LAST (the commit point) ---------------------------------------------------------------
    await writeJson(projectDir, ID_SCHEME_MARKER_FILE, { idScheme: CURRENT_ID_SCHEME, notesAt: WORKING_IRI_BASE });
  } catch (e) {
    // Half-changed ids would part notes from their items. An old address does no harm: whoever reads a log brings it to
    // the working one (toWorkingAddresses). And without a snapshot no id was old: only the marker is missing, as in each
    // library that was made here and is opened for the first time. So a full disk must not keep the library closed; the
    // next start tries again.
    if (oldIds && snapshot) throw e;
    notesLeft = e;
  }

  return { migrated: oldIds, fromScheme, toScheme: CURRENT_ID_SCHEME, snapshotCreated: (await snapshot?.catch(() => false)) ?? false, rewrites: counts, corrupt, ...(notesLeft !== undefined ? { notesLeft } : {}) };
}

// --- raw JSON shapes (structural — we touch only id fields, preserving every other byte incl. the DAG) --

interface LibraryShape {
  exhibits?: Array<{ id?: unknown; slug?: unknown; objects?: Array<{ id?: unknown }>; sections?: unknown[] } & Record<string, unknown>>;
}

/** The sole id-bearing field carried on a {@link LinkTarget} at the class-3 boundary. Rule-3 sentinel: a
 *  NEW object-id-bearing field on LinkTarget fails this compile until it is classified here AND handled in
 *  `mapCrossLink`. `objectId` is the migrated field; the rest pass through untouched (non-object refs and
 *  identifiers this migration does not rewrite). */
const _linkTargetIdCarry = {
  exhibitSlug: "carry", // names the target exhibit — used to resolve, not rewritten
  noteLogicalId: "carry", // a ULID, not an object id
  objectId: "carry", // ← the class-3 field the migration remaps when legacy
  rangeId: "carry", // a section id, not an object id
  xywh: "carry",
  t: "carry", // a moment in a recording
} satisfies Record<keyof LinkTarget, CarryDisposition>;

/** Open `{project}/{sub}` for the sample exhibit, else `{project}/exhibits/{slug}/{sub}`. Null if the
 *  directory does not exist (this exhibit never authored that layer). */
async function exhibitSubdir(projectDir: FsDirectory, slug: string, sub: string): Promise<FsDirectory | null> {
  try {
    if (slug === SAMPLE_SLUG) return await projectDir.getDirectory(sub);
    return await (await (await projectDir.getDirectory("exhibits")).getDirectory(slug)).getDirectory(sub);
  } catch {
    return null;
  }
}

/**
 * Read → transform → write one JSON file, PER-FILE corrupt-tolerant. Absent ⇒ no-op. Unparseable ⇒ left
 * byte-identical + recorded in `corrupt` (never rewritten to silence). `transform` mutates the parsed
 * value and returns whether anything changed; the file is rewritten only when it did.
 */
async function rewriteJsonFile(
  dir: FsDirectory,
  name: string,
  path: string,
  transform: (data: unknown) => boolean,
  corrupt: CorruptMigrationFile[],
  write: WriteJson,
): Promise<void> {
  let raw: ArrayBuffer;
  try {
    raw = await (await dir.getFile(name)).readable();
  } catch {
    return; // absent
  }
  let data: unknown;
  try {
    data = JSON.parse(decode(raw));
  } catch (e) {
    corrupt.push({ path, reason: e instanceof Error ? e.message : String(e) });
    return; // corrupt ≠ absent: skip-and-report, leave the bytes as they are
  }
  if (transform(data)) await write(dir, name, data);
}

/** Run `job` for the pages of a history directory, several at a time. It throws the first failure, after the jobs
 *  in progress have ended (`mapLimit` does not wait for them), so nothing is written behind the caller's back. */
async function eachPage(histDir: FsDirectory, job: (name: string) => Promise<void>): Promise<void> {
  const names: string[] = [];
  for await (const e of histDir.entries()) {
    if (e.kind === "file" && e.name.endsWith(".json") && e.name !== INDEX_FILE) names.push(e.name);
  }
  const failures: unknown[] = [];
  await mapLimit(names, PAGES_AT_ONCE, async (name) => {
    if (failures.length > 0) return;
    try { await job(name); } catch (e) { failures.push(e); }
  });
  if (failures.length > 0) throw failures[0];
}

/** Rewrite an exhibit's whole annotation store: every history page, and the list that an older Archie left. `index.json` (a
 *  logicalId→url map, no object ids) is left alone. */
async function rewriteAnnotationsDir(
  annDir: FsDirectory,
  path: string,
  mapIri: (iri: string) => string,
  mapCrossLink: (t: LinkTarget) => LinkTarget,
  counts: RewriteCounts,
  corrupt: CorruptMigrationFile[],
  write: WriteJson,
): Promise<void> {
  const transform = (data: unknown): boolean => transformAnnotationPage(data, mapIri, mapCrossLink, counts);
  await rewriteJsonFile(annDir, HEADS_FILE, `${path}/${HEADS_FILE}`, transform, corrupt, write);
  let histDir: FsDirectory;
  try {
    histDir = await annDir.getDirectory(HISTORY_DIR);
  } catch {
    return;
  }
  await eachPage(histDir, (name) => rewriteJsonFile(histDir, name, `${path}/${HISTORY_DIR}/${name}`, transform, corrupt, write));
}

/** Rewrite one annotation page's `items[]`: the canvas IRI on every target (class 2) and the
 *  `archie:` object refs in every textual body (class 3). Non-page JSON is left unchanged. */
function transformAnnotationPage(
  data: unknown,
  mapIri: (iri: string) => string,
  mapCrossLink: (t: LinkTarget) => LinkTarget,
  counts: RewriteCounts,
): boolean {
  if (!isObject(data) || !Array.isArray(data.items)) return false;
  let changed = false;
  for (const item of data.items) {
    if (!isObject(item)) continue;
    if (rewriteTarget(item, mapIri, counts)) changed = true;
    if (rewriteBody(item, mapCrossLink, counts)) changed = true;
  }
  return changed;
}

/** Rewrite the canvas IRI of a target that is a string, a `{ source }` object, or an array of either. */
function rewriteTarget(rec: Record<string, unknown>, mapIri: (iri: string) => string, counts: RewriteCounts): boolean {
  const t = rec.target;
  if (Array.isArray(t)) {
    let changed = false;
    t.forEach((v, i) => {
      const [next, hit] = mapTargetValue(v, mapIri);
      if (hit) {
        t[i] = next;
        counts.annotationTargets++;
        changed = true;
      }
    });
    return changed;
  }
  const [next, hit] = mapTargetValue(t, mapIri);
  if (hit) {
    rec.target = next;
    counts.annotationTargets++;
    return true;
  }
  return false;
}

/** Map one target value's canvas IRI. Returns `[nextValue, changed]`. A string target is the bare canvas
 *  IRI; a `W3CSpecificResource` carries it in `.source`. */
function mapTargetValue(v: unknown, mapIri: (iri: string) => string): [unknown, boolean] {
  if (typeof v === "string") {
    const next = mapIri(v);
    return [next, next !== v];
  }
  if (isObject(v) && typeof v.source === "string") {
    const src = v.source;
    const next = mapIri(src);
    if (next !== src) return [{ ...v, source: next }, true];
  }
  return [v, false];
}

/** Rewrite the trailing object-id segment of a canvas IRI `…/canvas/<objId>`. Not a canvas IRI, or a
 *  non-legacy tail, ⇒ returned unchanged. `objIdFromCanvasId` (the one derivation) extracts the tail. */
function mapCanvasIri(iri: string, mapObjId: (id: string) => string): string {
  if (!iri.includes("/canvas/")) return iri;
  const tail = objIdFromCanvasId(iri);
  const mapped = mapObjId(tail);
  return mapped === tail ? iri : iri.slice(0, iri.length - tail.length) + mapped;
}

/** Rewrite `archie:` object refs inside a record's body (single body or array; textual bodies only). */
function rewriteBody(rec: Record<string, unknown>, mapCrossLink: (t: LinkTarget) => LinkTarget, counts: RewriteCounts): boolean {
  const before = counts.bodyLinks;
  const body = rec.body;
  const bodies = Array.isArray(body) ? body : body === undefined ? [] : [body];
  for (const b of bodies) {
    if (isObject(b) && typeof b.value === "string") {
      b.value = remapArchieRefs(b.value, mapCrossLink);
    }
  }
  return counts.bodyLinks !== before;
}

/** Rewrite an exhibit's structure history (flag-ON path): `items[].objectId` AND `items[].prose` archie:
 *  refs on every page. `index.json` is left alone. */
async function rewriteStructureDir(
  structDir: FsDirectory,
  path: string,
  exhibitId: string,
  mapCrossLink: (t: LinkTarget) => LinkTarget,
  counts: RewriteCounts,
  corrupt: CorruptMigrationFile[],
  write: WriteJson,
): Promise<void> {
  let histDir: FsDirectory;
  try {
    histDir = await structDir.getDirectory(HISTORY_DIR);
  } catch {
    return;
  }
  const transform = (data: unknown): boolean => transformStructurePage(data, exhibitId, mapCrossLink, counts);
  await eachPage(histDir, (name) => rewriteJsonFile(histDir, name, `${path}/${HISTORY_DIR}/${name}`, transform, corrupt, write));
}

function transformStructurePage(data: unknown, exhibitId: string, mapCrossLink: (t: LinkTarget) => LinkTarget, counts: RewriteCounts): boolean {
  if (!isObject(data) || !Array.isArray(data.items)) return false;
  let changed = false;
  for (const item of data.items) {
    if (!isObject(item)) continue;
    if (typeof item.objectId === "string" && isLegacyObjectId(item.objectId)) {
      item.objectId = composeLegacyObjectId(exhibitId, item.objectId);
      counts.sectionObjectIds++;
      changed = true;
    }
    if (typeof item.prose === "string") {
      const next = remapArchieRefs(item.prose, mapCrossLink); // increments counts.bodyLinks on a hit
      if (next !== item.prose) {
        item.prose = next;
        changed = true;
      }
    }
  }
  return changed;
}

/** Rewrite `pending-notes.json` — `{ slug: [{ objectId }] }`. Each slug's notes compose under that slug's
 *  exhibit id; a note under an unknown slug is left unresolved (no exhibit id to compose with). `objectId`
 *  is the ONLY id-bearing field on a PendingNote (id/comment/tags/reading carry no object id); a pending
 *  note has no region yet, so there is no canvas-IRI target here to rewrite. */
async function rewritePendingNotes(
  projectDir: FsDirectory,
  exhibitIdBySlug: Map<string, string>,
  counts: RewriteCounts,
  corrupt: CorruptMigrationFile[],
  write: WriteJson,
): Promise<void> {
  const transform = (data: unknown): boolean => {
    if (!isObject(data)) return false;
    let changed = false;
    for (const [slug, list] of Object.entries(data)) {
      const exhibitId = exhibitIdBySlug.get(slug);
      if (exhibitId === undefined || !Array.isArray(list)) continue;
      for (const note of list) {
        if (isObject(note) && typeof note.objectId === "string") {
          if (isLegacyObjectId(note.objectId)) {
            note.objectId = composeLegacyObjectId(exhibitId, note.objectId);
            counts.pendingNotes++;
            changed = true;
          }
        }
      }
    }
    return changed;
  };
  await rewriteJsonFile(projectDir, PENDING_FILE, PENDING_FILE, transform, corrupt, write);
}

// --- snapshot (verbatim copy of the id-bearing tree; assets excluded, never re-taken) -----------------

/**
 * Copy the id-bearing tree into `pre-migration/` BEFORE any rewrite, under its OWN marker-last discipline.
 * Returns false (copies nothing) iff a COMPLETE snapshot already exists (dir + `snapshot-complete.json`) —
 * the first complete snapshot is kept, never clobbered by a re-run. A dir present WITHOUT the sentinel is a
 * TORN prior copy (a crash mid-copy): it is re-copied (overwriting the partial — the live tree is still
 * un-migrated at snapshot time, so recopying the current bytes is correct), and the sentinel is written
 * LAST as the copy's commit point. Directory existence alone is never the commit point of a multi-file copy.
 */
async function ensureSnapshot(projectDir: FsDirectory): Promise<boolean> {
  try {
    const existing = await projectDir.getDirectory(PRE_MIGRATION_DIR);
    await existing.getFile(SNAPSHOT_SENTINEL_FILE); // throws if the sentinel is absent (torn/partial)
    return false; // complete snapshot present — keep it
  } catch {
    // absent, or present-but-partial (no sentinel) — (re)take it below
  }
  try {
    const snapDir = await projectDir.getDirectory(PRE_MIGRATION_DIR, { create: true });
    await copyDir(projectDir, snapDir, (name) => SNAPSHOT_SKIP.has(name)); // overwrites any partial copy; the full file set is a superset of a partial one
    await writeJson(snapDir, SNAPSHOT_SENTINEL_FILE, { complete: true }); // COMMIT POINT — written LAST
  } catch (e) {
    // A part of a copy is of no use, and on a full disk it takes the space that the person's next note needs.
    if ((e as Error | null)?.name === "QuotaExceededError") await projectDir.remove(PRE_MIGRATION_DIR).catch(() => {});
    throw e;
  }
  return true;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}
