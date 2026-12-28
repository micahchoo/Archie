import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { readerFonts } from "@render/core";

const EMBED_DIST = fileURLToPath(new URL("../../packages/archie-viewer/dist", import.meta.url));
const FONTS = fileURLToPath(new URL("../../apps/studio/public/fonts", import.meta.url));

/** What Studio puts in `_viewer/`: the files of `packages/archie-viewer/dist`, and the fonts. */
export async function embedBundle(): Promise<Map<string, string | ArrayBuffer | Blob>> {
  const out = new Map<string, string | ArrayBuffer | Blob>();
  for (const name of await readdir(EMBED_DIST)) {
    if (!name.endsWith(".js")) continue;
    out.set(name, await readFile(path.join(EMBED_DIST, name), "utf8"));
  }
  if (!out.has("archie-viewer.js")) throw new Error(`${EMBED_DIST} has no archie-viewer.js — run the embed build first`);
  for (const [name, file] of await readerFonts(async (name) => new Uint8Array(await readFile(path.join(FONTS, name))).buffer)) out.set(name, file);
  return out;
}
