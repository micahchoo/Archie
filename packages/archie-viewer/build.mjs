// Builds <archie-viewer>: the Svelte components of packages/reader as one custom element.
//   dist/         ES modules in parts, for a site and for jsDelivr. scripts/sync-dist.mjs copies it to the root.
//   dist-single/  one classic script, for an export that opens from file://, where a browser loads no module. The
//                 libraries that dist/ has too are not in it: src/one-file.ts puts them in at the export.
// Both are committed: Studio puts these bytes into every site and every export that it makes, and no release stands
// between a merge and that. So `--check` fails when they are not what this source builds. It writes nothing, and holds
// the sizes against bundle-size.json. Only `--update` moves that file, never a plain build:
// .claude/rules/archie-viewer-eager-closure.md says why.
import { gzipSync } from "node:zlib";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { oneFile } from "./src/one-file.ts";
import { shortClasses } from "../../scripts/lib/short-class.mjs";
import { UNUSED_BY_READER, withoutUnusedParts } from "../../apps/viewer/openseadragon-parts.mjs";
import { drawingInputs, eagerOutputs, partsByPlace, zipInFirstLoad } from "./bundle-facts.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const READER = join(HERE, "../reader");
const REPO = join(HERE, "../..");
const LIMITS = join(HERE, "bundle-size.json");
const CHECK = process.argv.includes("--check");
const esbuild = createRequire(import.meta.url)("esbuild");
const { compile, compileModule } = createRequire(join(READER, "package.json"))("svelte/compiler");
const archie = JSON.parse(readFileSync(join(REPO, "archie.config.json"), "utf8"));

/** The first line of every file: TREE_VIEWER_MARK of packages/render-core/src/publish/static-pages.ts. */
const MARK = "/*! Archie reader */";

/** A page can give its `html` any text size, so `rem` is not the reader's own. frame.css explains `--rem`. A
 *  container query cannot read a property; there a rem is the browser's usual 16 px. */
function ownRem(css) {
  return css
    .replace(/@(?:container|media)[^{]*/g, (query) => query.replace(/([\d.]+)rem\b/g, (_, n) => `${n * 16}px`))
    .replace(/(-?(?:\d+\.?\d*|\.\d+))rem\b/g, "calc($1*var(--rem))");
}
/** `--rem` is on the box inside the host. A size token on the host would have no value, so those go to the box too. */
const sizesOnBox = (css) => css.replace(/:root\s*\{([^}]*)\}/g, (rule, body) => {
  const sizes = body.match(/--[\w-]+:\s*[\d.]+rem;/g);
  return sizes ? `${rule}\n.wrap { ${sizes.join(" ")} }` : rule;
});
const shadowCss = async (css) => {
  const { code } = await esbuild.transform(ownRem(sizesOnBox(css).replace(/:root\b/g, ":host")), { loader: "css", minify: true });
  return code.trim();
};

const shortClass = shortClasses();
const svelte = {
  name: "archie-reader",
  setup(build) {
    // One Svelte in the bundle, wherever a component stands.
    build.onResolve({ filter: /^svelte(\/|$)/ }, (a) => a.pluginData === "reader" ? undefined
      : build.resolve(a.path, { resolveDir: READER, kind: a.kind, pluginData: "reader" }));
    // Svelte's own way to make a custom element is a class that is made when the file loads, so esbuild keeps it. <archie-viewer>
    // is one of its own (archie-viewer.svelte.ts), and no component asks for Svelte's.
    build.onLoad({ filter: /[\\/]svelte[\\/]src[\\/]internal[\\/]client[\\/]dom[\\/]elements[\\/]custom-element\.js$/ }, () => ({ contents: "export function create_custom_element() { throw new Error('not in this build'); }", loader: "js" }));
    // Svelte's texts for developers stand behind `if (DEV)`. esbuild takes such code out for a name of `define`, and not
    // for one that is imported (from the package `esm-env`), so every visitor got the texts.
    build.onLoad({ filter: /[\\/]svelte[\\/]src[\\/].*\.js$/ }, (a) => ({
      contents: readFileSync(a.path, "utf8").replace(/^import \{[\w, ]+\} from 'esm-env';$/m, ""), loader: "js",
    }));
    build.onResolve({ filter: /\.css\?text$/ }, async (a) => {
      const found = await build.resolve(a.path.slice(0, -"?text".length), { resolveDir: a.resolveDir, kind: "import-rule" });
      return { path: relative(REPO, found.path), namespace: "css-text", errors: found.errors };
    });
    build.onLoad({ filter: /.*/, namespace: "css-text" }, async (a) => ({ contents: await shadowCss(readFileSync(join(REPO, a.path), "utf8")), loader: "text" }));
    build.onLoad({ filter: /\.svelte$/ }, async (a) => {
      // Svelte names the classes after the path from `rootDir`, so the bytes are the same in every checkout.
      const { js, css } = compile(readFileSync(a.path, "utf8"), { filename: a.path, rootDir: REPO, generate: "client", css: "external", dev: false, cssHash: shortClass });
      const styles = css && `\nimport { addStyles as __addStyles } from ${JSON.stringify(join(READER, "src/element/styles.ts"))};\n__addStyles(${JSON.stringify(await shadowCss(css.code))});`;
      return { contents: js.code + (styles || ""), loader: "ts", resolveDir: dirname(a.path) };
    });
    build.onLoad({ filter: /\.svelte\.ts$/ }, async (a) => {
      const { code } = await esbuild.transform(readFileSync(a.path, "utf8"), {
        loader: "ts", target: "esnext", tsconfigRaw: { compilerOptions: { useDefineForClassFields: true, verbatimModuleSyntax: true } },
      });
      return { contents: compileModule(code, { filename: a.path, rootDir: REPO, generate: "client", dev: false }).js.code, loader: "js", resolveDir: dirname(a.path) };
    });
  },
};

