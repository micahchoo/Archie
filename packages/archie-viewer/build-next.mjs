// Builds the next <archie-viewer> (src/next.ts): the Svelte components of packages/reader as one custom element.
//   dist-next/         ES modules in chunks, for a site
//   dist-single-next/  one classic script, for an export that opens from file://
// Neither is committed, and nothing ships them yet. `--check` builds into a temporary folder and holds the sizes
// against bundle-size-next.json; `--update` moves that file. See build.mjs for the present element.
import { gzipSync } from "node:zlib";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { drawingInputs, eagerOutputs } from "./bundle-facts.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const READER = join(HERE, "../reader");
const LIMITS = join(HERE, "bundle-size-next.json");
const CHECK = process.argv.includes("--check");
const esbuild = createRequire(import.meta.url)("esbuild");
const { compile, compileModule } = createRequire(join(READER, "package.json"))("svelte/compiler");
const archie = JSON.parse(readFileSync(join(HERE, "../../archie.config.json"), "utf8"));

/** A page can give its `html` any text size, so `rem` is not the reader's own. frame.css explains `--rem`. A
 *  container query cannot read a property; there a rem is the browser's usual 16 px. */
function ownRem(css) {
  return css
    .replace(/@(?:container|media)[^{]*/g, (query) => query.replace(/([\d.]+)rem\b/g, (_, n) => `${n * 16}px`))
    .replace(/(-?(?:\d+\.?\d*|\.\d+))rem\b/g, "calc($1*var(--rem))");
}
const shadowCss = async (css) => {
  const { code } = await esbuild.transform(ownRem(css.replace(/:root\b/g, ":host")), { loader: "css", minify: true });
  return code.trim();
};

const svelte = {
  name: "archie-reader",
  setup(build) {
    // One Svelte in the bundle, wherever a component stands.
    build.onResolve({ filter: /^svelte(\/|$)/ }, (a) => a.pluginData === "reader" ? undefined
      : build.resolve(a.path, { resolveDir: READER, kind: a.kind, pluginData: "reader" }));
    build.onResolve({ filter: /\.css\?text$/ }, async (a) => {
      const found = await build.resolve(a.path.slice(0, -"?text".length), { resolveDir: a.resolveDir, kind: "import-rule" });
      return { path: found.path, namespace: "css-text", errors: found.errors };
    });
    build.onLoad({ filter: /.*/, namespace: "css-text" }, async (a) => ({ contents: await shadowCss(readFileSync(a.path, "utf8")), loader: "text" }));
    build.onLoad({ filter: /\.svelte$/ }, async (a) => {
      const { js, css } = compile(readFileSync(a.path, "utf8"), { filename: a.path, generate: "client", css: "external", dev: false });
      const styles = css && `\nimport { addStyles as __addStyles } from ${JSON.stringify(join(READER, "src/element/styles.ts"))};\n__addStyles(${JSON.stringify(await shadowCss(css.code))});`;
      return { contents: js.code + (styles || ""), loader: "ts", resolveDir: dirname(a.path) };
    });
    build.onLoad({ filter: /\.svelte\.ts$/ }, async (a) => {
      const { code } = await esbuild.transform(readFileSync(a.path, "utf8"), {
        loader: "ts", target: "esnext", tsconfigRaw: { compilerOptions: { useDefineForClassFields: true, verbatimModuleSyntax: true } },
      });
      return { contents: compileModule(code, { filename: a.path, generate: "client", dev: false }).js.code, loader: "js", resolveDir: dirname(a.path) };
    });
  },
};

async function bundle(entry, options) {
  return esbuild.build({
    entryPoints: [join(HERE, "src", entry)],
    entryNames: "archie-viewer",
    bundle: true, minify: true, metafile: true, platform: "browser", logLevel: "warning",
    conditions: ["svelte", "browser", "production"],
    plugins: [svelte],
    define: {
      "import.meta.env": "{}", "import.meta.env.BASE_URL": '"/"', "import.meta.env.DEV": "false", "import.meta.env.PROD": "true", "import.meta.env.SSR": "false",
      "process.env.NODE_ENV": '"production"',
      ARCHIE_VIEWER_URL: JSON.stringify(archie.canonicalOrigin + archie.viewerPath),
    },
    ...options,
  });
}

const out = CHECK ? mkdtempSync(join(tmpdir(), "archie-viewer-next-")) : HERE;
const [chunks, single] = [join(out, "dist-next"), join(out, "dist-single-next")];
for (const dir of [chunks, single]) rmSync(dir, { recursive: true, force: true });
const site = await bundle("next.ts", { format: "esm", splitting: true, outdir: chunks });
const file = await bundle("next-single.ts", { format: "iife", outdir: single });

const gz = (paths) => +(paths.reduce((sum, path) => sum + gzipSync(readFileSync(path)).length, 0) / 1024).toFixed(1);
const at = (path) => join(chunks, basename(path));
const sizes = {
  eagerGzKB: gz(eagerOutputs(site.metafile, "archie-viewer.js").map(at)),
  totalGzKB: gz(Object.keys(site.metafile.outputs).map(at)),
  singleFileGzKB: gz([join(single, "archie-viewer.js")]),
};
const drawing = [...new Set([...drawingInputs(site.metafile), ...drawingInputs(file.metafile)])];
if (process.env.METAFILE) writeFileSync(process.env.METAFILE, JSON.stringify(site.metafile));
if (CHECK) rmSync(out, { recursive: true, force: true });

console.log("<archie-viewer>, next:", sizes);
if (process.argv.includes("--update")) writeFileSync(LIMITS, JSON.stringify(sizes, null, 2) + "\n");
if (CHECK) {
  const limits = JSON.parse(readFileSync(LIMITS, "utf8"));
  const over = Object.keys(limits).filter((name) => sizes[name] > limits[name] + Math.max(limits[name] * 0.1, 10));
  for (const name of over) console.log(`FAIL ${name}: ${limits[name]} → ${sizes[name]} KB gzip`);
  if (drawing.length) console.log(`FAIL it carries drawing code: ${drawing.join(", ")}`);
  if (over.length || drawing.length) process.exit(1);
  console.log("ok   sizes within bundle-size-next.json, and no drawing code");
}
