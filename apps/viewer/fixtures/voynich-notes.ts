// The notes of the Voynich seed (voynich.ts). A file of their own, because Studio loads them only when the example
// opens: its library page needs the objects, readings and sections, and not these.
// Source of truth for both the Viewer (sample-data.ts) and the Studio (apps/studio/src/example-notes.ts).

// Base captions (purpose:commenting) for the always-visible BASE layer. ONE reading-LESS note per image
// folio o1–o11, so the DEFAULT view (no reading selected — activeReading === null) is never empty:
// annotationsOf() returns these whenever no reading is active (ExhibitView §Q16). Content is NEUTRAL
// curator description of what the folio DEPICTS, drawn from 03-analysis §3 + 01-foundation §2/§3 — NOT
// interpretive (cipher/hoax/abjad stays in the reading notes). Filtered by object id in buildVoynichLog,
// so the SINGLE Rosettes exhibit (o9 only) gets o9's, and the grid/narrative get all eleven. o12 (sound)
// already carries its own AV base — none added here. `region` is an APPROX rect (// xywh APPROX —
// human visual-tune): centred on the folio's characteristic feature, native px per voynichObjects.
export interface VoynichNote { objectId: string; region: [number, number, number, number]; comment: string }
export const voynichNotes: VoynichNote[] = [
  { objectId: "ex-voynich.o1", region: [260, 240, 2400, 3300], comment: "The opening page: a single herbal plant rising the height of the leaf, with the manuscript's first lines of script flowing around it. A faded, erased inscription sits in the top margin — the earliest trace of an owner's hand." },
  { objectId: "ex-voynich.o2", region: [240, 260, 2360, 3260], comment: "A herbal folio in the same plant-to-a-page grammar — one drawing, a block of text set beside it. This is the page sounded aloud in the recording that accompanies the manuscript." },
  { objectId: "ex-voynich.o3", region: [240, 260, 2380, 3260], comment: "A vivid herbal plant in strong colour, among the most often reproduced of the botanical pages. The paint sits over an earlier outline, laid on more crudely than the drawing beneath it." },
  { objectId: "ex-voynich.o4", region: [240, 260, 2380, 3260], comment: "A striking, near-fantastical herbal drawing — a plant that does not match any growing thing with certainty. Its layered paint and ink reward close looking." },
  { objectId: "ex-voynich.o5", region: [300, 240, 4300, 3250], comment: "An astronomical foldout: circular diagrams of Sun, Moon, and stars, wider than a standard leaf. Rings of small labelled words surround the central wheel." },
  { objectId: "ex-voynich.o6", region: [400, 240, 7100, 3350], comment: "A wide foldout star-chart: a dense cluster of stars, each tied to a small written label, spread across an unusually broad leaf." },
  { objectId: "ex-voynich.o7", region: [240, 300, 2360, 3200], comment: "A balneological page: small bathing figures moving through green networks of pipes, pools, and basins, with text running continuously between them." },
  { objectId: "ex-voynich.o8", region: [240, 300, 2300, 3200], comment: "The most reproduced of the bathing pages: nude figures connected by branching green tubes that carry liquid between basins — the signature imagery of this section." },
  { objectId: "ex-voynich.o9", region: [600, 600, 6700, 6100], comment: "The Rosettes — nine medallions joined by causeways and castle-like forms, the largest spread in the manuscript. A six-panel foldout that opens far beyond a single leaf." },
  { objectId: "ex-voynich.o10", region: [220, 300, 2260, 3200], comment: "A pharmaceutical page: rows of labelled containers set beside isolated roots and leaves — several of them tidier copies of plants from the opening herbal." },
  { objectId: "ex-voynich.o11", region: [200, 240, 2280, 3200], comment: "The manuscript's final page: short starred paragraphs and, set apart from the unknown script, a few lines in ordinary Latin written by a later hand." },
];

