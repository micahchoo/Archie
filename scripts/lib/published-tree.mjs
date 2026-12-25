// Serve a published tree from disk and query the viewer it carries. Shared by the scripts that drive
// a baked tree in a real browser.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";

const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".json": "application/json",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".svg": "image/svg+xml", ".txt": "text/plain", ".xml": "application/xml", ".css": "text/css",
  ".dzi": "application/xml", ".tif": "image/tiff",
};
const mimeOf = (file) => MIME[path.extname(file)] ?? "application/octet-stream";

/** A BARE static server: path -> file, `/` -> index.html, 404 otherwise. No SPA rewrite, no history
 *  fallback, no directory listing — the floor a GitHub Pages / S3 host offers. If the tree needs
 *  more than this, it is not "any static host". Resolves to a stop function. */
export function serve(rootDir, port) {
  const server = createServer(async (req, res) => {
    let rel = decodeURIComponent((req.url ?? "/").split("?")[0]);
    if (rel.endsWith("/")) rel += "index.html";
    const file = path.join(rootDir, rel);
    if (!file.startsWith(rootDir)) { res.writeHead(403).end(); return; }
    try {
      // READ FIRST, then head. `res.writeHead(...).end(await readFile(f))` evaluates the head before
      // the read, so a missing file sends 200 and then throws ERR_HTTP_HEADERS_SENT from the catch.
      const buf = await readFile(file);
      res.writeHead(200, { "content-type": mimeOf(file) }).end(buf);
    } catch {
      res.writeHead(404, { "content-type": "text/plain" }).end("not found");
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject); // a taken port FAILS the run — never silently reuse someone else's
    server.listen(port, "127.0.0.1", () => resolve(() => new Promise((r) => server.close(() => r()))));
  });
}

/** Answer every request under `origin` (a tree's deploy base) from `dir`.
 *  `route.continue({url})` cannot cross protocols (https -> http), so the local bytes are FULFILLED
 *  directly. A path the tree lacks answers 404 here, exactly as the bare server does. */
export function rewriteOrigin(page, origin, dir) {
  return page.route(`${origin}**`, async (route) => {
    const rel = decodeURIComponent(route.request().url().slice(origin.length).split("?")[0]);
    const file = path.join(dir, rel.endsWith("/") || rel === "" ? `${rel}index.html` : rel);
    if (!file.startsWith(dir)) { await route.fulfill({ status: 403, body: "" }); return; }
    try {
      await route.fulfill({ status: 200, contentType: mimeOf(file), body: await readFile(file) });
    } catch {
      await route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
    }
  });
}

// NULL-SAFE on purpose: a `waitForFunction` predicate that THROWS is not retried, it rejects. During
// a navigation the old document is still current, where `<archie-viewer>` does not exist — optional
// chaining turns that throw into a `false` the poller waits through.
export const sr = "document.querySelector('archie-viewer')?.shadowRoot";
export const q = (sel) => `${sr}?.querySelectorAll(${JSON.stringify(sel)}).length ?? 0`;
