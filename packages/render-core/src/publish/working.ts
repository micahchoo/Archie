// The WORKING-STORE read seam (Q-3 archie-persistence): read the Studio's working copy — the
// project layout the Studio persists (OPFS unbound / FSA folder) — back through the Filesystem
// seam, so any same-origin app can consume the author's library WITHOUT a publish step. The
// Viewer's live source is the consumer: one canonical store, two apps; `publishLibrary` (site.ts)
// stays the durability projection ("on the web, citable"), this is the live read ("only you can
// see this, in this browser").
//
// Layout (mirrors apps/studio/src/store.ts, the writer — core owns the FORMAT knowledge now):
//   {project}/library.json                       — authored structure (WorkingLibraryMeta)
//   {project}/annotations/                       — the "sample" exhibit's annotations (LEGACY
//                                                   pre-multi-exhibit location, kept by the writer)
//   {project}/exhibits/{slug}/annotations/       — every OTHER exhibit's annotations
//   {project}/exhibits/{slug}/assets/{name}      — imported display masters
import { isNotFound, type Filesystem, type FsDirectory, type FsFile } from "../fs/seam.js";
// The ONE classified absent-vs-failed traversal — getAsset/getThumbnail collapse their hand-rolled walks onto it.
import { tryGetFile, tryResolveDirectory } from "../fs/resolve.js";
import type { AsAdded, Library, Section, Reading, RightsFields, MediaType, LayoutType } from "../model/model.js";
import type { TileSourceDescriptor } from "../iiif/resolve.js";
import type { OrientationTransform } from "../exif/orientation.js";
import type { AnnotationLog } from "../wadm/types.js";
import { asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import { readAnnotationsReport, AnnotationsCorruptError } from "../spine/persist.js";
import type { Exhibit, AObject } from "../model/model.js";
import { readReadings } from "../model/colour.js";
import type { CarryDisposition } from "../model/carry.js";
import { assertNoLibraryYet, openLibraryDir } from "./library-dir.js";
import { WORKING_PROJECT } from "./working-place.js";
import { mapLimit, PUBLISH_CONCURRENCY } from "../concurrency.js";

export { LIVE_CHANNEL, WORKING_PROJECT } from "./working-place.js";

/**
 * The working-store IRI namespace — the base Studio mints canvas / annotation-target IRIs against
 * (`{WORKING_IRI_BASE}{slug}/canvas/{id}`), and the SAME base the Viewer's live source MUST project
 * with (`initLiveSource`): `publishLibrary` groups heads by `targetSource === {baseUrl}{slug}/canvas/{id}`,
 * so a mismatch silently drops EVERY live annotation. This is an internal IDENTIFIER namespace only —
 * never fetched, never published; the published tree uses the real deploy origin (archie.config.json,
 * `published-base.ts`). DISTINCT from the published base on purpose — shared here so the Studio writer
 * and the live reader are one source of truth and can't drift (they were equal-by-coincidence before).
 */
export const WORKING_IRI_BASE = "https://archie.demo/";

const SAMPLE_SLUG = "sample"; // its annotations live at the LEGACY {project}/annotations/ path

/** EXIF display-master provenance: the original is preserved, this records the
 *  transform that produced the upright master `source` points at. Absent for non-baked imports. */
export interface WorkingObjectProvenance {
  /** EXIF Orientation (2..8) read from the original. */
  exifOrientation: number;
  /** The geometric transform baked into the display master. */
  transform: OrientationTransform;
  /** The preserved-original file name in the exhibit's `assets-original/` dir. */
  originalName: string;
}

/** A persisted object (authored structure). Carries `RightsFields` (per-object credit/license). */
export interface WorkingObjectMeta extends RightsFields {
  id: string;
  source: string;
  label: string;
  /** Optional description/caption — projects to the Canvas `summary`. */
  summary?: string;
  width?: number;
  height?: number;
  /** Media kind — "image" (default, OSD) vs "sound"/"video" (the temporal AvEditor). */
  mediaType?: MediaType;
  /** MIME type of the source (e.g. image/jpeg) — projects to the Canvas body `format`. Round-trip slot
   *  (Issue 21): recovered on import via `objectsFromManifest`, so `libraryToWorking` must keep it or a
   *  covered-import→republish drops the declared MIME. */
  format?: string;
  /** Preserved-original filename (the EXIF display-master citation master, `assets-original/{name}`).
   *  Round-trip slot (Issue 21) separate from `provenance` — a `Library` reconstructed from a published
   *  tree carries `originalName` but NOT the full `provenance` (exifOrientation+transform), so this slot
   *  lets the import→republish round trip keep the citation ref without inventing a fake provenance. */
  originalName?: string;
  /** The name of the file as it came in (see `AObject.fileName`). */
  fileName?: string;
  /** Seconds — for sound/video objects. */
  duration?: number;
  /** Geo-annotation extension (DESIGN.md): when set, this object is a slippy-map basemap — mounted as a
   *  bounded OSD pixel raster, geo-annotated with pins/regions. The explicit classification hint (a
   *  `{z}/{x}/{y}` template can't be inferred from `source`; DESIGN.md R1). Absent for normal media. */
  tileSource?: TileSourceDescriptor;
  /** Baked sized thumbnail path `/assets-thumb/{name}` (grid-overview load perf) — set at Studio import
   *  for an imported raster; the publish projection copies its bytes and rewrites it to the published URL. */
  thumbnail?: string;
  /** Hidden from visitors (see `AObject.hidden`). */
  hidden?: true;
  provenance?: WorkingObjectProvenance;
  /** How many quarters to the right the author turned the picture since it came; absent = 0. A copy from before the turn
   *  has its notes on the old places, and `turnBetween` brings them to these. */
  turned?: 1 | 2 | 3;
  /** Another file took the place of the first one (see `AObject.replaced`). */
  replaced?: string;
  /** The picture file as it came in (see `AObject.asAdded`). */
  asAdded?: AsAdded;
}

/** A persisted exhibit (authored structure). Carries `RightsFields` (exhibit-level credit/license). */
export interface WorkingExhibitMeta extends RightsFields {
  id: string;
  slug: string;
  title: string;
  /** Optional exhibit description — projects to the Manifest `summary`. */
  summary?: string;
  /** Cover image URL for the Gallery card (UX-Q7). Round-trip slot (Issue 21): recovered on import via
   *  exhibits.json/loadLibrary, so `libraryToWorking` must keep it or a covered `.archie.zip` import +
   *  republish makes the covers the viewer renders (`Gallery.svelte`) VANISH. */
  cover?: string;
  /** The item that the author chose as the cover (see `Exhibit.coverItem`). */
  coverItem?: string;
  /** UNLISTED lever (Archie-77b2 / Archie-bdc0): when `true`, the exhibit stays reachable by direct URL but
   *  drops out of the public hall + sitemap (see `Exhibit.unlisted`). The Studio's unlist toggle writes it
   *  HERE, so `workingToLibrary` projects it onto the published card AND `libraryToWorking` carries it back
   *  on import — before Archie-bdc0 the library→working side NAMED-DROPPED it, so a Studio import→republish
   *  silently RE-LISTED a hidden exhibit. Absent = LISTED (the default; zero change for existing exhibits). */
  unlisted?: boolean;
  /** @deprecated (ADR-0016) The leading surface is now a pure function of content — `resolveLayout`
   *  always DERIVES the type and IGNORES this field. Kept OPTIONAL only for read-tolerance of legacy
   *  stored data (harmless when present); the Studio MUST NOT write it. Remove once no stored exhibit
   *  carries it. */
  layout?: LayoutType;
  /** RESERVED (reading-MODE axis) — v1.1 pacing variant. Unused in v1. */
  mode?: string;
  objects: WorkingObjectMeta[];
  /** Ordered narrative sections (the authored spine; IIIF Ranges at publish). */
  sections?: Section[];
  /** The exhibit's curated Readings (interpretive passes; ADR-0007). */
  readings?: Reading[];
  /** When the author last changed this exhibit or its notes (ISO), for Studio's "Recently changed" sort. Absent on
   *  one that has not been changed since Archie began to keep it. */
  changedAt?: string;
  /** The present versions in the section history (`rev`) when `sections` was made from it, as a database page has the
   *  number of the last log record in it. It tells which of the two is newer (docs/adr/0032, rule 7). Absent = not known. */
  sectionsFrom?: string[];
  /** Bundled defaults only — forking ("Keep a copy") strips it, so PRESENCE marks an EXAMPLE. */
  seedVersion?: number;
}

/** The authored library structure persisted at `{project}/library.json`. */
export interface WorkingLibraryMeta extends RightsFields {
  title?: string;
  summary?: string;
  exhibits: WorkingExhibitMeta[];
}

/** Spread the present `RightsFields` (credit/license + descriptive metadata) off a working meta —
 *  every level of the mapping projects its authored rights. Empty `metadata` ([]) is dropped like a
 *  blank credit — absent and empty are the same authored state. */
const rightsOf = (m: RightsFields): RightsFields =>
  ({
    ...(m.rights ? { rights: m.rights } : {}),
    ...(m.requiredStatement ? { requiredStatement: m.requiredStatement } : {}),
    ...(m.metadata && m.metadata.length ? { metadata: m.metadata } : {}),
  });

/** Is this persisted exhibit a bundled EXAMPLE (a Playground template, mx-6c5c48)? Bundled defaults
 *  carry `seedVersion`. "Keep a copy" strips it, and so does Studio's start when an example has become the
 *  author's (library-boot.ts). An author's exhibit can have an example's slug, so never ask the slug. */
export const isBundledExample = (ex: WorkingExhibitMeta): boolean => ex.seedVersion !== undefined;

export interface WorkingToLibraryOptions {
  /** Title when the author hasn't named the library. */
  fallbackTitle?: string;
  /** Include bundled EXAMPLE exhibits (a populated demo publish). Default false — a template is a
   *  Playground, not the author's content. */
  includeTemplates?: boolean;
}

// EXHAUSTIVENESS GUARD (Issue 21): workingToLibrary must account for every WORKING field. `seedVersion`
// is a template marker (not a Library field); `provenance` is Studio-local except `originalName`, which
// carries as `Library.originalName`. A new working field fails the build here until classified.
const _workingExhibitCarry = {
  id: "carry", slug: "carry", title: "carry", summary: "carry", cover: "carry", coverItem: "carry", unlisted: "carry",
  layout: "carry", mode: "carry", objects: "carry", sections: "carry", readings: "carry",
  rights: "carry", requiredStatement: "carry", metadata: "carry",
  seedVersion: { drop: "template marker (Playground example); not a Library field — see includeTemplates filter" },
  changedAt: { drop: "when the author last worked on it is not for readers" },
  sectionsFrom: { drop: "it compares two files of the store; a copy has all of it in the section history" },
} satisfies Record<keyof WorkingExhibitMeta, CarryDisposition>;
const _workingObjectCarry = {
  id: "carry", source: "carry", label: "carry", summary: "carry", width: "carry", height: "carry",
  mediaType: "carry", format: "carry", originalName: "carry", fileName: "carry", duration: "carry", tileSource: "carry",
  thumbnail: "carry", rights: "carry", requiredStatement: "carry", metadata: "carry", hidden: "carry",
  turned: "carry",
  replaced: "carry",
  asAdded: "carry",
  provenance: { drop: "exif/transform are Studio-local; only originalName round-trips (→ Library.originalName)" },
} satisfies Record<keyof WorkingObjectMeta, CarryDisposition>;

/** Map the persisted working structure to the publishable `Library` (the pure half of the Studio's
 *  `buildFullLibrary`, extracted so the Viewer's live source and the Studio cannot drift). */
export function workingToLibrary(meta: WorkingLibraryMeta, opts: WorkingToLibraryOptions = {}): Library {
  const source = opts.includeTemplates ? meta.exhibits : meta.exhibits.filter((ex) => !isBundledExample(ex));
  const title = meta.title ?? opts.fallbackTitle;
  return {
    id: asLibraryId("demo"),
    ...(title !== undefined ? { title } : {}),
    ...(meta.summary ? { summary: meta.summary } : {}),
    ...rightsOf(meta),
    exhibits: source.map((ex) => ({
      id: asExhibitId(ex.id), slug: ex.slug, title: ex.title,
      ...(ex.summary ? { summary: ex.summary } : {}),
      ...(ex.cover ? { cover: ex.cover } : {}), // round-trip the Gallery cover (Issue 21)
      ...(ex.coverItem ? { coverItem: ex.coverItem } : {}),
      ...(ex.unlisted ? { unlisted: true } : {}), // project the UNLISTED lever onto the card (Archie-bdc0); absent = LISTED
      ...(ex.layout ? { layout: ex.layout } : {}),
      ...(ex.mode ? { mode: ex.mode } : {}),
      ...(ex.sections && ex.sections.length ? { sections: ex.sections } : {}),
      ...(ex.readings && ex.readings.length ? { readings: readReadings(ex.readings) } : {}),
      ...rightsOf(ex),
      objects: ex.objects.map((o) => ({
        id: asObjectId(o.id), source: o.source, label: o.label,
        ...(o.summary ? { summary: o.summary } : {}),
        ...(o.width !== undefined ? { width: o.width } : {}),
        ...(o.height !== undefined ? { height: o.height } : {}),
        ...(o.mediaType ? { mediaType: o.mediaType } : {}),
        ...(o.format ? { format: o.format } : {}), // round-trip the source MIME (Issue 21)
        ...(o.tileSource ? { tileSource: o.tileSource } : {}),
        ...(o.duration !== undefined ? { duration: o.duration } : {}),
        ...(o.thumbnail ? { thumbnail: o.thumbnail } : {}),
        ...(o.turned ? { turned: o.turned } : {}),
        ...(o.replaced ? { replaced: o.replaced } : {}),
        ...(o.asAdded ? { asAdded: o.asAdded } : {}),
        // originalName: the standalone import slot wins, else the Studio-native provenance (Issue 21).
        ...(o.originalName ?? o.provenance?.originalName ? { originalName: o.originalName ?? o.provenance!.originalName } : {}),
        ...(o.fileName ? { fileName: o.fileName } : {}),
        ...(o.hidden ? { hidden: true as const } : {}),
        ...rightsOf(o),
      })),
    })),
  };
}

// EXHAUSTIVENESS GUARD (Issue 21): libraryToWorking must account for every PUBLISHED (`Exhibit`/`AObject`)
// field, so a field recovered on import is carried into the working store rather than silently dropped
// (the LIVE bug: `cover`/`format`/`originalName` recovered then dropped → covers vanish on republish).
// `bakeTiles` is the one named exclusion (a publish-time opt-in never present on a reconstructed Library).
const _libraryExhibitCarry = {
  id: "carry", slug: "carry", title: "carry", summary: "carry", cover: "carry", coverItem: "carry", unlisted: "carry",
  objects: "carry", sections: "carry", readings: "carry", layout: "carry", mode: "carry",
  rights: "carry", requiredStatement: "carry", metadata: "carry",
} satisfies Record<keyof Exhibit, CarryDisposition>;
const _libraryObjectCarry = {
  id: "carry", source: "carry", label: "carry", summary: "carry", mediaType: "carry",
  tileSource: "carry", width: "carry", height: "carry", duration: "carry", format: "carry",
  originalName: "carry", fileName: "carry", thumbnail: "carry", rights: "carry", requiredStatement: "carry", metadata: "carry", hidden: "carry",
  turned: "carry",
  replaced: "carry",
  asAdded: "carry",
  bakeTiles: { drop: "publish-time opt-in (bake remote → local DZI); never on a Library reconstructed from a published tree" },
} satisfies Record<keyof AObject, CarryDisposition>;

/**
 * The faithful inverse of {@link workingToLibrary}: map a publishable `Library` back to the persisted
 * working structure, mirroring `workingToLibrary`'s field set, its `rightsOf` helper, and its
 * `...(x !== undefined ? {x} : {})` style. Carries every round-trippable field — the exhibit `cover`
 * and the object `format`/`originalName` now have working slots (Issue 21), so an import→republish is
 * lossless (was: covers vanished). NOT carried, by design: `seedVersion` (a template marker, not a
 * Library field) and full `provenance` — `WorkingObjectProvenance` needs `exifOrientation`+`transform`
 * a `Library` object lacks; only `originalName` round-trips (into the standalone slot, not provenance).
 */
export function libraryToWorking(library: Library): WorkingLibraryMeta {
  return {
    ...(library.title !== undefined ? { title: library.title } : {}),
    ...(library.summary !== undefined ? { summary: library.summary } : {}),
    ...rightsOf(library),
    exhibits: library.exhibits.map((ex) => ({
      id: ex.id, slug: ex.slug, title: ex.title,
      ...(ex.summary !== undefined ? { summary: ex.summary } : {}),
      ...(ex.cover !== undefined ? { cover: ex.cover } : {}), // carry the Gallery cover (Issue 21 live drop)
      ...(ex.coverItem !== undefined ? { coverItem: ex.coverItem } : {}),
      ...(ex.unlisted ? { unlisted: true } : {}), // carry the UNLISTED lever (Archie-bdc0): import→republish keeps a hidden exhibit hidden
      ...(ex.layout !== undefined ? { layout: ex.layout } : {}),
      ...(ex.mode !== undefined ? { mode: ex.mode } : {}),
      ...(ex.sections && ex.sections.length ? { sections: ex.sections } : {}),
      ...(ex.readings && ex.readings.length ? { readings: ex.readings } : {}),
      ...rightsOf(ex),
      objects: ex.objects.map((o) => ({
        id: o.id, source: o.source, label: o.label,
        ...(o.summary !== undefined ? { summary: o.summary } : {}),
        ...(o.width !== undefined ? { width: o.width } : {}),
        ...(o.height !== undefined ? { height: o.height } : {}),
        ...(o.mediaType !== undefined ? { mediaType: o.mediaType } : {}),
        ...(o.format !== undefined ? { format: o.format } : {}), // carry the source MIME (Issue 21 live drop)
        ...(o.tileSource !== undefined ? { tileSource: o.tileSource } : {}), // carry the Map basemap (the studio inline version dropped it)
        ...(o.duration !== undefined ? { duration: o.duration } : {}),
        ...(o.originalName !== undefined ? { originalName: o.originalName } : {}), // carry the citation master ref (Issue 21)
        ...(o.fileName !== undefined ? { fileName: o.fileName } : {}),
        ...(o.thumbnail !== undefined ? { thumbnail: o.thumbnail } : {}), // carry the baked-thumbnail ref
        ...(o.hidden ? { hidden: true as const } : {}), // else an item comes back shown, and the next publish puts it online
        ...(o.turned !== undefined ? { turned: o.turned } : {}),
        ...(o.replaced !== undefined ? { replaced: o.replaced } : {}),
        ...(o.asAdded !== undefined ? { asAdded: o.asAdded } : {}),
        ...rightsOf(o),
      })),
    })),
  };
}

/** A cold-read working library: everything `publishLibrary` needs to project it. */
export interface WorkingLibrary {
  /** The directory that holds it (library-dir.ts). Another name later means that another library was opened. */
  store: string | null;
  /** The persisted structure as written (templates included). */
  meta: WorkingLibraryMeta;
  /** The publishable projection (templates excluded unless `includeTemplates`). */
  library: Library;
  /** Per-exhibit annotation logs keyed by EXHIBIT ID — the `publishLibrary` LogLookup key. */
  logs: Record<string, AnnotationLog>;
  getLog: (id: string) => AnnotationLog;
  /** The imported asset at `{project}/exhibits/{slug}/assets/{name}` — the publish getAsset. The File is
   *  not read here; whoever takes it decides when (as Studio's `readAssetBlob` does). */
  getAsset: (slug: string, name: string) => Promise<File | null>;
  /** The baked thumbnail at `{project}/exhibits/{slug}/assets-thumb/{name}` — the publish getThumbnail.
   *  Null when this object has no baked thumbnail (publishLibrary then drops the ref). */
  getThumbnail: (slug: string, name: string) => Promise<File | null>;
  /** The address at which the page can load an imported asset itself, on a backend that has one
   *  (FsFile.resolveUrl). Null when the file or the address is not there. */
  assetUrl: (slug: string, name: string) => Promise<string | null>;
}

async function readExhibitLog(projectDir: FsDirectory, slug: string): Promise<AnnotationLog> {
  let annDir: FsDirectory;
  try {
    annDir = slug === SAMPLE_SLUG
      ? await projectDir.getDirectory("annotations")
      : await (await (await projectDir.getDirectory("exhibits")).getDirectory(slug)).getDirectory("annotations");
  } catch (error) {
    if (!isNotFound(error)) throw error;
    return []; // no annotations dir for this exhibit — genuinely nothing authored yet
  }
  // corrupt ≠ empty (Issue 19): an unparseable page must NOT be swallowed
  // to [] ("nothing authored") — that was how a torn write silently emptied an exhibit. Surface it: the
  // viewer's live-source probe (initLiveSource) wraps loadWorkingLibrary in try/catch, so this throw
  // becomes a console.warn + fall-back-to-published instead of a silently-empty exhibit.
  const { log, corrupt } = await readAnnotationsReport(annDir, "working");
  if (corrupt.length > 0) throw new AnnotationsCorruptError(corrupt, `exhibit "${slug}"`);
  return log;
}

/**
 * Cold-read the working store off a `Filesystem` (OPFS via FsaFilesystem, an FSA folder, a
 * MemoryFilesystem in tests). Returns null when no working store exists — the caller's signal to
 * fall back to published sources. NEVER creates: a read must not materialize an empty store.
 * `projectAtRoot`: the filesystem's root is the project itself, as in the desktop's folder (migrate/object-ids.ts).
 */
export async function loadWorkingLibrary(fs: Filesystem, opts: WorkingToLibraryOptions & { projectAtRoot?: boolean } = {}): Promise<WorkingLibrary | null> {
  let projectDir: FsDirectory;
  let store: string | null;
  let meta: WorkingLibraryMeta;
  let project: FsDirectory | null = null;
  try {
    const root = await fs.root();
    project = opts.projectAtRoot === true ? root : await root.getDirectory(WORKING_PROJECT);
    ({ dir: projectDir, store } = await openLibraryDir(project));
    const file = await projectDir.getFile("library.json");
    meta = JSON.parse(new TextDecoder().decode(await file.readable())) as WorkingLibraryMeta;
  } catch (error) {
    if (!isNotFound(error)) throw error;
    if (project) await assertNoLibraryYet(project);
    return null; // no working store here (first run / different browser / cross-origin)
  }
  const library = workingToLibrary(meta, opts);
  const logs: Record<string, AnnotationLog> = {};
  const included = new Set(library.exhibits.map((e) => e.id));
  // Read every included exhibit's log under a bounded pool (SCALE-GALLERY: this was 100 serialized awaits
  // on every viewer live-preview and publish). Load set is UNCHANGED — ALL included exhibits, because the
  // whole-library `archie:` link index needs every log (SCALE.md: narrowing corrupts cross-exhibit cites).
  // Error tolerance is UNCHANGED: readExhibitLog returns [] for an absent dir but THROWS AnnotationsCorruptError
  // for a torn page (corrupt ≠ empty, Issue 19); a rejection here propagates out of loadWorkingLibrary exactly
  // as the serial `await` did, so the viewer's initLiveSource try/catch degrades identically.
  const toLoad = meta.exhibits.filter((ex) => included.has(asExhibitId(ex.id)));
  const loaded = await mapLimit(toLoad, PUBLISH_CONCURRENCY, async (ex) =>
    [ex.id, await readExhibitLog(projectDir, ex.slug)] as const,
  );
  for (const [id, log] of loaded) logs[id] = log;
  // Each open of a directory is a trip to the browser's store, and a walk to an image is four of them. So the
  // images of an exhibit share one walk. The map belongs to this one read of the library: the next read opens
  // the directories again, because the library can be another one by then.
  const mediaDirs = new Map<string, Promise<FsDirectory | null>>();
  const media = async (slug: string, sub: "assets" | "assets-thumb", name: string): Promise<FsFile | null> => {
    const key = `${slug}/${sub}`;
    let dir = mediaDirs.get(key);
    if (dir === undefined) mediaDirs.set(key, (dir = tryResolveDirectory(projectDir, ["exhibits", slug, sub])));
    const open = await dir;
    return open && tryGetFile(open, name);
  };
  // Null: not an imported asset (external URL) — publishLibrary leaves the source as-is.
  const getAsset = (slug: string, name: string): Promise<File | null> => media(slug, "assets", name).then((f) => f && f.getFile());
  // Null: no baked thumbnail for this asset — publishLibrary drops the ref.
  const getThumbnail = (slug: string, name: string): Promise<File | null> => media(slug, "assets-thumb", name).then((f) => f && f.getFile());
  const assetUrl = async (slug: string, name: string): Promise<string | null> => (await (await media(slug, "assets", name))?.resolveUrl?.()) ?? null;
  return { store, meta, library, logs, getLog: (id) => logs[id] ?? [], getAsset, getThumbnail, assetUrl };
}
