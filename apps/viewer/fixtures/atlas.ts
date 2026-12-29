// "Where Languages Go Silent" — the segment-diverse Playground template (③+⑬, seed Archie-eaae).
// Eight regional map pages from the UNESCO Atlas of the World's Languages in Danger (3rd ed., 2010,
// ed. Christopher Moseley), served by the Internet Archive's IIIF endpoint. CC BY-SA 4.0; creator
// UNESCO; identifier atlas-of-the-worlds-languages-in-danger. Template-content rule (CONTEXT.md):
// third-party rights-clean material, never the author's personal work.
//
// Two Readings carry Archie's differentiator (rival interpretations of the SAME marks): the
// Linguist's reading speaks in classifications and speaker counts; the Community reading says what
// the silence means where it falls. Page numbers: canvas N of the IA item; pages are 2550x3301.
import { asObjectId, type Reading } from "@render/core";

const IA = "https://iiif.archive.org/image/iiif/3/atlas-of-the-worlds-languages-in-danger%2FAtlas%20of%20the%20world%27s%20languages%20in%20danger_jp2.zip%2FAtlas%20of%20the%20world%27s%20languages%20in%20danger_jp2%2FAtlas%20of%20the%20world%27s%20languages%20in%20danger_";
const page = (n: number) => `${IA}0${n}.jp2`;

export const atlasTitle = "Where Languages Go Silent";
export const atlasSummary =
  "Eight map pages from UNESCO's Atlas of the World's Languages in Danger (2010) — every dot a language losing its speakers. The same dots read two ways: a linguist's census, and what the quiet means in the places it falls.";

export const atlasRights = {
  // `http:`, not `https:` — the SAME licence, but `LICENSES` (iiif/rights.ts) keys its human labels on
  // the http form, and `licenseLabel` falls back to printing the raw URI for anything it doesn't
  // recognise. With `https:` here all nine of this exhibit's licensed levels rendered the bare string
  // "https://creativecommons.org/licenses/by-sa/4.0/" at the reader instead of "CC BY-SA 4.0"
  // (Archie-a5b1 / V103 — measured: 25 of the seed's 40 licensed items resolved, 15 did not).
  rights: "http://creativecommons.org/licenses/by-sa/4.0/",
  requiredStatement: { label: "Source", value: "UNESCO, Atlas of the World's Languages in Danger, 3rd edition (2010), ed. Christopher Moseley — digitized at the Internet Archive. CC BY-SA 4.0." },
};

export const atlasReadings: Reading[] = [
  { id: "linguist", name: "Linguist's reading", description: "The census view: family, classification, speaker counts, vitality category — the data behind each dot.", colour: "#4c5d8a" },
  { id: "community", name: "Community reading", description: "What the silence means where it falls: who stopped speaking to whom, and what is being done about it.", colour: "#a3553a" },
];

export const atlasObjects = [
  { id: asObjectId("ex-atlas.o1"), source: page(166), label: "North America", width: 2550, height: 3301 },
  { id: asObjectId("ex-atlas.o2"), source: page(176), label: "Western South America", width: 2550, height: 3301 },
  { id: asObjectId("ex-atlas.o3"), source: page(184), label: "The Caucasus", width: 2550, height: 3301 },
  { id: asObjectId("ex-atlas.o4"), source: page(190), label: "Western Africa", width: 2550, height: 3301 },
  { id: asObjectId("ex-atlas.o5"), source: page(196), label: "Siberia", width: 2550, height: 3301 },
  { id: asObjectId("ex-atlas.o6"), source: page(202), label: "The Himalaya", width: 2550, height: 3301 },
  { id: asObjectId("ex-atlas.o7"), source: page(208), label: "South-East Asia", width: 2550, height: 3301 },
  { id: asObjectId("ex-atlas.o8"), source: page(214), label: "Australia", width: 2550, height: 3301 },
];