// Whole-object (Object-level) Notes — a Note whose target is the OBJECT itself (a bare canvas IRI,
// no selector — ADR-0018), not a drawn region. It frames the whole folio in the Viewer and is reachable
// from the note list / finder. Dogfoods the Object rung of the target-scope ladder. Consumers append
// these LAST (after the reading/AV notes) so the existing notes' deterministic logical ids are unchanged.
export interface VoynichWholeNote { objectId: string; comment: string }
export const voynichWholeObjectNotes: VoynichWholeNote[] = [
  { objectId: "ex-voynich.o1", comment: "**The opening leaf, as a whole object.** Quire structure, the ruling of the page, and the erased ownership inscription in the top margin all belong to *folio 1r entire* — not to any single drawn region. This note is attached to the whole object (no box), so the Viewer frames the folio rather than pinning a spot on it." },
  { objectId: "ex-voynich.o9", comment: "**The Rosettes foldout, as a whole object.** The nine medallions, their joining causeways, and the six-panel fold structure are properties of the spread *entire* (f85v–86r) — the largest object in the manuscript. Attached to the whole object (no box), so the Viewer frames the foldout rather than pinning one rosette." },
  // o12 is the SOUND object — a whole-object Note on a recording (no time range): the AV analogue, rendered
  // as the whole-track band above the transcript (ADR-0018), not a timeline mark.
  { objectId: "ex-voynich.o12", comment: "This note is about the whole recording, not any moment in it: the Kryptogramm sonification reads folio 18v end to end. Whether you hear enciphered speech, a grille's rhythm, or an unknown real language is the manuscript's whole condition — so the claim attaches to the track entire." },
];

// POLYGON REGIONS (Archie-f4fb) — the ONLY non-rectangular geometry in the whole seed corpus.
//
// A NEW array rather than a `points` field on VoynichReadingNote, per `.claude/rules/test-fixtures.md`:
// every existing note is untouched, and consumers append these LAST (after the whole-object notes) so
// no existing note's deterministic logical id moves (ADR-0014 durable anchors — the same reason
// voynichWholeObjectNotes is appended last).
//
// WHY A POLYGON IS THE RIGHT SHAPE HERE, not a demonstration of the feature. A rosette is a drawn
// circular medallion inside a six-panel foldout; a box around one necessarily swallows the causeways
// and the corners of its neighbours, so the box is a claim about the wrong thing. The twelve vertices
// below trace the rim of the north-west medallion on o9 (7925×7268) with the slight radius wobble a
// hand-drawn circle actually has. Bounding box 935,740 2095×2140 = 7.8% of the canvas, comfortably
// under `coverage.ts`'s 75% whole-object threshold, so the reader draws it as a REGION (halo) rather
// than routing it to the object frame.
//
// PRIOR ART, opened rather than recalled. anvil — Archie's direct predecessor, same Voynich subject —
// ships polygon annotations in its shipped template, not merely in its editor:
// `anvil/template/exhibits/voynich-manuscript/annotations/88fc0925.json:38` is a 5-vertex irregular
// region and `:91` an 11-vertex traced outline, both in exactly the `<svg><polygon points="x,y x,y …"
// /></svg>` form `parsePolygonPoints` (render-core `geometry/selector.ts:32`) matches. So seeding a
// polygon into shipped content is precedent from this project's own lineage; Archie's rewrite dropped
// it, which is the gap f4fb records. The SVG string is minted here rather than in each consumer
// because render-core exports no SvgSelector constructor (only `fragmentSelector`,
// `geometry/mediafragment.ts:20`) — one source of truth for the value, the same reason geo.ts
// pre-computes its pin geometry for both seeds.
export interface VoynichPolygonNote { objectId: string; points: string; comment: string }
/** The WADM `SvgSelector.value` for a points list — the one place the seed's polygon markup is built. */
export const polygonSelectorValue = (points: string): string => `<svg><polygon points="${points}" /></svg>`;
export const voynichPolygonNotes: VoynichPolygonNote[] = [
  {
    objectId: "ex-voynich.o9",
    points: "1980,740 2498,924 2937,1268 3030,1820 2855,2325 2525,2764 1980,2880 1470,2703 1032,2368 935,1820 1053,1285 1465,928",
    comment: "**The north-west rosette.** One medallion of the nine, traced round its rim rather than boxed: the causeways that leave it at four and eight o'clock belong to the joins, not to this circle, and a rectangle drawn here would claim them. The manuscript's own geometry is round, so the annotation is too.",
  },
  // A SECOND polygon, on o5 rather than o9, and the object choice is load-bearing for the TEST as well
  // as for the content (Archie-f4fb review, BLOCKER-1).
  //
  // The content reason: f67r's astronomical foldout is built out of radial wheels, so a wheel is the
  // same argument as a rosette — round subject, round annotation.
  //
  // The TEST reason: o5 is not in voynich-rosettes, so this note is the one keep() must drop there
  // (fixture-reach.test.ts, seed-carry.test.ts).
  {
    objectId: "ex-voynich.o5",
    points: "1420,940 1928,1140 2290,1557 2257,2112 1920,2528 1420,2745 906,2548 602,2106 555,1559 909,1136",
    comment: "**One wheel of the astronomical foldout.** The page is drawn as a set of rings — a hub, a band of labelled stars, an outer rim — and the claim here is about *this* wheel and not its neighbours on the same sheet. Traced round the rim for the same reason as the rosette: a box would take in the sheet's fold and the wheel beside it.",
  },
];

