// Test-only reads over the Filesystem seam. A path is "/"-joined and tree-relative, or its segments.
// A missing file or directory REJECTS; `tryResolveFile` maps absence to null, which would let a test
// that forgot to write a file fail far from the cause.

import type { Filesystem } from "./seam.js";

export async function readBytes(fs: Filesystem, path: string | readonly string[]): Promise<Uint8Array> {
  const parts = typeof path === "string" ? path.split("/") : path;
  let dir = await fs.root();
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectory(p);
  return new Uint8Array(await (await dir.getFile(parts[parts.length - 1]!)).readable());
}

export async function readText(fs: Filesystem, path: string | readonly string[]): Promise<string> {
  return new TextDecoder().decode(await readBytes(fs, path));
}

export async function readJson(fs: Filesystem, path: string | readonly string[]) {
  return JSON.parse(await readText(fs, path));
}