const smallerOpenSeadragon = {
  name: "archie-smaller-openseadragon",
  setup(build) {
    build.onLoad({ filter: /[\\/]openseadragon[\\/]build[\\/]openseadragon[\\/]openseadragon\.js$/ }, (a) => ({ contents: withoutUnusedParts(readFileSync(a.path, "utf8"), UNUSED_BY_READER), loader: "js" }));
  },
};

/** The code that packs and unpacks .archie.zip files is for a visitor who opens one, and publish/open.ts loads it then.
 *  esbuild puts a file that the barrel of core exports in the first download all the same, used or not, so the barrel
 *  that the reader gets does not have it. Studio's build is Rollup, which has no such need. */
const ZIP = 'export * from "./fs/zip.js";';
const withoutZip = {
  name: "archie-without-zip",
  setup(build) {
    build.onLoad({ filter: /render-core[\\/]src[\\/]index\.ts$/ }, (a) => {
      const barrel = readFileSync(a.path, "utf8");
      if (!barrel.includes(ZIP)) throw new Error(`the barrel of core has no line ${ZIP}`);
      return { contents: barrel.replace(ZIP, ""), loader: "ts" };
    });
  },
};

async function bundle(entry, { plugins = [], ...options }) {
  const { metafile, outputFiles } = await esbuild.build({
    entryPoints: [join(HERE, "src", entry)],
    absWorkingDir: REPO, bundle: true, minify: true, metafile: true, write: false, platform: "browser", logLevel: "warning",
    banner: { js: MARK },
    conditions: ["svelte", "browser", "production"],
    plugins: [...plugins, svelte, withoutZip, smallerOpenSeadragon],
    define: {
      "import.meta.env": "{}", "import.meta.env.BASE_URL": '"/"', "import.meta.env.DEV": "false", "import.meta.env.PROD": "true", "import.meta.env.SSR": "false",
      "process.env.NODE_ENV": '"production"', BROWSER: "true", DEV: "false",
      ARCHIE_VIEWER_URL: JSON.stringify(archie.canonicalOrigin + archie.viewerPath),
    },
    ...options,
  });
  return { metafile, files: new Map(outputFiles.map(({ path, contents }) => [basename(path), Buffer.from(contents)])) };
}

/** The libraries that the one-file reader shares with the site's. */
const SHARED = ["openseadragon", "wavesurfer.js"];
// A part begins where something is asked for alone. WaveSurfer is; OpenSeadragon gets an entry of its own for that.
const site = await bundle("index.ts", {
  format: "esm", splitting: true, outdir: join(HERE, "dist"), entryNames: "[name]",
  entryPoints: { "archie-viewer": join(HERE, "src/index.ts"), openseadragon: createRequire(join(REPO, "packages/render-mount/package.json")).resolve("openseadragon") },
});
site.files.delete("openseadragon.js"); // that entry; the part it made has another name, and nothing asks for the entry
delete site.metafile.outputs[Object.keys(site.metafile.outputs).find((path) => basename(path) === "openseadragon.js")];

