// The way to the examples that come with Archie. Their items and texts are in example-exhibits.ts, and their notes in
// example-notes.ts: a start needs them only when it has to store them, so they are no part of the first load.
import {
  WORKING_IRI_BASE,
  type AnnotationSession, type ClientId, type WorkingExhibitMeta,
  mediaFragmentValue, fragmentSelector,
} from "@render/core";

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

/** What a start asks of an example that is stored: is it the one of this Archie? example-exhibits.test.ts holds this list
 *  to the examples themselves. */
export interface ExampleMark { slug: string; seedVersion: number; items: number; first: string | undefined }
export const EXAMPLE_MARKS: readonly ExampleMark[] = [
  { slug: "voynich-rosettes", seedVersion: 2, items: 1, first: "https://collections.library.yale.edu/iiif/2/1006231" },
  { slug: "voynich", seedVersion: 3, items: 12, first: "https://collections.library.yale.edu/iiif/2/1006076" },
  { slug: "voynich-reading", seedVersion: 2, items: 12, first: "https://collections.library.yale.edu/iiif/2/1006076" },
  { slug: "language-atlas", seedVersion: 1, items: 8, first: "https://iiif.archive.org/image/iiif/3/atlas-of-the-worlds-languages-in-danger%2FAtlas%20of%20the%20world%27s%20languages%20in%20danger_jp2.zip%2FAtlas%20of%20the%20world%27s%20languages%20in%20danger_jp2%2FAtlas%20of%20the%20world%27s%20languages%20in%20danger_0166.jp2" },
  { slug: "geo-map", seedVersion: 2, items: 1, first: "https://tile.openstreetmap.org/{z}/{x}/{y}.png" },
  { slug: "sampler", seedVersion: 2, items: 3, first: "https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/360/Big_Buck_Bunny_360_10s_1MB.mp4" },
];
export interface Examples { marks: readonly ExampleMark[]; load: () => Promise<readonly WorkingExhibitMeta[]> }
export const EXAMPLES: Examples = { marks: EXAMPLE_MARKS, load: () => import("./example-exhibits.js").then((m) => m.DEFAULT_EXHIBITS) };

/** By exhibit id, the item that is the cover (coverOf): the first picture of these is the first page of the manuscript
 *  too. A copy that an author makes has another id, and the usual cover. */
export const EXAMPLE_COVERS: Readonly<Record<string, string>> = { "ex-voynich-reading": "ex-voynich.o8", "ex-sampler": "ex-sampler.sv1" };

/** The notes of the examples. The library page does not show them, so they are no part of the first load. */
const exampleNotes = () => import("./example-notes.js");
/** Fetch them ahead, so that an example opens without a wait, and also after the connection goes. */
export const fetchExampleNotes = (): void => { void exampleNotes().catch(() => {}); };

const SEEDED: ReadonlySet<string> = new Set(EXAMPLE_MARKS.map((e) => e.slug));
/** The per-slug seed factory: returns a thunk that builds the seed session for a default slug, or null
 *  for a user-created exhibit (no seed). The `author` is threaded so seeded notes stamp the live identity. */
export const seededFor = (author: ClientId, slug: string): (() => Promise<AnnotationSession>) | null =>
  SEEDED.has(slug) ? async () => (await exampleNotes()).seeded(author, slug) : null;
