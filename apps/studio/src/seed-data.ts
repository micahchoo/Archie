// Seed / default-exhibit data (the DOMINO cut out of App.svelte — pure data + constructors). Owns:
//   - BASE (the demo Library's canonical baseUrl) + the pixel-region selector constructor,
//   - the bundled DEFAULT_EXHIBITS (the three-layout Voynich exercise + the atlas + the geo-map),
//   - the way to their notes, which load when an example opens (example-notes.ts).
// The SHARED authored content comes from the Viewer's voynich.ts / atlas.ts / geo.ts (single source of truth, §A)
// — both apps read it.
import {
  WORKING_IRI_BASE,
  type AnnotationSession, type ClientId,
  type AObject, type WorkingExhibitMeta,
  mediaFragmentValue, fragmentSelector,
} from "@render/core";
import { atlasTitle, atlasSummary, atlasRights, atlasReadings, atlasObjects } from "../../viewer/fixtures/atlas.js";
import { voynichObjects, voynichReadings, voynichSections } from "../../viewer/fixtures/voynich.js";
// The geo-annotation prototype's content lives in the SHARED fixture (single source of truth, §A) — the
// SAME module the Viewer's published bake reads.
import { geoRights, geoTitle, geoSummary, geoObjects } from "../../viewer/fixtures/geo.js";
// The Showroom Sampler — a NEW shared fixture (video + audio + a media-bearing note) consumed by both
// Studio (here) and the Viewer (sample-data.ts). Additive: it does NOT touch the voynich object set.
import { samplerTitle, samplerSummary, samplerObjects } from "../../viewer/fixtures/sampler.js";

/** The working-store IRI base — every authored/seeded note targets `${BASE}{slug}/canvas/{objId}`.
 *  Sourced from core's WORKING_IRI_BASE (the ONE namespace the Viewer's live source projects with), so
 *  the Studio writer and the live reader can't drift — the cause of "live exhibit shows no notes" when
 *  they did. App.svelte + ingest-flows share this; it is an internal identifier, NOT the published base. */
export const BASE = WORKING_IRI_BASE;

/** A pixel-region (xywh) selector target on a canvas — the OSD draw analogue. The value + selector
 *  shape are both minted by core (mediaFragmentValue + fragmentSelector) so they're one source of truth. */
export const rectSel = (canvas: string, x: number, y: number, w: number, h: number) => ({
  type: "SpecificResource" as const, source: canvas,
  selector: fragmentSelector(mediaFragmentValue({ box: { x, y, w, h }, unit: "pixel" })),
});

// §B object set: 11 IIIF-direct images + 1 sound (o12). Spread width/height/mediaType/duration
// conditionally — o12 (sound) carries no dims, and exactOptionalPropertyTypes forbids `width: undefined`.
const objMeta = (o: AObject) => ({ id: o.id, source: o.source, label: o.label, ...(o.width !== undefined ? { width: o.width } : {}), ...(o.height !== undefined ? { height: o.height } : {}), ...(o.mediaType ? { mediaType: o.mediaType } : {}), ...(o.duration !== undefined ? { duration: o.duration } : {}) });
const voynichObjMeta = voynichObjects.map(objMeta);
// Sampler object set: sv1 (video) + sa1 (sound). WorkingObjectMeta has no `format` field, so carry only
// mediaType/duration — `mediaType === "video"` is the load-bearing field that opens sv1 in AvEditor's
// VIDEO (frame-draw) mode.
const samplerObjMeta = samplerObjects.map(objMeta);

