// The SINGLE Voynich seed — Beinecke MS 408, the genuinely-plural Readings exhibit (ADR-0007).
// Source of truth for both the Viewer (sample-data.ts) and the Studio (apps/studio/src/seed-data.ts).
//
// IMAGE OBJECTS (o1–o11) reference Yale IIIF DIRECTLY (no download): `source` is the bare image-service
// base `https://collections.library.yale.edu/iiif/2/{imageId}` — resolveTileSource (ADR-0004) normalises
// it to `{base}/info.json` and classifies it `kind:"iiif"`, so OSD consumes the institutional tile server.
// imageIds + native px verified against the live IIIF Presentation-3 manifest (collections.library.yale.edu
// /manifests/2002046, 213 canvases) per docs/exhibits/voynich-rewrite/01 §3 + 03 §1.
//
// o12 is the SOUND object (the Kryptogramm sonification of folio 18v) — the AV evidence in the
// cipher/hoax/natural-language debate (04-design §E; 02-av-and-material-manifest §1). It maps to o2 (f18v),
// the very page it sonifies.
import { asObjectId, type AObject, type MetadataEntry, type Reading, type Section } from "@render/core";

export const voynichCredits =
  "Voynich folios courtesy of the Beinecke Rare Book and Manuscript Library, Yale University (MS 408), via the IIIF image service. Sound: Kryptogramm — “04-f18v” (Elias Schwerdtfeger), CC BY-NC-SA 3.0.";

// Yale IIIF image-service base for a canvas imageId. The numeric tail is the imageId (01 §3 URL grammar).
const iiif = (imageId: string) => `https://collections.library.yale.edu/iiif/2/${imageId}`;

// o12 audio. TODO(Wave 2 / build): re-host on one.compost.digital per the CC BY-NC-SA 3.0 Share-Alike
// + attribution requirement (02 §3 / HANDOFF — re-host approved, not yet done). Until then, link the
// Internet Archive master directly. duration 296 s (4:57, 296.96s — 02 §1).
const AV_SOURCE = "https://archive.org/download/kryptogramm/04-f18v.mp3";

// 12 objects: 11 IIIF-direct images across all six MS-408 sections + 1 sound (04-design §B).
// width/height are the manifest's native px (verified live).
//
// RIGHTS (per-object, on the SHARED seed so Studio + Viewer both carry it — AObject extends RightsFields).
// Each folio o1–o11 IS a Beinecke MS 408 leaf → the attribution is truest at the OBJECT level: the
// Public-Domain-Mark license URI (an approved LICENSES entry) + the MS-408 credit. The sound o12 is
// Schwerdtfeger's Kryptogramm, a DIFFERENT rights-holder → its own CC BY-NC-SA 3.0 statement + URI.
// Exported (Archie-a5b1 / V103): a single-folio exhibit's manifest-level licence is exactly its one
// folio's, so `voynich-rosettes` states it rather than making a reader open the object to find it.
export const BEINECKE_RIGHTS = "http://creativecommons.org/publicdomain/mark/1.0/"; // Public Domain Mark 1.0 (LICENSES)
const BEINECKE_STATEMENT = { label: "Source", value: "Beinecke Rare Book & Manuscript Library, Yale University — MS 408 (public domain)" } as const;

// DESCRIPTIVE METADATA (Archie-b50f) — the seed's dcterms entries, so the shipped sample actually
// exercises the reader's facts and the exhibit's own instead of leaving both invisible.
// MS 408 facts (dating, hands, provenance) per docs/exhibits/voynich-rewrite/01; the SET is the
// object default field list (DEFAULT_METADATA_FIELDS.object) plus the three shapes the panel exists
// to handle: a REPEAT (two creators), a RELABEL ("Archive" over dcterms:source), a VERBATIM import
// pair ("Shelfmark", no property), and a LONG value (provenance) that clamps with a Show more.
const VOYNICH_PROVENANCE =
  "Possibly acquired by Rudolf II of Bohemia, who is said to have paid 600 ducats for it; then the " +
  "botanist Jacobus Horčický de Tepenecz, whose erased signature survives on f1r; then Georg Baresch " +
  "of Prague, who sent it to Athanasius Kircher in Rome by 1666; bought by Wilfrid Voynich from the " +
  "Jesuit library at Villa Mondragone, Frascati, in 1912, and given to Yale in 1969.";

/** The per-folio entry list. `label` is the seed's own object label ("f25v — Herbal"), which carries
 *  both the folio number (→ dcterms:identifier) and the manuscript section (→ dcterms:subject). A
 *  label WITHOUT the em-dash separator yields no section, and emits no subject row at all — deriving
 *  a value from a split means handling the no-split case, and " section" is not a fact about a folio. */