// Media-bearing whole-object notes, appended LAST by both consumers so published ids do not move.
// The only fixture that reaches NarrativeReader's sheet-to-lightbox route (Archie-0cc6).
//
// On o5 because it is section s2's object (`voynichSections`), so the narrative reader opens on it two
// beats in — a note a reader actually arrives at rather than one parked where only a test would look.
// The prose survives `splitNoteMedia` stripping the image, which is what keeps the ⤢ on the card: a note
// with no text left has nothing to expand, and the sheet is the surface under test.
export interface VoynichMediaNote { objectId: string; comment: string }
export const voynichMediaNotes: VoynichMediaNote[] = [
  {
    objectId: "ex-voynich.o5",
    comment:
      "The wheels on this sheet are usually read beside the herbal pages that open the book — the same hand, a different subject. That comparison page is held here beside them. " +
      "![f1r — the opening herbal leaf, for comparison](https://collections.library.yale.edu/iiif/2/1006076/full/400,/0/default.jpg)",
  },
];

// A per-region reading/tag note. `xywh` is the FragmentSelector pixel rect (string, as authored —
// APPROX, human visual-tune on verify); `reading` is the Reading id (undefined = base); `tags` ride
// alongside as purpose:tagging bodies (apparatus, not interpretation).
export interface VoynichReadingNote { objectId: string; xywh: string; comment: string; reading?: string; tags?: string[] }