// The default exhibits on first run: the imported Voynich manuscript (../../viewer/fixtures/voynich.ts),
// one shared seed rendered three ways (rosettes / grid / narrative), the atlas, the geo-map, and the sampler.
export const DEFAULT_EXHIBITS: WorkingExhibitMeta[] = [
  // THE THREE-LAYOUT EXERCISE — one shared seed (../../viewer/fixtures/voynich.ts), three exhibits, each a
  // different Archie layout. The authored readings/sections come from the SHARED voynich.ts (§G / ADR-0007).
  // seedVersion forces the onMount reconcile to treat a pre-exercise persisted copy as STALE and reseed
  // (the old single `voynich` was narrative @seedVersion 1 → bumped to 2 now it's the GRID main).
  // The leading surface is DERIVED from content (ADR-0016): `layout` is no longer written — resolveLayout
  // re-derives it (sections ⇒ narrative; >1 object ⇒ grid; one ⇒ single). The shape below IS the intent.
  // SINGLE — only o9 (the Rosettes foldout); no sections, one object → single.
  { id: "ex-voynich-rosettes", slug: "voynich-rosettes", title: "The Rosettes", seedVersion: 1, readings: voynichReadings, objects: voynichObjMeta.filter((o) => o.id === "ex-voynich.o9") },
  // GRID — all 11 folios + the sounded page; NO sections, >1 object → grid (the main voynich slug).
  { id: "ex-voynich", slug: "voynich", title: "The Whole Manuscript", seedVersion: 2, readings: voynichReadings, objects: voynichObjMeta },
  // NARRATIVE — all + the sounded page, the 6-beat spine; sections present → narrative.
  { id: "ex-voynich-reading", slug: "voynich-reading", title: "Reading the Unreadable", seedVersion: 1, readings: voynichReadings, sections: voynichSections, objects: voynichObjMeta },
  // MAP/CLASSROOM — the segment-diverse template (③+⑬, Archie-eaae; user-decided in the grill):
  // UNESCO's endangered-languages atlas via the Internet Archive (CC BY-SA 4.0 — template-content
  // rule: third-party rights-clean, never the author's personal work). Two Readings demonstrate
  // the rival-interpretations differentiator in a non-manuscript register. DRAFT — human-gated.
  { id: "ex-atlas", slug: "language-atlas", title: atlasTitle, summary: atlasSummary, seedVersion: 1, readings: atlasReadings, ...atlasRights, objects: atlasObjects.map((o) => ({ ...o, ...atlasRights })) },
  // GEO MAP — the geo-annotation prototype (DESIGN.md / ADR-0015). One slippy-map basemap object, geo-annotated
  // with pins anchored to lng/lat. Descriptor / object / title / summary all come from the SHARED
  // ../../viewer/fixtures/geo.ts (single source of truth) — the SAME source the Viewer's published bake reads,
  // so the Studio playground and the published demo can't drift.
  { id: "ex-geo", slug: "geo-map", title: geoTitle, summary: geoSummary, seedVersion: 1, ...geoRights, objects: geoObjects.map((o) => ({ ...o, ...geoRights })) },
  // SAMPLER — the AV + note-media demo: a VIDEO object (sv1 → AvEditor frame mode) + an AUDIO object
  // (sa1). >1 object, no sections → grid. A NEW exhibit from the SHARED ../../viewer/fixtures/sampler.ts
  // (same source the Viewer bakes), so Studio and the published demo can't drift. Additive — the voynich
  // object set is untouched.
  { id: "ex-sampler", slug: "sampler", title: samplerTitle, summary: samplerSummary, seedVersion: 1, objects: samplerObjMeta },
];

/** By exhibit id, the item that is the cover (coverOf): the first picture of these is the first page of the manuscript
 *  too. A copy that an author makes has another id, and the usual cover. */
export const EXAMPLE_COVERS: Readonly<Record<string, string>> = { "ex-voynich-reading": "ex-voynich.o8", "ex-sampler": "ex-sampler.sv1" };

/** The notes of the examples. The library page does not show them, so they are no part of the first load. */
const exampleNotes = () => import("./example-notes.js");
/** Fetch them ahead, so that an example opens without a wait, and also after the connection goes. */
export const fetchExampleNotes = (): void => { void exampleNotes().catch(() => {}); };

const SEEDED: ReadonlySet<string> = new Set(DEFAULT_EXHIBITS.map((e) => e.slug));
/** The per-slug seed factory: returns a thunk that builds the seed session for a default slug, or null
 *  for a user-created exhibit (no seed). The `author` is threaded so seeded notes stamp the live identity. */
export const seededFor = (author: ClientId, slug: string): (() => Promise<AnnotationSession>) | null =>
  SEEDED.has(slug) ? async () => (await exampleNotes()).seeded(author, slug) : null;
