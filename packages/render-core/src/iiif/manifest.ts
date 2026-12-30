// toManifest — Exhibit -> IIIF Presentation 3 Manifest (ADR-0001 / Q-1).
// Each Object becomes a Canvas with a painting AnnotationPage (the image/AV) plus a reference
// to the Archie heads AnnotationPage where the notes for that canvas load.

import { objIdFromCanvasId } from "./canvas-id.js";
import type { AObject, AsAdded, Exhibit, MediaType, Section } from "../model/model.js";
import type { CarryDisposition } from "../model/carry.js";
import type {
  SectionAnnotation,
  W3CAnnotation,
  W3CAnnotationCollection,
  W3CTarget,
  W3CTextualBody,
} from "../wadm/types.js";
import { mimeFromName } from "../mime-from-name.js";
import { isHttpUrl } from "../url/http-url.js";
import { thumbMime } from "../publish/thumb-name.js";
import { WADM_CONTEXT } from "../wadm/types.js";
import { fragmentSelector } from "../geometry/mediafragment.js";
import { resolveTileSource, thumbnailUrl, type TileSourceDescriptor } from "./resolve.js";

/** Object/Canvas extension key carrying a Map's tile-source descriptor (geo-annotation; ADR-0015). Emitted
 *  only when present (byte-stable when absent); pure IIIF viewers ignore it, Archie reads it to mount the map. */
const ARCHIE_TILE_SOURCE = "archie:tileSource" as const;
/** Canvas extension key that names the object's file in `{slug}/assets-original/`. Absent unless that file is in the tree. */
const ARCHIE_ORIGINAL = "archie:originalName" as const;

/** Canvas extension key with the name that the item's file had on the author's disk. Only in the author's own copies. */
const ARCHIE_FILE_NAME = "archie:fileName" as const;

/** Canvas extension key of an item that is hidden from visitors. Only the author's own copies have such a canvas. */
const ARCHIE_HIDDEN = "archie:hidden" as const;
/** Manifest extension key: the id of the item that the author chose as the cover. */
const ARCHIE_COVER = "archie:cover" as const;
/** Canvas extension key: how many quarters to the right the picture was turned. Only in the author's own copies. */
const ARCHIE_TURNED = "archie:turned" as const;
/** Canvas extension key: which file of the item this is, when it is not the first one. Only in the author's own copies. */
const ARCHIE_REPLACED = "archie:replaced" as const;
/** Canvas extension key: the size and the type of the file that the picture was made from. Only in the author's own copies. */
const ARCHIE_AS_ADDED = "archie:asAdded" as const;
function readAsAdded(v: unknown): AsAdded | undefined {
  const { width, height, type, kept } = (v ?? {}) as Record<string, unknown>;
  if (!(typeof width === "number" && width > 0 && typeof height === "number" && height > 0 && typeof type === "string")) return undefined;
  return { width, height, type, ...(kept === true ? { kept } : {}) };
}
/** It becomes a part of file names, so nothing else than what Archie writes. */
const asReplaced = (v: unknown): string | undefined => (typeof v === "string" && /^[0-9a-f]{8}$/.test(v) ? v : undefined);
const asTurned = (v: unknown): 1 | 2 | 3 | undefined => (v === 1 || v === 2 || v === 3 ? v : undefined);

/** A name read from a tree of unknown origin: only a plain file name, never a path. */
const asFileName = (v: unknown): string | undefined =>
  typeof v === "string" && v !== "" && v !== "." && v !== ".." && !/[\\/]/.test(v) ? v : undefined;

