// IIIF manifest URL → exhibit plan (contributor-broadening ②, seed Archie-bc01).
// A minimal lift of cozy-iiif's parseURL *algorithm* (Cozy.ts:31 — fetch, classify, extract;
// Prior Art/14-import-interop.md): Archie only needs {title, canvases → objects}, so we read the
// image/label/dims subset of Presentation 3 AND legacy Presentation 2 directly instead of pulling
// @iiif/parser for full normalization. DOM-free + fetch-free: callers fetch, this module plans.

import { matchDctermsProperty, dctermsLabel, METADATA_EXCLUDED_PROPERTIES, DEFAULT_ATTRIBUTION_LABEL, hasImageExtension, type MetadataEntry, type RightsFields } from "@render/core";

/** One planned object from a manifest canvas — mirrors ExhibitMeta's object fields. */
export interface PlannedObject {
  source: string;
  label: string;
  width?: number;
  height?: number;
  mediaType?: "sound" | "video";
  duration?: number;
  /** Descriptive entries mapped from the canvas's `metadata` pairs (Archie-c6bf). */
  metadata?: MetadataEntry[];
}

/** What the manifest holds and the plan does not. Every count is ≥ 0; a plan with all zeros omits it. */
export interface LeftOut {
  /** Canvases with nothing Archie can show, so they became no object. */
  canvases: number;
  /** Further content on canvases that did import: the other options of a `Choice`, and further layers. */
  extras: number;
  /** Objects imported whole because their crop, rotation or time range could not be applied. */
  unadjusted: number;
  /** Notes embedded in the manifest. */
  notes: number;
  /** Lists of notes that the manifest only links to; the number inside each is not known. */
  noteLists: number;
}

export interface ManifestPlan {
  title: string;
  /** Manifest-level `summary` (P3) / `description` (P2) → the exhibit's NATIVE summary. */
  summary?: string;
  /** Manifest-level `rights` (P3) / `license` (P2) → the exhibit's NATIVE license URI. */
  rights?: string;
  /** Manifest-level `requiredStatement` (P3) / `attribution` (P2) → the exhibit's NATIVE credit. */
  requiredStatement?: RightsFields["requiredStatement"];
  /** Manifest-level `metadata` pairs → the exhibit's descriptive entries (Archie-c6bf). */
  metadata?: MetadataEntry[];
  objects: PlannedObject[];
  /** Absent when the plan holds everything. */
  leftOut?: LeftOut;
}

/** The one wording for a LeftOut, shared by the preview and both summaries. */
export function leftOutNote(l: LeftOut): string {
  const count = (n: number, one: string, many: string) => (n > 0 ? [`${n} ${n === 1 ? one : many}`] : []);
  const parts = [
    ...count(l.canvases, "canvas with nothing Archie can show", "canvases with nothing Archie can show"),
    ...count(l.extras, "other version or layer of a canvas", "other versions or layers of a canvas"),
    ...count(l.notes, "note", "notes"),
    ...count(l.noteLists, "linked list of notes or page text", "linked lists of notes or page text"),
  ];
  const whole = count(l.unadjusted, "item is added whole, without its crop, rotation or time range", "items are added whole, without their crop, rotation or time range");
  return [...(parts.length ? [`Left out: ${parts.join(" · ")}.`] : []), ...whole.map((w) => `${w}.`)].join(" ");
}

/** IIIF label → display string: P3 {lang: [values]} (first value of any language, "none" first),
 *  P2 plain string or {"@value": ...} forms. */
export function labelToString(label: unknown, fallback: string): string {
  if (typeof label === "string") return label.trim() || fallback;
  if (Array.isArray(label)) return labelToString(label[0], fallback);
  if (label && typeof label === "object") {
    const o = label as Record<string, unknown>;
    if (typeof o["@value"] === "string") return (o["@value"] as string).trim() || fallback;
    const langs = ["none", "en", ...Object.keys(o)];
    for (const k of langs) {
      const v = o[k];
      if (Array.isArray(v) && typeof v[0] === "string" && v[0].trim()) return v[0].trim();
    }
  }
  return fallback;
}

/** IIIF value → ALL its display strings, one per repeated entry (Archie-c6bf import mapping).
 *  P3 language map: the FIRST language's values ("none", then "en", then first key) — each array
 *  element becomes one repeated entry. P2 forms: plain string, `{"@value"}`, or arrays of either.
 *  Blank strings are dropped. */
function valuesToStrings(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (Array.isArray(value)) return value.flatMap(valuesToStrings);
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (typeof o["@value"] === "string") return valuesToStrings(o["@value"]);
    for (const k of ["none", "en", ...Object.keys(o)]) {
      const v = o[k];
      if (Array.isArray(v) && v.some((x) => typeof x === "string" && x.trim())) return valuesToStrings(v);
    }
  }
  return [];
}