const folioMetadata = (label: string): MetadataEntry[] => {
  const [folioId = label, rest = ""] = label.split(" — ");
  const section = (rest.split(" (")[0] ?? rest).trim();
  return [
    { property: "dcterms:creator", value: "Unknown scribe" },
    { property: "dcterms:creator", value: "Unknown illustrator" }, // a REPEAT: one label, stacked values
    { property: "dcterms:date", value: "ca. 1404–1438 (vellum, radiocarbon dated, 95% confidence)" },
    ...(section ? [{ property: "dcterms:subject", value: `${section} section` } as const] : []),
    { property: "dcterms:type", value: "Manuscript folio (vellum)" },
    { property: "dcterms:language", value: "Undeciphered script (“Voynichese”)" },
    { property: "dcterms:identifier", value: `Beinecke MS 408, ${folioId}` },
    // A RELABEL ("Archive" over dcterms:source). Its value is the Yale CATALOG RECORD [YALE-IIIF,
    // 01-manuscript-foundation §Sources] — the resource the folio images are actually derived from —
    // deliberately NOT the holding institution's name. An institution name here near-matches the
    // requiredStatement credit line above it without exactly echoing it, so the (correct) exact-echo-only
    // dedupe rule keeps BOTH and the facts of every folio show a row restating the credit in a second
    // voice. The rule stays as it is — hiding authored data is the worse failure — but the FLAGSHIP seed
    // shouldn't ship that awkward pair as its default impression. The near-match case is pinned in
    // render-core's metadata-display.test.ts, where it belongs.
    { property: "dcterms:source", label: "Archive", value: "https://collections.library.yale.edu/catalog/2002046" },
    { label: "Shelfmark", value: "MS 408" }, // a VERBATIM imported pair — no property
    { property: "dcterms:provenance", value: VOYNICH_PROVENANCE }, // LONG: clamps with a Show more
  ];
};

/** Exhibit-level entries — about the MANUSCRIPT the three exhibits share, never about one folio
 *  (object entries live on the object; the header run must not restate them). */
export const voynichExhibitMetadata: MetadataEntry[] = [
  { property: "dcterms:subject", value: "Beinecke MS 408 — the Voynich manuscript" },
  { property: "dcterms:date", value: "ca. 1404–1438" },
  { property: "dcterms:language", value: "Undeciphered script (“Voynichese”); curatorial text in English" },
];

const folio = (o: AObject): AObject => ({ ...o, rights: BEINECKE_RIGHTS, requiredStatement: { ...BEINECKE_STATEMENT }, metadata: folioMetadata(o.label) });
export const voynichObjects: AObject[] = [
  folio({ id: asObjectId("ex-voynich.o1"), source: iiif("1006076"), label: "f1r — Herbal (opening page)", width: 2972, height: 3766 }),
  folio({ id: asObjectId("ex-voynich.o2"), source: iiif("1006109"), label: "f18v — Herbal (the sonified folio)", width: 2846, height: 3781 }),
  folio({ id: asObjectId("ex-voynich.o3"), source: iiif("1006123"), label: "f25v — Herbal", width: 2863, height: 3769 }),
  folio({ id: asObjectId("ex-voynich.o4"), source: iiif("1006139"), label: "f33v — Herbal", width: 2871, height: 3769 }),
  folio({ id: asObjectId("ex-voynich.o5"), source: iiif("1006194"), label: "f67r — Astronomical (foldout)", width: 4972, height: 3738 }),
  folio({ id: asObjectId("ex-voynich.o6"), source: iiif("1006196"), label: "f68r — Astronomical (foldout star-chart)", width: 7993, height: 3828 }),
  folio({ id: asObjectId("ex-voynich.o7"), source: iiif("1006208"), label: "f75r — Balneological", width: 2852, height: 3759 }),
  folio({ id: asObjectId("ex-voynich.o8"), source: iiif("1006214"), label: "f78r — Balneological", width: 2793, height: 3761 }),
  folio({ id: asObjectId("ex-voynich.o9"), source: iiif("1006231"), label: "f85v–86r — Cosmological (the Rosettes foldout)", width: 7925, height: 7268 }),
  folio({ id: asObjectId("ex-voynich.o10"), source: iiif("1006246"), label: "f99r — Pharmaceutical", width: 2702, height: 3765 }),
  folio({ id: asObjectId("ex-voynich.o11"), source: iiif("1006277"), label: "f116v — Recipes (the final page)", width: 2686, height: 3697 }),
  { id: asObjectId("ex-voynich.o12"), source: AV_SOURCE, label: "Kryptogramm — “04-f18v” (sonified folio 18v)", mediaType: "sound", format: "audio/mpeg", duration: 296,
    rights: "http://creativecommons.org/licenses/by-nc-sa/3.0/",
    requiredStatement: { label: "Sound", value: "Kryptogramm — Elias Schwerdtfeger, CC BY-NC-SA 3.0" } },
];