/** Validate a parsed archie:tileSource back into a descriptor; undefined if malformed (skip, not throw). */
function asTileSourceDescriptor(v: unknown): TileSourceDescriptor | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const d = v as Record<string, unknown>;
  // A DZI pyramid (publish-time baking): toCanvas stamps it verbatim, so recover it verbatim — else a
  // publish↔load round trip (and the incremental recover-from-manifest path, spike-0002) drops deep-zoom.
  if (d.kind === "dzi") {
    return typeof d.width === "number" && typeof d.height === "number" && typeof d.tileSize === "number"
      && typeof d.overlap === "number" && typeof d.format === "string" && typeof d.filesPath === "string"
      ? { kind: "dzi", width: d.width, height: d.height, tileSize: d.tileSize, overlap: d.overlap, format: d.format, filesPath: d.filesPath }
      : undefined;
  }
  if (d.kind !== "xyz" || typeof d.template !== "string" || typeof d.maxZoom !== "number") return undefined;
  return {
    kind: "xyz",
    template: d.template,
    maxZoom: d.maxZoom,
    ...(typeof d.tileSize === "number" ? { tileSize: d.tileSize } : {}),
    ...(typeof d.minZoom === "number" ? { minZoom: d.minZoom } : {}),
    ...(Array.isArray(d.bounds) && d.bounds.length === 4 && d.bounds.every((n) => typeof n === "number") ? { bounds: d.bounds as [number, number, number, number] } : {}),
    ...(typeof d.attribution === "string" ? { attribution: d.attribution } : {}),
  };
}
import {
  IIIF_PRESENTATION_CONTEXT,
  langMap,
  unLang,
  type AnnotationPageRef,
  type IIIFCanvas,
  type IIIFContentResource,
  type IIIFManifest,
  type IIIFRange,
  type LangMap,
} from "./presentation.js";
import { rightsProps, rightsFromIIIF } from "./rights.js";
import { asObjectId } from "../wadm/brand.js";
import { chosenItemOf } from "./exhibits.js";
import { thumbnailCandidates } from "./thumb-fallback.js";

export interface ManifestOptions {
  /** Absolute base for ids, e.g. `https://user.github.io/lib/`. Default "" (relative). */
  baseUrl?: string;
  /** Section id → the prose as the author wrote it, for the sections whose published prose differs from it. */
  authoredProse?: ReadonlyMap<string, string>;
}

function bodyType(media: MediaType | undefined): IIIFContentResource["type"] {
  if (media === "sound") return "Sound";
  if (media === "video") return "Video";
  return "Image";
}

/** An `<img>` finds out the type of a picture by itself. Another reader can only see that `talk.mp4.jpg` belongs
 *  to a video, so a poster says what it is. */
function posterFormat(obj: AObject): { format?: string } {
  if (obj.thumbnail === undefined || (obj.mediaType !== "video" && obj.mediaType !== "sound")) return {};
  const format = thumbMime(obj.thumbnail);
  return format === "" ? {} : { format };
}

