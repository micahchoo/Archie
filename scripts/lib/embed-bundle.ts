import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const EMBED_DIST = fileURLToPath(new URL("../../packages/archie-viewer/dist", import.meta.url));

/** The embed bundle, exactly as `packages/archie-viewer/dist` holds it — flat, entry + chunks. */
export async function embedBundle(): Promise<Map<string, string | ArrayBuffer | Blob>> {
  const out = new Map<string, string | ArrayBuffer | Blob>();
  for (const name of await readdir(EMBED_DIST)) {
    if (!name.endsWith(".js")) continue;
    out.set(name, await readFile(path.join(EMBED_DIST, name), "utf8"));
  }
  if (!out.has("archie-viewer.js")) throw new Error(`${EMBED_DIST} has no archie-viewer.js — run the embed build first`);
  return out;
}
