// Archie authoring domain model (vocabulary: CONTEXT.md). Distinct from the WADM annotation
// format: this is the exhibit/object structure the Studio authors and the IIIF projections
// (manifest/collection/exhibits.json) derive from. Exhibit-nested ownership (ADR-0001 / Q-1):
// an Exhibit owns its Objects; there is no shared object pool.

// Safe by construction: dcterms.ts is a leaf (it imports nothing), so this cannot cycle.
import { dctermsLabel, METADATA_EXCLUDED_PROPERTIES } from "./dcterms.js";
import type { CarryDisposition } from "./carry.js";
import type { TileSourceDescriptor } from "../iiif/resolve.js";
import type { ExhibitId, LibraryId, ObjectId } from "../wadm/brand.js";

/** Media kind of an Object (CONTEXT: image / audio / video). */
export type MediaType = "image" | "sound" | "video";

export const SOUND_EXT = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)(?:[?#]|$)/i;
export const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv)(?:[?#]|$)/i;

/** Infer an Object's MediaType from its source URL (+ optional MIME). Unknown → "image" (the v1
 *  default; OSD is the image path). Used at import to type an added object. */
export function mediaTypeFromSource(source: string, format?: string): MediaType {
  if (format) {
    if (format.startsWith("audio/")) return "sound";
    if (format.startsWith("video/")) return "video";
    if (format.startsWith("image/")) return "image";
  }
  if (SOUND_EXT.test(source)) return "sound";
  if (VIDEO_EXT.test(source)) return "video";
  return "image";
}

// Layout = the author's declaration of reading intent. A "layout" conflates TWO orthogonal
// axes — SPATIAL ARRANGEMENT (one / many / side-by-side) and READING MODE (click vs scroll, object-led
// vs prose-led). The forward-compatibility RULE (so the picker never sprawls into a template menu):
//   • a new spatial ARRANGEMENT → a new `LayoutType` value (e.g. `compare`, v1.1);
//   • a new reading MODE of an existing arrangement → the `mode` field on Exhibit, NOT a new LayoutType
//     (e.g. slideshow = a mode of grid; scrollytelling = a mode of narrative).
/** The v1 layout set (the SPATIAL-arrangement axis; `narrative` also carries the prose-led reading). */
export type LayoutType = "single" | "grid" | "narrative";

/**
 * One descriptive-metadata entry (Dublin Core pipeline, Archie-c6bf). `property` is a
 * `dcterms:`-prefixed name (dcterms: ONLY — never the legacy `dc:` elements; DCMI recommends the
 * dcterms twins for new work, see docs/research/dublin-core-vocab.md §1.2). `label` is the optional
 * per-entry display override (Tropy `field.label` / Omeka "alternate label" prior art) — when absent,
 * display falls back to the vocabulary's preferred label. A verbatim import (a pair whose label
 * matched no dcterms property) carries `label` only, no `property`. At least ONE of property/label
 * must be present ({@link isMetadataEntry}). Array order = display order; a repeated property is
 * simply a repeated entry (the IIIF `metadata` target is an ordered list of pairs, so repeats are
 * representable — research asset §4 carry-4).
 */
export interface MetadataEntry {
  /** dcterms:-prefixed property name (e.g. "dcterms:creator"). Absent for a verbatim label-only entry. */
  property?: string;
  /** Display-label override (or the sole label of a verbatim entry). */
  label?: string;
  /** The entry's value (plain text). */
  value: string;
  /**
   * PROVENANCE, not a claim: the dcterms property this entry arrived carrying, when the read boundary
   * DEMOTED it to verbatim (Archie-d25f / decided in Archie-aafd). Set only by
   * `sanitizeMetadataEntries`, only for properties in `METADATA_EXCLUDED_PROPERTIES`, and never
   * authored in Studio.
   *
   * Why it exists: Archie is an archival tool, so an untouched foreign tree must round-trip byte-
   * faithful — serialize writes the source property back exactly as it came in. Why it is dropped on
   * edit: the record says "this arrived as dcterms:title with THIS value". Once the curator changes
   * the value it is no longer that datum, and re-emitting a typed `dcterms:title` carrying a value its
   * source never had would be the two-disagreeing-surfaces failure the exclusion set exists to
   * prevent — with Archie's name on it.
   */
  sourceProperty?: string;
}

/** Is `v` a well-formed {@link MetadataEntry}? `value` a string, at least one of property/label a
 *  non-empty string, and `property` (when present) dcterms:-prefixed — the model's dcterms:-only rule,
 *  enforced at read boundaries (a hand-edited tree / third-party zip may carry anything). */
export function isMetadataEntry(v: unknown): v is MetadataEntry {
  if (typeof v !== "object" || v === null) return false;
  const e = v as Record<string, unknown>;
  if (typeof e.value !== "string") return false;
  const property = e.property;
  const label = e.label;
  if (property !== undefined && (typeof property !== "string" || !property.startsWith("dcterms:") || property === "dcterms:")) return false;
  if (label !== undefined && typeof label !== "string") return false;
  const hasProperty = typeof property === "string";
  const hasLabel = typeof label === "string" && label.trim() !== "";
  return hasProperty || hasLabel;
}

// Carry sentinel for the sanitize boundary (`.claude/rules/render-core-data-integrity.md` rule 3).
// Every MetadataEntry field is classified here, so adding a field to the type without deciding what
// this read boundary does with it is a COMPILE error rather than a field that silently stops
// round-tripping. `sourceProperty` is the field that made this sentinel necessary.
const _sanitizeEntryCarry = {
  property: "carry", // dropped ONLY on the demotion branch, where it moves to sourceProperty
  label: "carry",
  value: "carry",
  sourceProperty: "carry", // minted on demotion; carried through on re-read so a 2nd save still round-trips
} satisfies Record<keyof MetadataEntry, CarryDisposition>;

/**
 * Read-boundary filter for an untrusted `metadata` array: keep the well-formed entries (re-built to
 * exactly the known fields), SKIP the malformed ones — per-item tolerant, never throw (data-integrity
 * contract #2: corrupt ≠ empty, and one bad entry must not void its siblings). Returns `undefined`
 * for a non-array or an array with no valid entries, so callers spread it conditionally and an
 * absent/empty field stays byte-absent.
 *
 * DEMOTION (Archie-d25f, decided in Archie-aafd). `isMetadataEntry` validates only the `dcterms:`
 * prefix, so a foreign `.archie.zip` carrying an EXCLUDED property — one that collides with a native
 * typed slot, like `dcterms:title` — used to pass straight through into an editable Studio row that
 * `metadataRows` rule 1 then dropped on display. The curator could type into a field that rendered
 * nowhere: an invisible-edit trap, worse than either rejecting or displaying.
 *
 * So an excluded property is DEMOTED here to a verbatim entry — property stripped, value kept under
 * its vocabulary label. Lossless in the value, renders on the page, never claims the native slot, so
 * disjointness holds. `iiif-import.ts` already applies exactly this rule to IIIF imports; this makes
 * the zip path and the import path ONE rule rather than two that can drift.
 *
 * `isMetadataEntry` is a type GUARD and cannot transform — the demotion is a normalization step
 * beside it, deliberately not inside it.
 */
export function sanitizeMetadataEntries(v: unknown): MetadataEntry[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: MetadataEntry[] = [];
  for (const item of v) {
    if (!isMetadataEntry(item)) continue;
    const excluded = item.property !== undefined && METADATA_EXCLUDED_PROPERTIES.has(item.property);
    if (excluded) {
      // Label precedence matches the IIIF-import precedent: the third party's own wording wins when
      // present (an alias they chose is data), else the vocabulary's preferred label. One of the two
      // always exists — a demoted entry with no label would be invisible AND unaddressable, and
      // `dctermsLabel` covers every member of the exclusion set.
      const label = item.label?.trim() || dctermsLabel(item.property!) || item.property!.slice("dcterms:".length);
      out.push({ label, value: item.value, sourceProperty: item.property! });
      continue;
    }
    out.push({
      ...(item.property !== undefined ? { property: item.property } : {}),
      ...(item.label !== undefined ? { label: item.label } : {}),
      value: item.value,
      // Carried through, not minted: a tree Archie itself wrote already holds the provenance record,
      // and dropping it here would un-round-trip on the SECOND save.
      ...(typeof (item as MetadataEntry).sourceProperty === "string" ? { sourceProperty: (item as MetadataEntry).sourceProperty! } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

/**
 * IIIF rights / attribution carried by a Library, Exhibit, or Object — the SAME field set at every
 * level (CONTEXT "Exhibit / Library rights & metadata"; Q1–Q3). Authored as friendly inputs, projected
 * THIN to the IIIF-standard vocabulary at publish so a pure IIIF viewer (Mirador) shows credit + license
 * for free: `requiredStatement` → IIIF `requiredStatement` (a MUST-display label/value pair), `rights`
 * → IIIF `rights` (a single license URI — CC / RightsStatements.org), `metadata` → IIIF `metadata`
 * (ordered display pairs) + the lossless `archieMetadata` extension (iiif/metadata.ts). `provider` /
 * contributors / per-field opt-in `inherit` are not modelled or projected yet.
 */
export interface RightsFields {
  /** A license URI (CC / RightsStatements.org). Projects to IIIF `rights`. Studio = an approved-URI picker. */
  rights?: string;
  /** The displayed attribution credit. Projects to IIIF `requiredStatement` (MUST-display). `label`
   *  defaults to "Attribution" at projection when blank. "Republished from X under the same license"
   *  lives HERE (it is statement text, not an approved `rights` URI). */
  requiredStatement?: { label: string; value: string };
  /** Descriptive Dublin Core entries (Archie-c6bf). Order = display order; repeats allowed. Projects
   *  to IIIF `metadata` (+ `archieMetadata` for the lossless round trip). Covers ONLY the descriptive
   *  ground the native fields don't — title/summary/rights/attribution stay native (the excluded
   *  properties in model/dcterms.ts), so publish never emits two disagreeing title/rights surfaces. */
  metadata?: MetadataEntry[];
}

/** One media item inside an Exhibit; projects to an IIIF Canvas. */
export interface AObject extends RightsFields {
  /** Stable id within the Exhibit (used to build the canvas id). */
  id: ObjectId;
  /** Image URL or IIIF service/info.json (classified by resolveTileSource). */
  source: string;
  label: string;
  /** Optional description/caption for this object — projects to the IIIF Canvas `summary`. */
  summary?: string;
  /** Defaults to "image". */
  mediaType?: MediaType;
  /** A structured tile-source descriptor that CLASSIFIES the surface, overriding the `source` string when
   *  set (absent for normal image/IIIF/AV media). Two variants (TileSourceDescriptor union):
   *   • `xyz` — geo-annotation extension (DESIGN.md): a slippy-map basemap; mounts as a bounded OSD raster.
   *   • `dzi` — Phase B tiling (Q-8/Q-9): a baked Deep Zoom pyramid for an oversized import, emitted by the
   *     author-side slicer; the viewer hands it to OSD natively. ADDITIVE/OPTIONAL — no migration; objects
   *     without it read back unchanged. */
  tileSource?: TileSourceDescriptor;
  /** Opt-in (Q-9): bake this object's REMOTE source into a LOCAL Deep Zoom pyramid at publish, so the
   *  published viewer deep-zooms from local tiles instead of a slow / cross-origin IIIF service. OFF by
   *  default — persisting a remote source's pixels is a one-time copy with storage + rights implications,
   *  so the author chooses per object. Ignored for local `/assets/` imports (those tile by size already)
   *  and for AV/maps. ADDITIVE/OPTIONAL — no migration. */
  bakeTiles?: boolean;
  /** Pixel dimensions — required by IIIF for image/video canvases when known. */
  width?: number;
  height?: number;
  /** Seconds — for sound/video canvases. */
  duration?: number;
  /** MIME type of the source (e.g. image/jpeg). */
  format?: string;
  /** Preserved-original filename, published to `{slug}/assets-original/{name}` for citation when opted in
   *  (EXIF display-master). Set from the bake provenance; absent for non-baked objects. */
  originalName?: string;
  /** The name that the file had on the author's disk, exactly. Storage changes it (`source`), and a list of the author names
   *  the file as it was. For the author only: a file name can say what nobody else should read, so `publicLibrary` takes it
   *  out of every copy for others. Absent on an item from the web, and on one that came in before Archie kept it. */
  fileName?: string;
  /** A BAKED sized thumbnail for the gallery/overview grid — a small derivative so a multi-object
   *  exhibit doesn't load N full-resolution masters just to paint ~280px plates. Working value
   *  `/assets-thumb/{name}` (published to `{slug}/assets-thumb/{name}`, blob: in portable/live). Set at
   *  Studio import for imported rasters; absent for external/IIIF sources (the grid derives those via
   *  `thumbnailUrl`). Distinct from `originalName` (citation master) — this is a DISPLAY shrink. */
  thumbnail?: string;
  /** The author hides this item from visitors: no copy for the public holds anything of it (`publicLibrary`). The
   *  author's own copies keep it, with this mark. Not the same as `Exhibit.unlisted`, which anyone with the address
   *  can still open. Absent = shown. */
  hidden?: true;
  /** How many quarters to the right the author turned the picture (ADR-0033). For a join of two copies, so only in the
   *  author's own copies. Absent = 0. */
  turned?: 1 | 2 | 3;
  /** Another file took the place of the one that the item came with (ADR-0037). A new value each time, that says nothing
   *  about either file. For a join of two copies, so only in the author's own copies. Absent = the file it came with. */
  replaced?: string;
  /** The picture file as the author gave it. Archie stores a smaller or converted copy of some, so this is what tells a
   *  person whether their own file is still needed. Only in the author's own copies. Absent = Archie did not note it. */
  asAdded?: AsAdded;
}

export interface AsAdded {
  /** Of the upright picture. */
  width: number;
  height: number;
  /** Its MIME type. */
  type: string;
  /** That very file is in the library: as the picture itself, or as its original (`originalName`). */
  kept?: true;
}

/** An item in a copy that does not have its original. */
export function withoutOriginal<O extends { originalName?: string; asAdded?: AsAdded }>({ originalName, asAdded, ...rest }: O): Omit<O, "originalName"> {
  if (!asAdded) return rest as Omit<O, "originalName">;
  const { kept: _notHere, ...file } = asAdded;
  return { ...rest, asAdded: originalName === undefined ? asAdded : file } as unknown as Omit<O, "originalName">;
}

/**
 * One ordered unit of a Narrative exhibit's spine; projects to an IIIF Range. Its `start` is
 * what the canvas shows when the section is active. A Single
 * exhibit has no sections; a Narrative exhibit has N ordered ones (prose is the spine).
 */
export interface Section {
  id: string;
  title: string;
  /** The Object (canvas) this section activates. The spine may switch objects across sections. Empty = the section
   *  has words only, as in a public copy when its item is hidden. */
  objectId: string;
  /** The camera target on that object — a MEDIA FRAGMENT (ADR-0005): `xywh=...` for an image object,
   *  `t=start,end` for an AV object (the fragment after `#`, same grammar as a Note selector). Whole
   *  object when absent. (Was `xywh` spatial-only; widened so the spine can focus a moment on AV.) */
  start?: string;
  /** Prose (markdown/HTML) for this section's pane. */
  prose?: string;
}

/**
 * A Reading — a curated, mutually-exclusive interpretive PASS over the exhibit's objects (ADR-0007;
 * e.g. a "cipher" vs a "hoax" reading of the same folio). The reader switches between Readings (the
 * canvas legend is a radio); a Note belongs to one Reading via `record.reading` (this id) or none
 * (the always-visible base). Projects to an IIIF `AnnotationCollection` per Exhibit; each object's
 * notes for the reading form an `AnnotationPage` whose `partOf` points at it.
 * NB: DISTINCT from the §42 reading-MODE axis (`Exhibit.mode`) — a Reading is
 * *interpretation*; a mode is *pacing* (click vs scroll). Different concepts, similar word.
 */
export interface Reading {
  /** Stable id; `record.reading` references this. */
  id: string;
  /** Display name shown in the legend (e.g. "Cipher"). */
  name: string;
  /** One-line description — makes the reading's intent legible in the legend (UX principle #1). */
  description?: string;
  /** The reading's full voice — markdown prose shown as the wall text when the reading is entered
   *  (same authored-markdown convention as `Section.prose`; DISPLAY goes through `renderMarkdown`).
   *  Absent → the wall text falls back to `description`. */
  prose?: string;
  /** Visual identity (legend swatch / marker accent). */
  colour?: string;
}

/** One published narrative artifact; projects to an IIIF Manifest. Self-contained (Q-1).
 *  Carries `RightsFields` (credit/license) at the Exhibit level. */
export interface Exhibit extends RightsFields {
  id: ExhibitId;
  /** URL segment — the published grammar is `/{slug}/` (CONTEXT linkability). */
  slug: string;
  title: string;
  summary?: string;
  /** Cover image URL for the Gallery card (UX-Q7). */
  cover?: string;
  /** The item whose picture the author chose as the cover (ADR-0036). It goes before `cover`. It can name an item that is hidden
   *  or gone: `coverItemOf` says which one shows then. */
  coverItem?: string;
  /** UNLISTED lever (Archie-77b2): when `true`, the exhibit stays reachable by direct URL (its `/{slug}/`
   *  page is still built) but drops out of the public hall (Gallery cards + all-images wall) AND the
   *  sitemap. Default (absent) = LISTED — zero behavior change for existing exhibits. The flag flows from
   *  the PRODUCER (a fixture/seed `Library`, or a carried published card), never a Studio author edit. */
  unlisted?: boolean;
  objects: AObject[];
  /** Ordered narrative sections (IIIF Ranges). Present only for Narrative-layout exhibits. */
  sections?: Section[];
  /** The exhibit's curated Readings — interpretive passes (ADR-0007). A Note references one by id
   *  (`record.reading`) or none (base). Absent/empty = a base-only exhibit (no legend). Order = legend order. */
  readings?: Reading[];
  /** @deprecated (ADR-0016) The leading surface is now a pure function of content — `resolveLayout`
   *  always DERIVES the type and IGNORES this field. Kept OPTIONAL only for read-tolerance of legacy
   *  stored data (harmless when present); the Studio MUST NOT write it. Remove once no stored exhibit
   *  carries it. */
  layout?: LayoutType;
  /** RESERVED (reading-MODE axis) — a pacing/mode variant of `layout` (e.g. "slideshow" of grid,
   *  "scrollytelling" of narrative). Unused in v1 (no mode is set); reserved so v1.1 modes attach here
   *  additively instead of becoming new flat LayoutType templates. */
  mode?: string;
}

/** Top-level container for one project; projects to an IIIF Collection. Array order = display order.
 *  Carries `RightsFields` (credit/license) at the Library level. */
export interface Library extends RightsFields {
  id: LibraryId;
  title?: string;
  summary?: string;
  exhibits: Exhibit[];
}
