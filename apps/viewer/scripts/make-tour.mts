// Makes libraries/archie-library.archie.zip: the exhibit "Archie, Annotated", from the pictures and the places that
// scripts/guide-pictures.mjs took. That script runs this one.
//
//   vite-node scripts/make-tour.mts <folder with places.json and one <id>.webp for each stop>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  appendNew, asClientId, asExhibitId, asObjectId, fragmentSelector, libraryToZip,
  type AnnotationLog, type Library,
} from "@render/core";
import { READINGS, STOPS, SUMMARY, TITLE } from "../../../scripts/lib/tour.mjs";
import { library as sample } from "../fixtures/sample-data.js";
import { BASE, canvasIdFor, VIEWER_BASE } from "../src/published-base.js";

const SLUG = "screenshots"; // the address of it, from before: links lead there
const from = process.argv[2];
if (!from) throw new Error("which folder has the pictures?");
type Place = [x: number, y: number, w: number, h: number] | null;
const { size, places } = JSON.parse(readFileSync(join(from, "places.json"), "utf8")) as { size: { width: number; height: number }; places: Record<string, Place[]> };

let log: AnnotationLog = [];
let now = Date.UTC(2026, 11, 29); // the ids of the notes come from it, so they are the same each time
let turn = 0;
const rng = () => { turn = (turn * 16807 + 11) % 2147483647; return turn / 2147483647; };
for (const stop of STOPS) stop.notes.forEach((note, i) => {
  const at = places[stop.id]?.[i], source = canvasIdFor(SLUG, stop.id);
  if (Boolean(at) !== Boolean(note.at)) throw new Error(`${stop.id}: the place of note ${i + 1} was not measured`);
  ({ log } = appendNew(log, {
    target: at ? { type: "SpecificResource", source, selector: fragmentSelector(`xywh=pixel:${at.join(",")}`) } : source,
    body: [
      { type: "TextualBody", value: note.text, purpose: "commenting" },
      ...(note.tags ?? []).map((tag) => ({ type: "TextualBody" as const, value: tag, purpose: "tagging" as const })),
    ],
    motivation: "commenting", lastEditor: asClientId("curator"), now: ++now, rng, reading: note.reading,
  }));
});

const library: Library = {
  id: sample.id, title: "Archie Library", ...(sample.summary ? { summary: sample.summary } : {}),
  exhibits: [{
    id: asExhibitId(SLUG), slug: SLUG, title: TITLE, summary: SUMMARY, readings: READINGS,
    requiredStatement: { label: "Pictures", value: "The book in the pictures is the Voynich Manuscript, Beinecke Rare Book & Manuscript Library, Yale University — MS 408 (public domain). Map: © OpenStreetMap contributors." },
    objects: STOPS.map((stop) => ({ id: asObjectId(stop.id), source: `/assets/${stop.id}.webp`, label: stop.name, mediaType: "image" as const, format: "image/webp", ...size })),
    sections: STOPS.map((stop, i) => ({ id: `sec-${i + 1}`, title: stop.title, objectId: stop.id, prose: stop.prose })),
  }],
};
const bytes = (name: string) => { const b = readFileSync(join(from, name)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
const { zip, missingAssets } = await libraryToZip(library, () => log, { baseUrl: BASE, viewerBase: VIEWER_BASE, getAsset: async (_slug, name) => bytes(name) });
if (missingAssets.length > 0) throw new Error(`no bytes for ${missingAssets.map((m) => m.name).join(", ")}`);
const out = join(import.meta.dirname, "..", "libraries", "archie-library.archie.zip");
writeFileSync(out, zip);
console.log(`${out}: ${STOPS.length} pictures, ${log.length} notes, ${(zip.byteLength / 1e6).toFixed(2)} MB`);
