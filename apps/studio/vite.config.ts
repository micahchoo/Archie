import { fileURLToPath } from "node:url";
import { defineConfig, type PluginOption } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { smallerOpenSeadragon } from "../viewer/openseadragon-parts.mjs";
import { shortClasses } from "../../scripts/lib/short-class.mjs";
import { readerFiles } from "./reader-files.js";

// Studio = Svelte SPA (ADR-0002 / Q-2). Single-page; publish step emits the static Viewer.
//
// SINGLE-ORIGIN DEV (Q-3 archie-persistence): dev mirrors the GH-Pages path layout — /studio/ and
// /viewer/ on ONE origin — so the Viewer's live source reads the Studio's OPFS working store in dev
// exactly as it does deployed. The front door is the STANDALONE proxy (scripts/dev-proxy.mjs on
// :5173) routing /studio → here (:5174); plain Vite namespaces ALL its dev URLs under `base`, so
// the prefix captures everything. Neither dev server can front the other (see dev-proxy.mjs).
// The prod build is untouched (build-gh-pages.sh passes --base on the CLI, which overrides this).

/** Send a bare-root visit (direct :5174 hit) to the app. */
const rootRedirect: PluginOption = {
  name: "archie:root-redirect",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.url === "/" || req.url === "/index.html") {
        res.statusCode = 302;
        res.setHeader("Location", "/studio/");
        res.end();
        return;
      }
      next();
    });
  },
};

export default defineConfig({
  base: "/studio/",
  plugins: [readerFiles(), svelte({ compilerOptions: { cssHash: shortClasses() } }), rootRedirect, smallerOpenSeadragon()],
  resolve: { alias: { pako: fileURLToPath(new URL("src/tiff-inflate.ts", import.meta.url)) } }, // that file says why
  build: {
    // Not served, and not read by the app: the manifest exists so `scripts/bundle-size.mjs` can walk
    // the entry's STATIC closure (`imports`, never `dynamicImports`) and ratchet page-load weight
    // apart from total dist weight. Same distinction packages/archie-viewer/build.mjs draws off
    // esbuild's metafile (`kind === "import-statement"`); Vite spells it as two sibling arrays.
    // Dropping this degrades the ratchet to totals-only, which is blind in BOTH directions — see
    // .claude/rules/archie-viewer-eager-closure.md for the measured case.
    manifest: true,
    // The syntax of tsconfig.base.json as it is. Vite would rewrite it for browsers of 2020 (Safari 14, Chrome 87), which
    // cannot show Studio anyway: its layout needs `:has()` and container queries. That cost 14 KB. The styles keep Vite's
    // own list, because there it adds the older spelling of a rule, and takes nothing away.
    target: "es2022",
    cssTarget: ["es2020", "edge88", "firefox78", "chrome87", "safari14"],
    // Each late part that shares code with another splits that code off, down to files of 200 bytes, which compress badly and
    // are a request each. Rollup joins those under 3 KB to a file that is loaded with them: 9 KB less in all, and 2 KB more
    // at the start.
    rollupOptions: { output: { experimentalMinChunkSize: 3000 } },
  },
  server: {
    // strictPort: the single-origin contract is LOAD-BEARING (shared OPFS). A silent port bump
    // would 502 the front door's /studio proxy. Fail loudly; kill the stale server and rerun `pnpm dev`.
    port: 5174,
    strictPort: true,
  },
});