/** An item has no `format` for a picture whose name says it. The manifest has one, for other viewers. */
const mimeOfPicture = (source: string): string | undefined => mimeFromName(source.split(/[?#]/)[0]!) || undefined;

function toCanvas(manifestBase: string, obj: AObject, readingIds: string[] = []): IIIFCanvas {
  const canvasId = `${manifestBase}/canvas/${obj.id}`;
  const mediaType = bodyType(obj.mediaType), format = obj.format ?? (mediaType === "Image" ? mimeOfPicture(obj.source) : undefined);
  const body: IIIFContentResource = {
    id: obj.source,
    type: mediaType,
    ...(format ? { format } : {}),
    ...(obj.width !== undefined ? { width: obj.width } : {}),
    ...(obj.height !== undefined ? { height: obj.height } : {}),
    ...(obj.duration !== undefined ? { duration: obj.duration } : {}),
  };
  // IIIF Image API service descriptor — declared so standard viewers can resolve the image.
  // Only for Image bodies whose source classifies as a IIIF service base (resolveTileSource → iiif;
  // NOT a blob:/data:/disallowed-scheme URL or a plain image file — the canonical classifier, which
  // also correctly rejects the bogus-service cases the old inline regex would have admitted). Default
  // to ImageService2 — most existing services are v2.
  const isIiifService = mediaType === "Image" && resolveTileSource(obj.source).kind === "iiif";
  if (isIiifService) {
    body.service = [{ id: obj.source, type: "ImageService2", profile: "level2" }];
  }
  const canvas: IIIFCanvas = {
    id: canvasId,
    type: "Canvas",
    label: langMap(obj.label),
    ...(obj.summary !== undefined && obj.summary !== "" ? { summary: langMap(obj.summary) } : {}),
    ...rightsProps(obj),
    ...(obj.width !== undefined ? { width: obj.width } : {}),
    ...(obj.height !== undefined ? { height: obj.height } : {}),
    ...(obj.duration !== undefined ? { duration: obj.duration } : {}),
    items: [
      {
        id: `${canvasId}/page/1`,
        type: "AnnotationPage",
        items: [{ id: `${canvasId}/painting/1`, type: "Annotation", motivation: "painting", body, target: canvasId }],
      },
    ],
    // Gallery/overview thumbnail. A BAKED sized derivative wins (imported rasters, set at Studio
    // import) — it spares the grid the full-resolution master. Else a IIIF-service source derives the
    // Image-API sized JPEG via the canonical thumbnailUrl (same `{base}/full/240,/0/default.jpg`), only
    // for Image bodies that classify as a service. A plain external raster has neither — the grid
    // derives at runtime (thumbnailUrl passthrough).
    ...(obj.thumbnail !== undefined
      ? { thumbnail: [{ id: obj.thumbnail, type: "Image" as const, ...posterFormat(obj) }] }
      : isIiifService
        ? { thumbnail: [{ id: thumbnailUrl(obj.source, 240), type: "Image" as const }] }
        : {}),
    // The base notes page + one page per Reading (ADR-0007) — the multi-AnnotationPage Canvas a
    // pure IIIF viewer (Mirador) can toggle. Reading pages carry partOf → the reading's collection.
    annotations: [
      { id: `${canvasId}/annotations.json`, type: "AnnotationPage" },
      ...readingIds.map((r) => ({ id: `${canvasId}/annotations-${r}.json`, type: "AnnotationPage" as const })),
    ],
  };
  // Map descriptor (geo-annotation, ADR-0015) — emit only when present, byte-stable when absent.
  if (obj.tileSource) (canvas as unknown as Record<string, unknown>)[ARCHIE_TILE_SOURCE] = obj.tileSource;
  if (obj.originalName) (canvas as unknown as Record<string, unknown>)[ARCHIE_ORIGINAL] = obj.originalName;
  if (obj.fileName) (canvas as unknown as Record<string, unknown>)[ARCHIE_FILE_NAME] = obj.fileName;
  if (obj.hidden) (canvas as unknown as Record<string, unknown>)[ARCHIE_HIDDEN] = true;
  if (obj.turned) (canvas as unknown as Record<string, unknown>)[ARCHIE_TURNED] = obj.turned;
  if (obj.replaced) (canvas as unknown as Record<string, unknown>)[ARCHIE_REPLACED] = obj.replaced;
  if (obj.asAdded) (canvas as unknown as Record<string, unknown>)[ARCHIE_AS_ADDED] = obj.asAdded;
  return canvas;
}

function mediaFromBodyType(t: string | undefined): MediaType {
  return t === "Sound" ? "sound" : t === "Video" ? "video" : "image";
}

/**
 * Map each Object id → its FULL canvas IRI as written in the manifest. The published source of
 * truth for canvas ids: a real publish bakes its own origin into them, which reconstructing from a
 * fixed viewer-side BASE would not match (the Phase-A canvasId SNAG). Consumers wire annotation
 * targeting from this, not from `canvasIdFor(slug,id)`. Additive — leaves objectsFromManifest's
 * round-trip contract (publish↔load) untouched.
 */
export function canvasIdMap(manifest: IIIFManifest): Record<string, string> {
  const map: Record<string, string> = {};
  for (const canvas of manifest.items) map[objIdFromCanvasId(canvas.id)] = canvas.id;
  return map;
}

// EXHAUSTIVENESS GUARD (Issue 21): objectsFromManifest must account for every AObject field. One is
// deliberately NOT recovered from the manifest transport: `bakeTiles` (a publish-time opt-in — the DZI
// RESULT is stamped as `tileSource`, so the flag itself is spent). A new AObject field fails the build
// here until a recover-or-drop decision is made.
const _manifestObjectRecover = {
  id: "carry", source: "carry", label: "carry", summary: "carry", mediaType: "carry",
  tileSource: "carry", width: "carry", height: "carry", duration: "carry", format: "carry",
  thumbnail: "carry", rights: "carry", requiredStatement: "carry",
  metadata: "carry", // recovered from the canvas's archieMetadata extension via rightsFromIIIF (iiif/metadata.ts)
  originalName: "carry",
  fileName: "carry",
  hidden: "carry",
  turned: "carry",
  replaced: "carry",
  asAdded: "carry",
  bakeTiles: { drop: "publish-time opt-in; the baked DZI is recovered as tileSource, the flag is spent" },
} satisfies Record<keyof AObject, CarryDisposition>;

const isHidden = (canvas: IIIFCanvas): boolean => (canvas as unknown as Record<string, unknown>)[ARCHIE_HIDDEN] === true;

/** The ids of the notes on hidden items. */
export const notesOnHidden = (manifest: IIIFManifest): string[] => manifest.items.filter(isHidden)
  .flatMap((canvas) => (canvas.annotations ?? []).flatMap((page) => page.items ?? [])).flatMap(({ id }) => /([^/]+)\/v\d+(?:~[^/]*)?$/.exec(id ?? "")?.[1] ?? []);

/** The manifest without its hidden items. A section about one keeps its words. */
export function withoutHiddenItems(manifest: IIIFManifest): IIIFManifest {
  const away = new Set(manifest.items.filter(isHidden).map((canvas) => canvas.id));
  if (away.size === 0) return manifest;
  const { [ARCHIE_COVER]: cover, ...rest } = manifest as IIIFManifest & { [ARCHIE_COVER]?: string };
  return {
    ...rest,
    ...(cover !== undefined && ![...away].some((id) => objIdFromCanvasId(id) === cover) ? { [ARCHIE_COVER]: cover } : {}),
    items: manifest.items.filter((canvas) => !away.has(canvas.id)),
    ...(manifest.structures ? { structures: manifest.structures.map((range) => {
      const { start, ...rest } = range;
      return range.items.some(({ id }) => away.has(id)) || (start && away.has(start.id.split("#")[0]!)) ? { ...rest, items: [] } : range;
    }) } : {}),
  };
}

/** The item that the author chose as the cover (`Exhibit.coverItem`). */
export function coverItemIn(manifest: IIIFManifest): string | undefined {
  const id = (manifest as unknown as Record<string, unknown>)[ARCHIE_COVER];
  return typeof id === "string" && id !== "" ? id : undefined;
}

/** Reverse of toManifest: recover the Objects from an IIIF Manifest's canvases (load path). */
export function objectsFromManifest(manifest: IIIFManifest): AObject[] {
  return manifest.items.map((canvas) => {
    const body = canvas.items[0]?.items[0]?.body;
    const tileSource = asTileSourceDescriptor((canvas as unknown as Record<string, unknown>)[ARCHIE_TILE_SOURCE]);
    const originalName = asFileName((canvas as unknown as Record<string, unknown>)[ARCHIE_ORIGINAL]);
    const fileName = (canvas as unknown as Record<string, unknown>)[ARCHIE_FILE_NAME]; // only compared and shown, never a path
    const turned = asTurned((canvas as unknown as Record<string, unknown>)[ARCHIE_TURNED]);
    const replaced = asReplaced((canvas as unknown as Record<string, unknown>)[ARCHIE_REPLACED]);
    const asAdded = readAsAdded((canvas as unknown as Record<string, unknown>)[ARCHIE_AS_ADDED]);
    // Recover only a BAKED thumbnail (the `/assets-thumb/` derivative) into the model — a derived
    // IIIF-service thumbnail is recomputed at render time, never persisted, so the round-trip stays
    // byte-stable for IIIF objects (manifest.test.ts pins that emit). Marker, not a stored flag.
    const thumbId = canvas.thumbnail?.[0]?.id;
    const thumbnail = thumbId !== undefined && thumbId.includes("/assets-thumb/") ? thumbId : undefined;
    const obj: AObject = {
      id: asObjectId(objIdFromCanvasId(canvas.id)),
      source: body?.id ?? "",
      label: canvas.label?.none?.[0] ?? "",
      ...(canvas.summary !== undefined ? { summary: unLang(canvas.summary) } : {}),
      ...(body?.type !== undefined && body.type !== "Image" ? { mediaType: mediaFromBodyType(body.type) } : {}),
      ...(canvas.width !== undefined ? { width: canvas.width } : {}),
      ...(canvas.height !== undefined ? { height: canvas.height } : {}),
      ...(canvas.duration !== undefined ? { duration: canvas.duration } : {}),
      ...(body?.format !== undefined && !(body.type === "Image" && body.format === mimeOfPicture(body.id)) ? { format: body.format } : {}),
      ...(tileSource !== undefined ? { tileSource } : {}), // Map descriptor round-trip (ADR-0015)
      ...(thumbnail !== undefined ? { thumbnail } : {}), // baked-thumbnail round-trip (grid overview perf)
      ...(originalName !== undefined ? { originalName } : {}),
      ...(typeof fileName === "string" && fileName !== "" ? { fileName } : {}),
      ...(isHidden(canvas) ? { hidden: true as const } : {}),
      ...(turned !== undefined ? { turned } : {}),
      ...(replaced !== undefined ? { replaced } : {}),
      ...(asAdded !== undefined ? { asAdded } : {}),
      ...rightsFromIIIF(canvas), // round-trip the per-object credit/license (ADR rights & metadata)
    };
    return obj;
  });
}

/**
 * Extract the INLINE per-canvas annotation items a published manifest already carries. publishLibrary
 * embeds each canvas's base + per-reading heads page into `canvas.annotations[].items` (the IIIFCanvas
 * note above: a static site / portable zip has no server to dereference a bare reference). The Viewer's
 * reader prefers this over re-fetching the standalone `annotations.json` sidecars — the manifest is
 * already downloaded, so those fetches are pure redundancy. Base page id = `…/annotations.json`; a
 * reading page id = `…/annotations-{rid}.json` (rid recovered). An entry that carries NO `items` (an
 * external / legacy manifest that only references its pages) is omitted, so the reader can fall back to
 * fetching that one. Empty-but-present items (`[]`) are kept — a canvas legitimately has no notes.
 */
export function annotationsFromManifest(manifest: IIIFManifest): {
  byObject: Record<string, W3CAnnotation[]>;
  readingByObject: Record<string, Record<string, W3CAnnotation[]>>;
} {
  const byObject: Record<string, W3CAnnotation[]> = {};
  const readingByObject: Record<string, Record<string, W3CAnnotation[]>> = {};
  for (const canvas of manifest.items) {
    const objId = objIdFromCanvasId(canvas.id);
    for (const ap of canvas.annotations ?? []) {
      if (ap.items === undefined) continue; // a bare reference — leave it for the fetch fallback
      const m = /\/annotations(?:-(.+))?\.json$/.exec(ap.id);
      if (!m) continue;
      const rid = m[1];
      if (rid === undefined) byObject[objId] = ap.items;
      else (readingByObject[objId] ??= {})[rid] = ap.items;
    }
  }
  return { byObject, readingByObject };
}

/**
 * The inline content for ONE heads AnnotationPage reference, keyed by the ref's `id` in
 * {@link embedHeadsIntoManifest}. `items` is always embedded (possibly `[]`); `partOf`/`label`/`summary`
 * are present only for the pages that carry them (per-Reading partOf+label+summary; a "Base" label when
 * an exhibit has Readings). Mirrors the optional fields of {@link AnnotationPageRef}.
 */
export interface HeadsEmbed {
  items: W3CAnnotation[];
  partOf?: Array<{ id: string; type: "AnnotationCollection" }>;
  label?: LangMap;
  summary?: LangMap;
}

/**
 * Embed each canvas's heads page content INLINE into the manifest's `canvas.annotations[]` references
 * (the write-path inverse of {@link annotationsFromManifest}) — returning a NEW manifest, leaving the
 * input untouched. publishLibrary builds the bare manifest, projects per-canvas heads pages, then calls
 * this to fold them in before writing (a static site / blob: origin can't dereference a bare reference).
 * A ref whose id has no embed is passed through unchanged. Key order on each embedded ref is frozen as
 * `id, type, items, partOf?, label?, summary?` (the published-JSON byte contract — see the byte-stability
 * snapshot in publish/voynich-readings.test.ts). Pure: no mutation of the input manifest or its canvases.
 */
export function embedHeadsIntoManifest(manifest: IIIFManifest, embeds: Map<string, HeadsEmbed>): IIIFManifest {
  return {
    ...manifest,
    items: manifest.items.map((canvas) =>
      canvas.annotations === undefined
        ? canvas
        : {
            ...canvas,
            annotations: canvas.annotations.map((ref): AnnotationPageRef => {
              const e = embeds.get(ref.id);
              if (e === undefined) return ref;
              return {
                id: ref.id,
                type: ref.type,
                items: e.items,
                ...(e.partOf !== undefined ? { partOf: e.partOf } : {}),
                ...(e.label !== undefined ? { label: e.label } : {}),
                ...(e.summary !== undefined ? { summary: e.summary } : {}),
              };
            }),
          },
    ),
  };
}

/** What visitors read when the author gave a section no title. Not stored in the library: it changes with the place. */
export const sectionName = (section: Pick<Section, "title">, index: number): string => section.title.trim() || `Section ${index + 1}`;

/** Project narrative Sections to IIIF Ranges (CONTEXT: Section = Range; the Narrative spine).
 *  Each Range links to the exhibit's narrative-spine AnnotationCollection via `supplementary` (ADR-0017) —
 *  the WADM view of the same Sections — so annotation tools that don't read Ranges still find the narrative. */
export function toRanges(exhibit: Exhibit, opts: ManifestOptions = {}): IIIFRange[] {
  const manifestBase = `${opts.baseUrl ?? ""}${exhibit.slug}`;
  const supplementary = { id: narrativeCollectionId(manifestBase), type: "AnnotationCollection" as const };
  return (exhibit.sections ?? []).map((section: Section, index) => {
    const canvasId = `${manifestBase}/canvas/${section.objectId}`;
    const startId = section.start !== undefined ? `${canvasId}#${section.start}` : canvasId;
    const authored = opts.authoredProse?.get(section.id);
    return {
      id: `${manifestBase}/range/${section.id}`,
      type: "Range",
      label: langMap(sectionName(section, index)),
      ...(section.title.trim() ? {} : { "archie:untitled": true }),
      ...(section.prose !== undefined ? { summary: langMap(section.prose) } : {}),
      ...(authored !== undefined ? { "archie:prose": authored } : {}),
      // A section without an item names no canvas: one that is not in the manifest would tell that something was there.
      items: section.objectId ? [{ id: canvasId, type: "Canvas" as const }] : [],
      ...(section.objectId ? { start: { id: startId, type: "Canvas" as const } } : {}),
      supplementary,
    };
  });
}

/** Deterministic id/path of an exhibit's narrative AnnotationCollection (the WADM view of its Sections).
 *  Both `toRanges` (the Range `supplementary` link) and the publish writer derive the same value, so the
 *  reference resolves without either side knowing the other built it. */
function narrativeCollectionId(manifestBase: string): string {
  return `${manifestBase}/annotations/narrative.json`;
}

/**
 * Project one narrative Section to a WADM annotation (ADR-0017) — the additive, all-round-compatible view a
 * pure annotation tool can read (the canonical transport stays the IIIF Range in `structures[]`). The Range
 * affordances are baked in: `motivation: "supplementing"` (the IIIF supplementary semantics), the title as a
 * IIIF `label`, the active region as a media-fragment `target`, the prose as a `describing` body, the spine
 * position as `archie:order`. Carries NO archie DAG fields, so the reload importer ignores it (no double-count).
 */
export function sectionToAnnotation(section: Section, index: number, manifestBase: string): SectionAnnotation {
  const canvasId = `${manifestBase}/canvas/${section.objectId}`;
  const target: W3CTarget = !section.objectId ? `${manifestBase}/manifest.json` // words about the exhibit
    : section.start !== undefined
      ? {
          type: "SpecificResource",
          source: canvasId,
          selector: fragmentSelector(section.start),
        }
      : canvasId;
  return {
    id: `${manifestBase}/section/${section.id}`,
    type: "Annotation",
    motivation: "supplementing",
    label: langMap(sectionName(section, index)),
    target,
    "archie:role": "section",
    "archie:order": index,
    ...(section.prose !== undefined
      ? { body: { type: "TextualBody", value: section.prose, format: "text/html", purpose: "describing" } satisfies W3CTextualBody }
      : {}),
  };
}

/**
 * Project an Exhibit's narrative Sections to one self-contained WADM AnnotationCollection (ADR-0017): the
 * section-annotations embedded inline in spine order in the `first` AnnotationPage, so a static export needs
 * no second fetch. Each IIIF Range links here via `supplementary`. Returns `undefined` for a non-narrative
 * exhibit (no sections) — nothing to write.
 */
export function sectionsToAnnotationCollection(exhibit: Exhibit, opts: ManifestOptions = {}): W3CAnnotationCollection | undefined {
  const sections = exhibit.sections ?? [];
  if (sections.length === 0) return undefined;
  const manifestBase = `${opts.baseUrl ?? ""}${exhibit.slug}`;
  const id = narrativeCollectionId(manifestBase);
  const items = sections.map((s, i) => sectionToAnnotation(s, i, manifestBase));
  return {
    "@context": WADM_CONTEXT,
    id,
    type: "AnnotationCollection",
    label: langMap(exhibit.title),
    total: items.length,
    first: { id: `${id}#page-1`, type: "AnnotationPage", items, partOf: { id, type: "AnnotationCollection" } },
  };
}

/**
 * Reconstruct narrative Sections from a published manifest's Ranges — the inverse of `toRanges`, so the
 * Viewer reads the narrative spine from the published tree (not from hand-maintained sample-data).
 * Recovers id (from the range IRI), title (label), objectId (canvas IRI), region (`start` #xywh), and
 * prose (`summary`, the published text; `loadLibrary` puts `archie:prose` back for an author,
 * and takes away a label that the author did not write).
 * Round-trip-exact for the fields `toRanges` emits.
 */
export function sectionsFromManifest(manifest: IIIFManifest): Section[] {
  return (manifest.structures ?? []).map((r) => {
    const id = r.id.split("/range/")[1] ?? r.id;
    const canvasId = r.items[0]?.id ?? (r.start?.id ?? "").split("#")[0]!;
    const objectId = canvasId.split("/canvas/")[1] ?? "";
    const startId = r.start?.id ?? "";
    const hashIdx = startId.indexOf("#"); // the canvas IRI has no '#'; the fragment (xywh=/t=) follows it
    const start = hashIdx >= 0 ? startId.slice(hashIdx + 1) : undefined;
    const prose = r.summary !== undefined ? unLang(r.summary) : undefined;
    return {
      id,
      title: unLang(r.label),
      objectId,
      ...(start !== undefined ? { start } : {}),
      ...(prose !== undefined ? { prose } : {}),
    };
  });
}

export function toManifest(exhibit: Exhibit, opts: ManifestOptions = {}): IIIFManifest {
  const baseUrl = opts.baseUrl ?? "";
  const manifestBase = `${baseUrl}${exhibit.slug}`;
  const ranges = toRanges(exhibit, opts);
  const items = exhibit.objects.map((obj) => toCanvas(manifestBase, obj, (exhibit.readings ?? []).map((r) => r.id)));
  const cover = chosenItemOf(exhibit), itsCanvas = cover && items[exhibit.objects.indexOf(cover)]!;
  return {
    // Without an address of the site, the ids begin at its top, where Archie's readers of any age read them. `@base` says
    // so to a reader of JSON-LD, which else starts at this file, one folder lower.
    "@context": isHttpUrl(baseUrl) ? IIIF_PRESENTATION_CONTEXT : [{ "@base": "../" }, IIIF_PRESENTATION_CONTEXT],
    id: `${manifestBase}/manifest.json`,
    type: "Manifest",
    label: langMap(exhibit.title),
    ...(exhibit.summary !== undefined ? { summary: langMap(exhibit.summary) } : {}),
    ...rightsProps(exhibit),
    ...(cover ? { thumbnail: itsCanvas!.thumbnail ?? [{ id: thumbnailCandidates(cover)[0]!, type: "Image" as const }] } : {}),
    ...(exhibit.objects.some((o) => o.id === exhibit.coverItem) ? { [ARCHIE_COVER]: exhibit.coverItem } : {}),
    items,
    ...(ranges.length > 0 ? { structures: ranges } : {}),
  };
}

/** A Canvas whose painting body is an Image but which has no `width`/`height` — IIIF Presentation 3
 *  §5.3 (https://iiif.io/api/presentation/3.0/#53-canvas): "A Canvas must have a rectangular aspect
 *  ratio (described with the `height` and `width` properties) and/or a duration". A Canvas painting
 *  only an Image (no AV, no `duration`) that lacks both dimensions violates this outright. Archie's
 *  `toCanvas` only sets them `if obj.width !== undefined` (above); `obj.width`/`height` come from the
 *  Studio's best-effort ingest-time probe (`ingest-flows.ts` `imageDims`), which resolves `null` —
 *  silently, by design there — on a load failure. Neither of the reference implementations checked
 *  (iiif-prezi3's `add_image()`, `@iiif/parser`'s `Canvas` type) catch this either — Archie has no
 *  prior art to lean on here, so this scans an already-built Manifest to surface the gap post-hoc
 *  rather than at ingest, so `publishLibrary` can report it (site.ts `IncompleteCanvas`) instead of
 *  shipping a spec-non-conformant Canvas with no one told. */
export interface CanvasMissingDimensions {
  canvasId: string;
  /** The Object's authored label, for a human-readable warning. */
  label: string;
}

/** Image-body canvases in `manifest` with no `width`/`height`. AV canvases (Sound/Video bodies) are
 *  correctly dimensionless — spec requires `duration` for those instead, not width/height — so only
 *  `Image` bodies are checked. A map (ADR-0015) has no size either: its body is the address of its tiles. */
export function findCanvasesMissingDimensions(manifest: IIIFManifest): CanvasMissingDimensions[] {
  const out: CanvasMissingDimensions[] = [];
  for (const c of manifest.items) {
    const body = c.items[0]?.items[0]?.body;
    if (body?.type === "Image" && !(ARCHIE_TILE_SOURCE in c) && (c.width === undefined || c.height === undefined)) {
      out.push({ canvasId: c.id, label: unLang(c.label ?? langMap("")) });
    }
  }
  return out;
}