// §D — the full reading set: regions R1–R8 + the 3 next-regions (o6/o7/o10) each carry THREE notes
// (cipher/hoax/abjad) on the SAME xywh (mutual exclusivity per reading, ADR-0007 — the toggle flips
// pages). 11 regions × 3 = 33 notes. ORDER IS LOAD-BEARING: the consumers append in array order to
// build a monotonic-`now` log; reordering changes the published logical IDs / byte output.
const R1 = "1500,360,1200,520";
const R2 = "300,1100,1100,620";
const R3 = "200,260,2400,3200";
const R4 = "260,2900,2300,560";
const R5 = "3600,520,420,180";
const O6 = "3400,1400,1000,1000";
const O7 = "300,900,2200,1900";
const R6 = "1400,1600,360,150";
const R7 = "3500,3300,900,700";
const O10 = "320,820,360,150";
const R8 = "200,160,2300,420";
export const voynichReadingNotes: VoynichReadingNote[] = [
  // R1 — f1r (o1, 2972×3766): opening incipit, first text paragraph upper-right beside the plant.
  { objectId: "ex-voynich.o1", xywh: R1, comment: "Under the cipher reading, this is the manuscript's enciphered incipit — the opening lines a cryptographer would attack first, since openings often carry a title or invocation whose plaintext is guessable. The professional codebreakers (Currier, the Friedmans, Tiltman) all began here and none recovered it.", reading: "cipher", tags: ["botanical", "currier-hand-A", "marginalia", "provenance"] },
  { objectId: "ex-voynich.o1", xywh: R1, comment: "Under the grille reading, this paragraph is the first output of a Cardan grille passed over prefix/stem/suffix tables — front-loaded, fluent-looking, and meaningless; its “opening” feel is an artefact of being generated first, not of any title.", reading: "hoax" },
  { objectId: "ex-voynich.o1", xywh: R1, comment: "Under the abjad reading, these are the genuine first words of a natural-language preface in an invented alphabet; word-entropy here matches Latin/English (Landini), and the line behaves as a real text's opening would.", reading: "abjad" },

  // R2 — f18v (o2, 2846×3781): herbal text block beside the plant; the AV-anchored folio.
  { objectId: "ex-voynich.o2", xywh: R2, comment: "Under the cipher reading, this block is enciphered description of the plant beside it — a herbal entry locked under a substitution or steganographic scheme.", reading: "cipher", tags: ["botanical", "currier-hand-A"] },
  { objectId: "ex-voynich.o2", xywh: R2, comment: "Under the grille reading, the block is filler with no relation to the drawing; the apparent “caption” adjacency is the same page-layout habit the forger imitated, not meaning.", reading: "hoax" },
  { objectId: "ex-voynich.o2", xywh: R2, comment: "Under the abjad reading, it is a plaintext herbal note whose statistics are “mostly compatible with natural languages and incompatible with random texts” (Amancio et al. 2013); Bax's method would attack the plant-name label first.", reading: "abjad" },

  // R3 — f25v (o3, 2863×3769): full-page herbal plant + its text (whole-page region).
  { objectId: "ex-voynich.o3", xywh: R3, comment: "Under the cipher reading, drawing and text are a matched entry — the picture keys the cipher, the way a known herbal's illustration would hint at the enciphered plant-name.", reading: "cipher", tags: ["botanical", "currier-hand-A"] },
  { objectId: "ex-voynich.o3", xywh: R3, comment: "Under the grille reading, the vivid later colour over an earlier outline is decoration added to sell the artefact; the text was generated independently of the plant, which is why no plant here is identifiable.", reading: "hoax" },
  { objectId: "ex-voynich.o3", xywh: R3, comment: "Under the abjad reading, this is a real (possibly stylised or composite) plant with a genuine descriptive paragraph; unidentifiability reflects an unfamiliar regional flora, not absence of content.", reading: "abjad" },

  // R4 — f33v (o4, 2871×3769): the near-fantastical herbal drawing + caption line.
  { objectId: "ex-voynich.o4", xywh: R4, comment: "Under the cipher reading, the “imaginary” plant is a deliberate cover image — the cipher's content need not match the picture, so an invented plant hides rather than reveals.", reading: "cipher", tags: ["botanical", "currier-hand-A"] },
  { objectId: "ex-voynich.o4", xywh: R4, comment: "Under the grille reading, the fantastical plant is exactly what a forger with no botanical source produces; image and text are both invented, independently.", reading: "hoax" },
  { objectId: "ex-voynich.o4", xywh: R4, comment: "Under the abjad reading, the drawing is a schematic of a real plant and the caption names it; Bax's program reads such labels by matching glyph-clusters to known plant names.", reading: "abjad" },

  // R5 — f67r (o5, 4972×3738, foldout): a single star-label in the outer ring of the astronomical diagram.
  { objectId: "ex-voynich.o5", xywh: R5, comment: "Under the cipher reading, this one-word label is an enciphered star or month name — a short, high-value crib, which is why cryptanalysts targeted the labelled diagrams.", reading: "cipher", tags: ["astronomical-symbol", "foldout", "label-word"] },
  { objectId: "ex-voynich.o5", xywh: R5, comment: "Under the grille reading, the label is a short grille-drawn token with no referent; its placement on a star is mimicry of real astronomical diagrams, not naming.", reading: "hoax" },
  { objectId: "ex-voynich.o5", xywh: R5, comment: "Under the abjad reading, the label is a real word — plausibly a star or zodiac-figure name — written abjad-style; Bax's 2014 decoding proposed exactly such proper-name readings of Voynichese labels.", reading: "abjad" },

  // o6 — f68r (7993×3828, foldout star-chart): next-region, the star-cluster.
  { objectId: "ex-voynich.o6", xywh: O6, comment: "Under the cipher reading, the cluster of small star-labels is a field of enciphered short tokens — exactly the high-value single-word cribs the codebreakers hunted across the labelled diagrams.", reading: "cipher", tags: ["astronomical-symbol", "foldout"] },
  { objectId: "ex-voynich.o6", xywh: O6, comment: "Under the grille reading, the scattered labels are grille-drawn tokens sprinkled to mimic a real star-chart; their density sells the diagram without any of them naming a star.", reading: "hoax" },
  { objectId: "ex-voynich.o6", xywh: O6, comment: "Under the abjad reading, each label is a genuine star or constellation name in the invented alphabet, distributed across the cluster as a real celestial chart would name its points.", reading: "abjad" },

  // o7 — f75r (2852×3759, balneological): next-region, the pool-and-tube cluster.
  { objectId: "ex-voynich.o7", xywh: O7, comment: "Under the cipher reading, the text threading the pools and tubes is enciphered — and on the balneological pages, in Currier's “Language B,” it may run under a different cipher system than the herbal.", reading: "cipher", tags: ["nymphs", "currier-hand-B"] },
  { objectId: "ex-voynich.o7", xywh: O7, comment: "Under the grille reading, the writing among the pipes is meaningless filler; the statistical shift Currier found here is just a second grille table, not a second language.", reading: "hoax" },
  { objectId: "ex-voynich.o7", xywh: O7, comment: "Under the abjad reading, the text is real language in a genuinely distinct dialect or register (Currier “Language A” vs “B” = two real linguistic states), consistent with natural variation across a long manuscript.", reading: "abjad" },

  // R6 — f78r (o8, 2793×3761, balneological): a label beside one nymph in the tube-network.
  { objectId: "ex-voynich.o8", xywh: R6, comment: "Under the cipher reading, the nymph-label is enciphered — a name or term for the figure or the fluid in the pipes — and the balneological pages, in Currier's “Language B,” may use a different cipher system than the herbal.", reading: "cipher", tags: ["nymphs", "currier-hand-B", "label-word"] },
  { objectId: "ex-voynich.o8", xywh: R6, comment: "Under the grille reading, the label is meaningless filler; the statistical difference Currier found between this section and the herbal is just a second grille table, not a second language.", reading: "hoax" },
  { objectId: "ex-voynich.o8", xywh: R6, comment: "Under the abjad reading, the label is a real word in a genuinely distinct dialect or register (Currier “Language A” vs “B” = two real linguistic states), consistent with natural-language variation across a long manuscript.", reading: "abjad" },

  // R7 — f85v–86r Rosettes (o9, 7925×7268, foldout): label inside the central medallion. Cross-link source (§H).
  { objectId: "ex-voynich.o9", xywh: R7, comment: "Under the cipher reading, the central rosette's label is the key to the whole foldout — a place-name or cosmological term whose decryption would unlock the map's geography. [See the Rosettes alone, deep-zoomed.](archie:voynich-rosettes/)", reading: "cipher", tags: ["astronomical-symbol", "foldout", "label-word"] },
  { objectId: "ex-voynich.o9", xywh: R7, comment: "Under the grille reading, the label is decorative gibberish; the causeways and castles are an impressive visual forgery, and the text laid over them carries no place-names because it carries nothing.", reading: "hoax" },
  { objectId: "ex-voynich.o9", xywh: R7, comment: "Under the abjad reading, the label names a real place or region; the abjad hypothesis is what motivates reading the Rosettes as an actual (if stylised) geographic or cosmographic diagram.", reading: "abjad" },

  // o10 — f99r (2702×3765, pharmaceutical): next-region, the apothecary-jar label.
  { objectId: "ex-voynich.o10", xywh: O10, comment: "Under the cipher reading, the word beside the jar is an enciphered label — the name of a simple or preparation — the kind of short, contextful token cryptanalysts hoped would crack the system.", reading: "cipher", tags: ["apothecary", "label-word"] },
  { objectId: "ex-voynich.o10", xywh: O10, comment: "Under the grille reading, the jar-label is a grille-drawn token placed to imitate an apothecary's inventory; the tidy rows sell a working reference that names nothing.", reading: "hoax" },
  { objectId: "ex-voynich.o10", xywh: O10, comment: "Under the abjad reading, the label is a real word naming the container's contents in the invented alphabet — exactly the proper-name labels Bax's method reads first.", reading: "abjad" },

  // R8 — f116v (o11, 2686×3697, final page): the later Latin-script marginalia (a different hand, NOT Voynichese).
  { objectId: "ex-voynich.o11", xywh: R8, comment: "Under the cipher reading, this Latin line is a later owner's attempted key or crib — someone who believed the book was enciphered and jotted a decryption hint.", reading: "cipher", tags: ["marginalia", "provenance"] },
  { objectId: "ex-voynich.o11", xywh: R8, comment: "Under the grille reading, the Latin is a later reader's failed gloss: proof that even early owners could extract no meaning, so they annotated around the void.", reading: "hoax" },
  { objectId: "ex-voynich.o11", xywh: R8, comment: "Under the abjad reading, the Latin hand is a later scribe glossing the abjad text — treating it as a real language worth translating, which presupposes it has content.", reading: "abjad" },
];

