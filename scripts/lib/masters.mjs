// The six real digitization masters that the web-tier sweep (scripts/perf/webptierrun.mjs) and the
// acceptance corpus (scripts/accept/gen-corpus.mjs) both sample.
//
// They are NOT committed — multi-MB, and their licences are the institutions', not ours. If a URL
// rots, replace it with another master of the SAME CLASS (parchment folio / film scan / oil painting /
// letterpress page / herbarium sheet) — the classes are what the runs sample, not the particular images.
import fs from "node:fs";
import path from "node:path";

export const CACHE = "/tmp/archie-masters";

const commons = (file) => `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}`;
const MASTERS = [
  // Parchment manuscript folio — the repo's own Voynich seed material (apps/viewer/fixtures/voynich.ts:22).
  ["manuscript-folio.jpg", "https://collections.library.yale.edu/iiif/2/1006076/full/max/0/default.jpg"],
  // Wide foldout from the same digitization run.
  ["manuscript-foldout.jpg", "https://collections.library.yale.edu/iiif/2/1006194/full/max/0/default.jpg"],
  // B&W large-format film scan (Lange, Migrant Mother — LOC FSA).
  ["photo-bw-portrait.jpg", `${commons("Migrant_Mother_(LOC_fsa.8b29516).jpg")}?width=4000`],
  // Oil-on-canvas painting, Google Art Project capture.
  ["painting-oil.jpg", `${commons("Vincent_van_Gogh_-_Wheatfield_with_crows_-_Google_Art_Project.jpg")}?width=5000`],
  // Letterpress incunabulum page — high-contrast text, the class that behaves least like a photograph.
  ["printed-page-incunabulum.jpg", commons("C Valerij Flacci Setini Balbi Argonautic22.jpg")],
  // Herbarium sheet at 10175x7534 — above MAX_MASTER_DIM, so it exercises the ingest cap.
  ["herbarium-sheet.jpg", commons("Dracophyllum fiordense lectotype.jpg")],
];

/** Download whichever masters CACHE lacks. */
export async function ensureMasters() {
  fs.mkdirSync(CACHE, { recursive: true });
  for (const [name, url] of MASTERS) {
    const dest = path.join(CACHE, name);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 0) continue;
    process.stdout.write(`• downloading ${name}… `);
    const r = await fetch(url, { headers: { "User-Agent": "ArchieProbe/1.0 (digitization masters)" }, redirect: "follow" });
    if (!r.ok) throw new Error(`${name}: HTTP ${r.status} from ${url}`);
    fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
    console.log(`${(fs.statSync(dest).size / 1048576).toFixed(2)} MB`);
  }
}
