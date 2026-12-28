import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const EMBED_DIST = fileURLToPath(new URL("../../packages/archie-viewer/dist", import.meta.url));
const FONT = fileURLToPath(new URL("../../apps/studio/public/fonts/LARAZ-Regular.woff2", import.meta.url));

/** What Studio puts in `_viewer/`: the files of `packages/archie-viewer/dist`, and the font. */
export async function embedBundle(): Promise<Map<string, string | ArrayBuffer | Blob>> {
  const out = new Map<string, string | ArrayBuffer | Blob>();
  for (const name of await readdir(EMBED_DIST)) {
    if (!name.endsWith(".js")) continue;
    out.set(name, await readFile(path.join(EMBED_DIST, name), "utf8"));
  }
  if (!out.has("archie-viewer.js")) throw new Error(`${EMBED_DIST} has no archie-viewer.js — run the embed build first`);
  out.set("LARAZ-Regular.woff2", new Blob([await readFile(FONT)]));
  return out;
}
