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
