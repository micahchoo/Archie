import { defineConfig } from "astro/config";
import svelte, { vitePreprocess } from "@astrojs/svelte";
import { shortClasses } from "../../scripts/lib/short-class.mjs";
import { UNUSED_BY_READER, smallerOpenSeadragon } from "./openseadragon-parts.mjs";

// Viewer = Astro + Svelte islands (ADR-0002 / Q-2). Static output -> GitHub Pages.
// SITE_BASE env var overrides base for deploy contexts (e.g. "/Archie/viewer/").
const base = process.env.SITE_BASE ?? "/";
const externalStyleComponents = new Set(["AppWindow.svelte", "ViewerShell.svelte", "Gallery.svelte", "GridToolbar.svelte", "EmptyHall.svelte", "Credit.svelte", "LinkedText.svelte", "StaticGallery.svelte", "Status.svelte"]);

/** The packages that DRAW notes. A visitor only reads, so none of their code may be in the build (ADR-0019): they
 *  are most of a megabyte, and PixiJS compiles code from text, which needs `unsafe-eval`. The embed has the same check
 *  (packages/archie-viewer/build.mjs). It asks the bundler which modules it used, so no name in a text can fool it. */
const DRAWING_PACKAGE = /node_modules\/(@annotorious|@pixi|pixi[^/]*)\//;
const noDrawingCode = {
  name: "archie:no-drawing-code",
  apply: "build",
  generateBundle(_, bundle) {
    const found = Object.values(bundle).flatMap((chunk) => Object.keys(chunk.modules ?? {})).filter((id) => DRAWING_PACKAGE.test(id));
    if (found.length) this.error(`the Viewer carries drawing code: ${found[0]} and ${found.length - 1} more. Show notes with @render/svelte/ReadCanvas.svelte and import from @render/mount/read.`);
  },
};

/** The files that the gallery and an exhibit come in, which are loaded apart: `cards` is what both need, and `ExhibitView`
 *  has all else that an exhibit starts with, and the little that an open item shares with its search,
 *  notes and Share. Left alone, Rolldown makes a small file of each piece that two parts share. Each is one more before the library's list, on a server that sends six files at a time (HTTP/1.1). */
let gallery, exhibit;
function fileOf(id, build) {
  const own = /packages\/(reader|render-svelte)\/src\//; // core is asked for through one list of all that it has
  const reach = (from, seen = new Set()) => {
    if (seen.has(from) || !own.test(from)) return seen;
    seen.add(from);
    for (const next of build.getModuleInfo(from)?.importedIds ?? []) reach(next, seen);
    return seen;
  };
  if (!own.test(id)) return null;
  const component = (name) => id.replace(/packages\/(reader|render-svelte)\/src\/.*/, `packages/reader/src/components/${name}.svelte`);
  gallery ??= reach(component("Gallery"));
  if (!exhibit) {
    const item = reach(component("Reader")), others = ["SearchOverlay", "NotesPage", "CitePanel"].map((name) => reach(component(name)));
    exhibit = reach(component("ExhibitView"));
    for (const module of item) if (others.some((other) => other.has(module))) exhibit.add(module);
  }
  return exhibit.has(id) ? (gallery.has(id) ? "cards" : "ExhibitView") : null;
}
const file = (name, priority) => ({ name: (id, build) => (fileOf(id, build) === name ? name : null), priority });

/** The style of a lazy component is text inside its script (`injected`, below), where no minifier takes the comments out. The embed
 *  minifies its styles for the same reason (`shadowCss` in packages/archie-viewer/build.mjs). */
