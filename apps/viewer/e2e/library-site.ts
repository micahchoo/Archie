// A small library that a test makes for itself, in the place of the published one.
import { extname } from "node:path";
import type { Page } from "@playwright/test";
import { MemoryFilesystem, publishLibrary, tryResolveFile, type AnnotationLog, type Library } from "@render/core";

const TYPES: Record<string, string> = { ".json": "application/json", ".webm": "video/webm", ".svg": "image/svg+xml" };

/** Its own address, which the files that belong to an item keep. */
export const LIBRARY_AT = "https://library.test/";

/** `files`: the bytes of the items, by the name in their `/assets/` address. */
export async function serveLibrary(page: Page, library: Library, log: AnnotationLog, files: Record<string, Buffer> = {}): Promise<void> {
  const tree = new MemoryFilesystem();
  await publishLibrary(tree, library, () => log, { baseUrl: LIBRARY_AT, getAsset: async (_, name) => (files[name] ? new Uint8Array(files[name]).buffer : null) });
  await page.route((url) => url.href.startsWith(LIBRARY_AT) || url.pathname.includes("/published/"), async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname).replace(/^(.*\/published)?\//, "");
    const file = await tryResolveFile(tree, path.split("/"));
    if (!file) return route.fulfill({ status: 404 });
    const body = Buffer.from(await new Response(await file.readable()).arrayBuffer()), range = /bytes=(\d+)-(\d*)/.exec(route.request().headers()["range"] ?? "");
    const headers = { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "accept-ranges": "bytes" };
    if (!range) return route.fulfill({ body, headers });
    const from = Number(range[1]), to = range[2] ? Number(range[2]) : body.length - 1;
    return route.fulfill({ status: 206, body: body.subarray(from, to + 1), headers: { ...headers, "content-range": `bytes ${from}-${to}/${body.length}` } });
  });
}