/**
 * Map a IIIF `metadata` pair list (P3 or P2) → Archie MetadataEntry[] (Archie-c6bf, fixed mapping):
 *  • label matches a dcterms preferred label / import alias (case-insensitive) → `{ property,
 *    label: original-when-it-differs-from-the-preferred-label, value }`;
 *  • label maps to an EXCLUDED property (title/description/abstract/rights/license — the native-field
 *    collision set) → VERBATIM `{ label, value }`: never double-author, never clobber a native field;
 *  • no match → verbatim `{ label, value }`.
 * A multi-valued pair (language-map array / repeated P2 values) yields one entry PER value.
 */
export function metadataEntriesFromPairs(raw: unknown): MetadataEntry[] {
  const out: MetadataEntry[] = [];
  for (const pair of asArray(raw)) {
    const label = labelToString(pair["label"] ?? pair["@label"], "");
    if (!label) continue; // a pair with no legible label can't be displayed or matched — skip it
    const values = valuesToStrings(pair["value"] ?? pair["@value"]);
    const property = matchDctermsProperty(label);
    const mapped = property !== undefined && !METADATA_EXCLUDED_PROPERTIES.has(property) ? property : undefined;
    for (const value of values) {
      if (mapped !== undefined) {
        // Keep the third party's own wording when it differs from the vocabulary's preferred label
        // (an alias like "Author" → dcterms:creator by definition differs) — lossless display.
        out.push({ property: mapped, ...(label !== dctermsLabel(mapped) ? { label } : {}), value });
      } else {
        out.push({ label, value });
      }
    }
  }
  return out;
}

export type Json = Record<string, unknown>;
// Exported so collection-import.ts (Archie-cc77) reuses the ONE id/array reader instead of
// re-deriving P3-vs-P2 shape handling — a second copy would drift the way the open-seam copies did.
export const asArray = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : v ? [v as Json] : []);
export const idOf = (o: Json | undefined): string => String(o?.["id"] ?? o?.["@id"] ?? "");

const typeOf = (o: Json): string => String(o["type"] ?? o["@type"] ?? "");

/** Sniff a fetched IIIF document by its type field (P3 `type` / P2 `@type`) and shape. Shared by
 *  manifestToExhibit (one-manifest contract) and collection traversal (Archie-cc77, PLAN §7).
 *  "unknown" folds BOTH non-objects and object shapes we don't read — manifestToExhibit maps it to
 *  the "didn't return a IIIF manifest" refusal. */
export function classifyIiifDocument(json: unknown): "manifest" | "collection" | "unknown" {
  if (!json || typeof json !== "object") return "unknown";
  const m = json as Json;
  const type = String(m["type"] ?? m["@type"] ?? "");
  if (/Collection/i.test(type)) return "collection";
  const isManifest = /Manifest$/i.test(type) || Array.isArray((asArray(m["sequences"])[0] ?? {})["canvases"]);
  return isManifest ? "manifest" : "unknown";
}

/** Is this `service` entry a IIIF Image API service? Bodies on real institutional manifests also
 *  carry auth/search services — preferring one of those would import a silently-broken source. */
function isImageService(service: Json | undefined): boolean {
  if (!service) return false;
  const t = String(service["type"] ?? service["@type"] ?? "");
  const hint = String(service["profile"] ?? "") + String(service["@context"] ?? "");
  return /^ImageService\d/i.test(t) || /api\/image\//i.test(hint);
}

function mediaTypeOf(body: Json): "sound" | "video" | undefined {
  const t = typeOf(body);
  if (/sound|audio/i.test(t)) return "sound";
  if (/video/i.test(t)) return "video";
  return undefined;
}

/** A painting body, reduced to one thing Archie can show. */
interface ResolvedBody {
  /** The image, sound or video itself, inside any Choice or SpecificResource. */
  resource: Json;
  source: string;
  /** The resource is shown whole although the manifest asks for a part or a rotation of it. Canvas
   *  dimensions and duration then describe the part, not `source`. */
  unadjusted: boolean;
  /** Options of a Choice that were not taken. */
  alternates: number;
}

/**
 * The one reader of IIIF body shapes (P3 and P2). Null = nothing Archie can show.
 *  • `Choice`: the first usable option. P3 §"Choice" and cookbook 0033/0434 put the default first in
 *    `items`; P2.1 §6.3 names it `default`, before `item`. Mirador reads both the same way
 *    (docs/research/prior-art/13-i18n-localization.md, MiradorCanvas.js:71-90).
 *  • `SpecificResource`: its `source` (P2.1 §6.1: `full`), cropped and rotated by an `ImageApiSelector`
 *    (cookbook 0299, 0040) when the image service can do it. Its own `id` is an identifier, not an address.
 */