const styleWithoutComments = {
  name: "archie:style-without-comments",
  style: ({ content }) => ({ code: content.replace(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\/\*[^]*?\*\//g, (_, text = "") => text) }),
};

export default defineConfig({
  output: "static",
  base,
  integrations: [svelte({
    compilerOptions: { cssHash: shortClasses() },
    preprocess: [vitePreprocess(), styleWithoutComments],
    // Astro follows dynamic imports while collecting page CSS, which otherwise makes the gallery
    // fetch every reader/exhibit stylesheet up front. Lazy components inject their scoped styles
    // when their JavaScript chunk mounts; what the page shows before that stays in external CSS.
    dynamicCompileOptions: ({ filename }) => {
      const component = filename.split(/[\\/]/).pop();
      if (component && !externalStyleComponents.has(component)) return { css: "injected" };
    },
  })],
  // SINGLE-ORIGIN DEV (Q-3): in dev this server sits BEHIND the front-door proxy
  // (scripts/dev-proxy.mjs on :5173) which routes /studio → Vite :5174 and everything else here.
  // Do NOT try to make this server front via vite.server.proxy: Astro routes HTML NAVIGATIONS
  // through its own router BEFORE vite's proxy middleware, so browser visits to a proxied path
  // 404 while curl appears to work. strictPort: a silent port bump would 502 the front door;
  // fail loudly instead.
  server: { port: 4321 },
  vite: {
    plugins: [noDrawingCode, smallerOpenSeadragon(UNUSED_BY_READER)],
    server: { strictPort: true },
    // For the dev server: the Svelte plugin leaves a package without Svelte code to Node, and Node cannot load the
    // TypeScript source of this one. The pages render the gallery on the server, so without this none of them opens.
    ssr: { noExternal: ["@render/core"] },
    build: {
      // Without this Astro minifies for the newest browsers only: `@media (max-height: 480px)` becomes
      // `(height <= 480px)`, which Safari before 16.4 drops, and vendor prefixes may go (Astro 7 upgrade guide, "vendor
      // prefixes in production CSS"). These are the first browsers with container queries, which the layout needs.
      cssTarget: ["chrome105", "edge105", "firefox110", "safari16", "ios16"],
    },
    environments: { client: { build: { rolldownOptions: { output: { codeSplitting: {
      // What every page loads at its start is one file. Without this Rolldown makes 15 small ones of it, and one of them
      // is found only after the others have arrived.
      groups: [{ name: "start", tags: ["$initial"], priority: 3 }, file("cards", 2), file("ExhibitView", 1)],
    } } } } } },
    // The Svelte islands import fflate (zip.ts) / isomorphic-dompurify + snarkdown
    // (sanitize.ts) by bare name through the linked @render/* workspace packages.
    // These are declared as direct viewer deps (so pnpm symlinks them into the app
    // root and Vite can resolve the bare specifiers) and pre-bundled here under their
    // bare names — so the optimized chunk is "fflate.js", matching the bare import.
    // openseadragon (reached only through the lazy ExhibitView import via @render/mount/read) must be
    // pre-bundled to avoid a mid-session re-optimization (which 504s already-open tabs), and for a worse reason: unlike plain Vite (studio), Astro has no
    // index.html crawl, so a dep absent from this list is optimized only on the FIRST exhibit visit of a
    // server run — and any sibling instance booting against the shared node_modules/.vite/deps then
    // rewrites the cache WITHOUT it, wedging the running server into serving transforms whose ?v= hash
    // it 504s (surfaces in Firefox as NS_ERROR_CORRUPTED_CONTENT on the dep URL, dead canvas).
    optimizeDeps: {
      include: [
        "fflate",
        "isomorphic-dompurify",
        "snarkdown",
        "openseadragon",
        // wavesurfer is reached only through MediaPlayer's LAZY import, which is exactly the case
        // viewer-optimizedeps-bare-includes.md says still needs an entry: Astro's dev server has no
        // index.html crawl, so anything absent from this list is discovered mid-session and bumps the
        // browserHash under open tabs (504 "Outdated Optimize Dep"). Bare name only, and it is also a
        // DIRECT dependency in package.json — pnpm doesn't hoist, so without that the include
        // silently fails to resolve and the optimizer skips it.
        "wavesurfer.js",
      ],
    },
  },
});