// A reading-bearing AV note on the o12 sound canvas. `t` is the `t=start,end` FragmentSelector range
// (PROVISIONAL pending human listen-confirm). Same body/reading/tag plumbing as a reading note.
export interface VoynichAvNote { t: string; comment: string; reading?: string; tags?: string[] }

// §E — AV-1…4 reading-bearing notes on the o12 sound canvas (03 §4). The fourth, audible row of the
// same toggle. ORDER IS LOAD-BEARING (appended after the reading notes — see consumers). t= PROVISIONAL.
export const voynichAvNotes: VoynichAvNote[] = [
  { t: "0,30", comment: "The machine reads the page aloud, letter for letter. Under the cipher reading you are hearing enciphered speech; under the grille reading you are hearing the rhythm a table-and-overlay produces; under the abjad reading you are hearing a real language you simply don't know. Same sound, three claims. [Read the manuscript through, page by page.](archie:voynich-reading/)" },
  { t: "45,80", comment: "A repeated cadence surfaces. Under the abjad reading this resembles a root-and-pattern morphology (Bax); under the grille reading it is the predictable repetition the prefix/stem/suffix tables force; under the cipher reading it is enciphered structure showing through." },
  { t: "120,160", comment: "Here the “words” cluster like labels. Cryptanalysts attacked exactly such short tokens as cribs (cipher); Rugg's tables emit them just as readily (grille); Bax read them as proper names (abjad)." },
  { t: "250,296", comment: "The reading ends without resolving. That the ear can't decide between language and noise is the manuscript's whole condition — undeciphered, even when sounded." },
  // The only AV note with a reading: av-surface.spec.ts activates it and expects a fifth cue.
  // `abjad` because the natural-language claim is the one that turns on how the recording SOUNDS, which
  // is the only reading an AV note can argue better than a folio can.
  { t: "165,205", reading: "abjad", comment: "Listen to this stretch for word length rather than sound: the runs come in the short, repeating shapes a root-and-pattern morphology produces, and they fall where a reader of an unknown but real language would expect breaks. Under the cipher and hoax readings the same seconds are an artefact of the encoding; here they are speech." },
];