function resolveBody(raw: unknown): ResolvedBody | null {
  const body = (typeof raw === "string" ? { id: raw } : raw) as Json | null | undefined;
  if (!body || typeof body !== "object") return null;
  const type = typeOf(body);

  if (/(^|:)Choice$/i.test(type)) {
    const options = [body["default"], ...asArray(body["items"]), ...asArray(body["item"])]
      .filter((o) => o && o !== NOTHING && idOf(o as Json) !== NOTHING);
    for (const option of options) {
      const taken = resolveBody(option);
      if (taken) return { ...taken, alternates: taken.alternates + options.length - 1 };
    }
    return null;
  }

  if (/(^|:)SpecificResource$/i.test(type)) {
    const whole = resolveBody(asArray(body["source"] ?? body["full"])[0]);
    if (!whole) return null;
    const selectors = asArray(body["selector"]);
    if (selectors.length === 0 && !body["styleClass"] && !body["style"]) return whole;
    const selector = selectors.find((s) => /ImageApiSelector$/i.test(typeOf(s)));
    const source = selector && !mediaTypeOf(whole.resource) ? imageApiSource(whole, selector) : undefined;
    return source ? { ...whole, source } : { ...whole, unadjusted: true };
  }

  // Text, data and 3D have an address too, but no object can show them.
  if (/text|dataset|model|canvas/i.test(type)) return null;
  const id = idOf(body);
  if (mediaTypeOf(body)) return id ? { resource: body, source: id, unadjusted: false, alternates: 0 } : null;
  // Prefer the Image-API service base (deep-zoomable; matches Archie's existing object sources), else the
  // direct URL. AV bodies never take a service — theirs are auth/search, not media.
  const [url, fragment] = id.split("#");
  const source = idOf(asArray(body["service"]).find(isImageService)) || url;
  // A `#xywh=` crop (P2.1 §6.1) counts in pixels of this file, which need not be the service's pixels.
  return source ? { resource: body, source, unadjusted: /xywh=/.test(fragment ?? ""), alternates: 0 } : null;
}

/** P2.1 §6.3: a Choice option that means "show nothing". */
const NOTHING = "rdf:nil";

/** The Image API address of the part and rotation an ImageApiSelector asks for (defaults: whole image,
 *  no rotation), or undefined when the service cannot make it. */
function imageApiSource({ resource, source }: ResolvedBody, selector: Json): string | undefined {
  const region = String(selector["region"] ?? "full");
  const rotation = String(selector["rotation"] ?? "0");
  if (region === "full" && rotation === "0") return source;
  if (!/^(full|square|(pct:)?\d+(\.\d+)?(,\d+(\.\d+)?){3})$/.test(region) || !/^!?\d+(\.\d+)?$/.test(rotation)) return undefined;
  const service = asArray(resource["service"]).find(isImageService);
  if (!service && hasImageExtension(source)) return undefined; // a plain file, with no server to crop it
  const hint = service ? typeOf(service) + String(service["@context"] ?? "") + String(service["profile"] ?? "") : "";
  if (/level0/i.test(hint)) return undefined; // level 0 serves prepared files only
  // "max" replaced "full" in Image API 3; every version 2 server accepts "full".
  const size = /ImageService2|image\/2/i.test(hint) ? "full" : "max";
  return `${source.replace(/\/$/, "")}/${region}/${size}/${rotation}/default.jpg`;
}

/** Every painting body on a canvas: P3 items → AnnotationPage → annotation → body, P2 images → resource. */
function paintingBodies(canvas: Json, isP3: boolean): unknown[] {
  if (!isP3) return asArray(canvas["images"]).flatMap((anno) => asArray(anno["resource"]));
  return asArray(canvas["items"]).flatMap((page) => asArray(page["items"])).flatMap((anno) => asArray(anno["body"]));
}

/** Count the notes a manifest carries, at any level: P3 `annotations`, P2 `otherContent`. */
function countNotes(manifest: Json): Pick<LeftOut, "notes" | "noteLists"> {
  let notes = 0, noteLists = 0;
  const queue: unknown[] = [manifest];
  while (queue.length > 0) {
    const node = queue.pop();
    if (!node || typeof node !== "object") continue;
    for (const [key, value] of Object.entries(node)) {
      if (key !== "annotations" && key !== "otherContent") { queue.push(value); continue; }
      for (const list of asArray(value)) {
        const inside = list["items"] ?? list["resources"];
        if (Array.isArray(inside)) notes += inside.length;
        else noteLists++;
      }
    }
  }
  return { notes, noteLists };
}