// Three rival readings of what Voynichese IS (ADR-0007; 03 §1 / 01 §4). Locked even-handed stance:
// equal descriptive weight, no hedging on hoax. cipher violet, hoax rust,
// abjad slate-blue: each differs from the others and from the green of general notes.
export const voynichReadings: Reading[] = [
  { id: "cipher", name: "Cipher reading", description: "The glyphs encode a real language through a cipher or steganographic scheme — the working assumption of the professional cryptanalysts (Currier, the Friedmans, Tiltman) who studied the manuscript.", colour: "#6F4FD8" },
  { id: "hoax", name: "Hoax reading", description: "The glyphs carry no content: Voynich-like text can be generated mechanically from prefix/stem/suffix tables drawn through a Cardan grille (Rugg 2004; Gaskell & Bowern 2022).", colour: "#a3553a" },
  { id: "abjad", name: "Natural-language reading", description: "The glyphs are a real natural language written plaintext in an invented alphabet — statistically compatible with natural language (Amancio et al. 2013), the basis of Bax's 2014 partial abjad-style reading.", colour: "#4c5d8a" },
];

// §G — the 6-beat narrative spine (03 §3). Curator voice (names what the visitor sees — no dev jargon).
export const voynichSections: Section[] = [
  { id: "s1", title: "Herbal", objectId: "ex-voynich.o1", start: "xywh=pixel:200,200,2600,3400", prose: "The book opens as a herbal: a plant to a page, text flowing around the drawing. None of these plants can be named with certainty — some look observed, some invented — and the writing has never been read. Step back, first, to the leaf entire:\n\n[Folio 1r, as a whole object.](archie:voynich/#/o/ex-voynich.o1)" },
  { id: "s2", title: "Astronomical", objectId: "ex-voynich.o5", start: "xywh=pixel:400,300,4000,3100", prose: "The pages widen into fold-out wheels of Sun, Moon, and stars, each star tied to a small labelled word. Conventional zodiac figures appear, but the labels around them stay closed to us." },
  { id: "s3", title: "Balneological", objectId: "ex-voynich.o8", start: "xywh=pixel:200,400,2400,3000", prose: "Small bathing figures move through green networks of pipes and basins. The script shifts character here — measurably a different system than the herbal — as if a second voice took up the pen." },
  { id: "s4", title: "Cosmological", objectId: "ex-voynich.o9", start: "xywh=pixel:2600,2400,2800,2600", prose: "The largest spread in the book unfolds into nine medallions joined by causeways, with castle-like and map-like forms. Whether it charts real places or imagined ones is part of what the page refuses to settle. The same foldout, alone and deep-zoomed, is its own study:\n\n[The Rosettes foldout, in the full grid.](archie:voynich/#/o/ex-voynich.o9)" },
  { id: "s5", title: "Pharmaceutical", objectId: "ex-voynich.o10", start: "xywh=pixel:200,400,2300,3000", prose: "Rows of labelled containers sit beside isolated roots and leaves — many of them tidier copies of plants from the opening herbal, as if assembled into a working reference." },
  { id: "s6", title: "Recipes", objectId: "ex-voynich.o11", start: "xywh=pixel:200,160,2300,420", prose: "The book closes on short starred paragraphs and, on its very last page, a few lines in ordinary Latin script — a later hand reaching in from outside the manuscript's silence." },
];

/** The titles and descriptions of the three examples. A person can see them before any page of the book, so each says
 *  what the book is and what there is to do. */
export const voynichExamples = {
  rosettes: {
    title: "The Rosettes",
    summary: "One large fold-out page of the Voynich manuscript, a book from the 1400s that nobody can read. Zoom in on its nine circles, and compare what three groups of researchers say about them.",
  },
  manuscript: {
    title: "Pages of the Voynich Manuscript",
    summary: "Eleven pages from a book of the 1400s that nobody can read, with plants, stars, bathers and recipes. Open a page to read its notes. The last item is a recording: one page turned into sound.",
  },
  reading: {
    title: "Reading the Unreadable",
    summary: "A walk in six steps through the Voynich manuscript, a book from the 1400s that nobody can read. Each step shows one page and says what people have seen in it.",
  },
} as const;
