import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const DIST = fileURLToPath(new URL("../../packages/archie-viewer/dist/", import.meta.url));

/**
 * The reader, as the files that a published site gets. Studio serves them beside its own, unchanged: Publish copies
 * them and Preview runs them, so an author sees the same bytes that a visitor gets. Vite does not see them as code. It
 * would give them other names, and they load each other by name.
 *
 * The folder's name changes with what is in it. So a browser never mixes a kept file of one reader with files of another.
 */
export function readerFiles(): Plugin {
  const files = new Map(readdirSync(DIST).filter((name) => name.endsWith(".js")).sort().map((name) => [name, readFileSync(DIST + name)]));
  if (![...files.keys()].some((name) => name.startsWith("wavesurfer."))) throw new Error("the reader has no part with the name wavesurfer.*, and Studio's editor of recordings needs it (src/reader-files.ts)");
  const hash = createHash("sha256");
  for (const [name, bytes] of files) hash.update(name).update(bytes);
  const folder = `reader-${hash.digest("hex").slice(0, 8)}/`;
  const ID = "virtual:archie-reader";
  return {
    name: "archie:reader-files",
    resolveId: (id) => (id === ID ? `\0${ID}` : null),
    load: (id) => (id === `\0${ID}` ? `export const folder = ${JSON.stringify(folder)}; export const names = ${JSON.stringify([...files.keys()])};` : null),
    configureServer(server) {
      server.middlewares.use(server.config.base + folder, (req, res, next) => {
        const bytes = files.get((req.url ?? "").replace(/^\/|\?.*$/g, ""));
        if (!bytes) return next();
        res.setHeader("Content-Type", "text/javascript");
        res.end(bytes);
      });
    },
    generateBundle() {
      for (const [name, source] of files) this.emitFile({ type: "asset", fileName: folder + name, source });
    },
  };
}