export class ManifestImportError extends Error {}

/** Plan an exhibit from a fetched IIIF manifest (Presentation 3 or 2). Throws ManifestImportError
 *  with a user-facing message for collections and shapes we don't read. */
export function manifestToExhibit(json: unknown, url: string): ManifestPlan {
  const kind = classifyIiifDocument(json);
  if (kind === "collection") {
    throw new ManifestImportError(
      "This is a IIIF Collection (a list of manifests). Paste the URL of a single manifest instead.",
    );
  }
  if (kind !== "manifest") throw new ManifestImportError("That URL didn't return a IIIF manifest.");
  const m = json as Json;
  const type = String(m["type"] ?? m["@type"] ?? "");
  const isP3 = /Manifest$/i.test(type) && Array.isArray(m["items"]);

  const canvases: Json[] = isP3 ? asArray(m["items"]) : asArray(asArray(m["sequences"])[0]?.["canvases"]);
  const objects: PlannedObject[] = [];
  const leftOut: LeftOut = { canvases: 0, extras: 0, unadjusted: 0, ...countNotes(m) };
  for (let i = 0; i < canvases.length; i++) {
    const canvas = canvases[i]!;
    const bodies = paintingBodies(canvas, isP3).map(resolveBody);
    const shown = bodies.find((b) => b !== null);
    if (!shown) { leftOut.canvases++; continue; }
    leftOut.extras += bodies.reduce((n, b) => n + 1 + (b?.alternates ?? 0), -1);
    if (shown.unadjusted) leftOut.unadjusted++;
    const { resource: body, source } = shown;
    const mediaType = mediaTypeOf(body);
    // Dims resolve as a PAIR from one source — mixing canvas width with body height could pair
    // inconsistent aspect ratios.
    const dimsOf = (o: Json) => (Number(o["width"]) && Number(o["height"]) ? { width: Number(o["width"]), height: Number(o["height"]) } : null);
    const dims = (shown.unadjusted ? null : dimsOf(canvas)) ?? dimsOf(body);
    const duration = Number((shown.unadjusted ? undefined : canvas["duration"]) ?? body["duration"]) || undefined;
    // Per-canvas descriptive metadata → this object's entries (Archie-c6bf).
    const canvasMeta = metadataEntriesFromPairs(canvas["metadata"]);
    objects.push({
      source,
      label: labelToString(canvas["label"], `Canvas ${i + 1}`),
      ...(mediaType ? { mediaType, ...(duration ? { duration } : {}) } : dims ?? {}),
      ...(canvasMeta.length ? { metadata: canvasMeta } : {}),
    });
  }
  if (objects.length === 0) throw new ManifestImportError("That IIIF link has no images or media Archie can add.");

  const fallbackTitle = (() => {
    try { return new URL(url).hostname; } catch { return "Untitled exhibit"; }
  })();

  // Manifest-level descriptive data (Archie-c6bf): stop dropping what institutions author.
  // The IIIF TYPED slots land on the NATIVE fields (they ARE those fields — research asset §4):
  // summary/description → summary, rights/license → rights, requiredStatement/attribution → credit.
  // The free-form `metadata` pairs map to the exhibit's entries.
  const summary = labelToString(m["summary"] ?? m["description"], "");
  const rightsRaw = m["rights"] ?? m["license"];
  const rights = typeof rightsRaw === "string" ? rightsRaw.trim() : idOf(asArray(rightsRaw)[0]);
  const requiredStatement = (() => {
    const rs = m["requiredStatement"] as Json | undefined;
    if (rs && typeof rs === "object") {
      const value = labelToString(rs["value"], "");
      if (value) return { label: labelToString(rs["label"], DEFAULT_ATTRIBUTION_LABEL), value };
    }
    const attribution = labelToString(m["attribution"], ""); // P2
    return attribution ? { label: DEFAULT_ATTRIBUTION_LABEL, value: attribution } : undefined;
  })();
  const manifestMeta = metadataEntriesFromPairs(m["metadata"]);

  return {
    title: labelToString(m["label"], fallbackTitle),
    ...(summary ? { summary } : {}),
    ...(rights ? { rights } : {}),
    ...(requiredStatement ? { requiredStatement } : {}),
    ...(manifestMeta.length ? { metadata: manifestMeta } : {}),
    objects,
    ...(Object.values(leftOut).some((n) => n > 0) ? { leftOut } : {}),
  };
}
