// What the two builds of <archie-viewer> ask of esbuild's metafile.
import { basename } from "node:path";

// The packages that DRAW notes. The embed only reads, so none of their code may reach any output (ADR-0019:
// no PixiJS, no `unsafe-eval`). `@render/mount` exports both the drawing mount and the read-only one from
// one barrel, and only its `"sideEffects": false` lets the bundler drop the first. Without that flag the
// embed carried ~157KB gz of drawing code, in the lazy reader chunk, and no size number showed it as wrong.
//
// Read from the metafile, not from the bundle text: our own strings name Annotorious CSS classes (`a9s-`),
// so a text search finds matches in a correct bundle.
const DRAWING_PACKAGE = /node_modules\/(@annotorious|@pixi|pixi[^/]*)\//;
export function drawingInputs(metafile) {
  const found = new Set();
  for (const output of Object.values(metafile.outputs)) {
    for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) {
      const match = bytesInOutput > 0 && DRAWING_PACKAGE.exec(input);
      if (match) found.add(match[1]);
    }
  }
  return [...found].sort();
}

/** The outputs that a page downloads before anything opens: the entry and all that it imports statically. Only the
 *  metafile knows which imports are static, so no file size can show that a lazy part became eager. */
export function eagerOutputs(metafile, entryName) {
  const { outputs } = metafile;
  const reached = new Set();
  const walk = (path) => {
    if (!outputs[path] || reached.has(path)) return;
    reached.add(path);
    for (const { kind, path: next } of outputs[path].imports) if (kind === "import-statement") walk(next);
  };
  walk(Object.keys(outputs).find((path) => basename(path) === entryName));
  return [...reached];
}

/** The code for .archie.zip files that is in the first download, where it must not be: only a visitor who opens such a
 *  file needs it. */
export function zipInFirstLoad(metafile, entryName) {
  const inputs = eagerOutputs(metafile, entryName).flatMap((path) => Object.keys(metafile.outputs[path].inputs));
  return inputs.filter((input) => /\/fs\/(un)?zip\.ts$|node_modules\/fflate\//.test(input));
}

/** The parts that each kind of place needs beside the entry, for the page of a published site to ask for at once. Found by
 *  source file and not by output name, so a component that moved stops the build and does not only make the page slow. */
export function partsByPlace(metafile) {
  const { outputs } = metafile;
  const needs = (source) => {
    const found = Object.keys(outputs).find((path) => outputs[path].entryPoint === source);
    if (!found) throw new Error(`partsByPlace: no part of the reader begins at ${source}`);
    return eagerOutputs(metafile, basename(found)).map((path) => basename(path));
  };
  const [entry, ...start] = needs("packages/archie-viewer/src/index.ts");
  const beside = (component, there) => needs(`packages/reader/src/components/${component}.svelte`).filter((name) => name !== entry && !there.includes(name));
  const [gallery, exhibit] = ["Gallery", "ExhibitView"].map((component) => beside(component, start));
  const [item, story, notes] = ["Reader", "NarrativeReader", "NotesPage"].map((component) => beside(component, [...start, ...exhibit]));
  return { start, gallery, exhibit, item, story, notes };
}