const text = (name) => site.files.get(name).toString("utf8");
/** The part of dist/ that holds a library, and how to get the library from what the part exports. */
function sharedPart(library) {
  const [path, { entryPoint, exports }] = Object.entries(site.metafile.outputs).find(([, { inputs }]) => Object.keys(inputs).some((input) => input.includes(`/node_modules/${library}/`)));
  const own = Object.keys(site.metafile.outputs[path].inputs).filter((input) => !input.includes(`/node_modules/${library}/`) && !input.startsWith("<define"));
  if (own.length > 0 || exports.length !== 1) throw new Error(`the part with ${library} has something else too: ${own.join(", ") || exports.join(", ")}`);
  const part = `archieParts[${JSON.stringify(basename(path))}]()`;
  // WaveSurfer is a module, with an entry of its own because it is asked for alone. A package in CommonJS is one function there.
  if (entryPoint) {
    if (exports[0] !== "default") throw new Error(`the part with ${library} exports ${exports[0]}, and not a default`);
    return { name: basename(path), code: `export default ${part}.default;` };
  }
  return { name: basename(path), code: `module.exports = ${part}[${JSON.stringify(exports[0])}]();` };
}
const shared = Object.fromEntries(SHARED.map((library) => [library, sharedPart(library)]));
const fromSite = {
  name: "archie-shared-parts",
  setup(build) {
    build.onResolve({ filter: new RegExp(`^(${SHARED.join("|")})$`) }, ({ path }) => ({ path, namespace: "shared" }));
    build.onLoad({ filter: /.*/, namespace: "shared" }, ({ path }) => ({ contents: shared[path].code, loader: "js" }));
  },
};
const one = await bundle("single.ts", { format: "iife", outfile: join(HERE, "dist-single/archie-viewer.single.js"), plugins: [fromSite] });
const needs = [...new Set(Object.values(shared).flatMap(({ name }) => [...eagerOutputs(site.metafile, name).map((path) => basename(path)).reverse()]))];
{
  const [[file, bytes]] = one.files;
  one.files.set(file, Buffer.from(`${MARK}\n/*needs ${JSON.stringify(needs)}*/\n${bytes.toString("utf8").slice(MARK.length).trimStart()}`));
}

// The list goes into the entry itself, on the line after the mark, where `readerParts` of static-pages.ts reads it. So it
// always travels with the reader that it describes, and nothing that copies the reader has one more file to know about.
const entry = site.files.get("archie-viewer.js").toString("utf8");
if (!entry.startsWith(`${MARK}\n`)) throw new Error("the entry does not begin with the mark");
site.files.set("archie-viewer.js", Buffer.from(`${MARK}\n/*parts ${JSON.stringify(partsByPlace(site.metafile))}*/${entry.slice(MARK.length)}`));

const gz = (files) => +(files.reduce((sum, bytes) => sum + gzipSync(bytes).length, 0) / 1024).toFixed(1);
const sizes = {
  eagerGzKB: gz(eagerOutputs(site.metafile, "archie-viewer.js").map((path) => site.files.get(basename(path)))),
  totalGzKB: gz([...site.files.values()]),
  singleFileGzKB: gz([Buffer.from(await oneFile([...one.files.values()][0].toString("utf8"), async (name) => text(name)))]),
};
const drawing = [...new Set([...drawingInputs(site.metafile), ...drawingInputs(one.metafile)])];
const forDevelopers = [...site.files, ...one.files].filter(([, bytes]) => bytes.includes("Svelte error")).map(([file]) => basename(file));
const early = zipInFirstLoad(site.metafile, "archie-viewer.js");
if (process.env.METAFILE) writeFileSync(process.env.METAFILE, JSON.stringify(site.metafile));

const stale = [];
for (const [name, { files }] of [["dist", site], ["dist-single", one]]) {
  const dir = join(HERE, name);
  if (CHECK) {
    const there = readdirSync(dir);
    if (there.length !== files.size || !there.every((file) => files.get(file)?.equals(readFileSync(join(dir, file))))) stale.push(name);
  } else {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir);
    for (const [file, bytes] of files) writeFileSync(join(dir, file), bytes);
  }
}

console.log("<archie-viewer>:", sizes);
if (process.argv.includes("--update")) writeFileSync(LIMITS, JSON.stringify(sizes, null, 2) + "\n");
if (CHECK) {
  const limits = JSON.parse(readFileSync(LIMITS, "utf8"));
  const over = Object.keys(limits).filter((name) => sizes[name] > limits[name] + Math.max(limits[name] * 0.1, 10));
  for (const name of over) console.log(`FAIL ${name}: ${limits[name]} → ${sizes[name]} KB gzip`);
  if (drawing.length) console.log(`FAIL it carries drawing code: ${drawing.join(", ")} — is "sideEffects": false still in packages/render-mount/package.json?`);
  if (early.length) console.log(`FAIL the first download carries what only a library file needs: ${early.join(", ")} — see withoutZip in build.mjs`);
  if (forDevelopers.length) console.log(`FAIL it carries Svelte's texts for developers: ${forDevelopers.join(", ")} — does Svelte still import DEV from esm-env as build.mjs expects?`);
  for (const dir of stale) console.log(`FAIL ${dir}/ is not what this source builds — run \`pnpm --filter @render/archie-viewer build && pnpm sync-dist\`, and commit dist/, packages/archie-viewer/dist/ and packages/archie-viewer/dist-single/`);
  if (over.length || drawing.length || early.length || forDevelopers.length || stale.length) process.exit(1);
  console.log("ok   sizes within bundle-size.json, no drawing code, no texts for developers, and the committed files are what this source builds");
}
