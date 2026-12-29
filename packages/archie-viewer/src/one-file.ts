// The one-file reader is made at the export. OpenSeadragon and WaveSurfer are a third of it, and Studio has them already:
// they are parts of the reader for a site (dist/). So dist-single/ comes without them, with their names at its start, and
// this puts the two together. build.mjs does the same to measure the whole, and stops when a part has another form.
//
// Only a part that never gives one of its exports another value can be put in like this, and that a library is.

/** In front of dist-single/archie-viewer.single.js: the parts that it needs, each after those that it needs itself. */
const NEEDS = /^(\/\*!.*?\*\/\n)\/\*needs (\[.*?\])\*\/\n/;
const IMPORTS = /^import\{([^{}]*)\}from"\.\/([\w.-]+)";/;
const EXPORTS = /export\{([^{}]*)\};\s*((?:\/\*[\s\S]*?\*\/\s*)*)$/;

/** `a as b,c` as the names on both sides of a binding: [["a","b"],["c","c"]]. */
const names = (list: string): [string, string][] => list.split(",").map((one) => {
  const [from, to = from] = one.split(" as ");
  return [from!, to!];
});

/** A module as the function that gives its exports. */
function asFunction(name: string, code: string): string {
  let rest = code.replace(/^\/\*![^\n]*\n/, ""), start = "";
  for (let found = IMPORTS.exec(rest); found; found = IMPORTS.exec(rest)) {
    start += `const{${names(found[1]!).map(([from, to]) => `${JSON.stringify(from)}:${to}`)}}=archieParts[${JSON.stringify(found[2])}]();`;
    rest = rest.slice(found[0].length);
  }
  const end = EXPORTS.exec(rest);
  if (!end) throw new Error(`the reader's part ${name} does not end with its exports`);
  // The words after it are the licences.
  return `${JSON.stringify(name)}(){"use strict";${start}${rest.slice(0, end.index)}return{${names(end[1]!).map(([from, to]) => `${JSON.stringify(to)}:${from}`)}}\n${end[2]}}`;
}

/** The whole one-file reader. `bundle` is dist-single/archie-viewer.single.js, and `read` gives a file of dist/. */
export async function oneFile(bundle: string, read: (name: string) => Promise<string>): Promise<string> {
  const head = NEEDS.exec(bundle);
  if (!head) return bundle; // it has all
  const parts = await Promise.all((JSON.parse(head[2]!) as string[]).map(async (name) => asFunction(name, await read(name))));
  // Each runs when it is asked for, and once.
  return `${head[1]}(()=>{const archieParts={${parts.join(",")}};for(const name in archieParts){const run=archieParts[name];let made;archieParts[name]=()=>made??=run()}
${bundle.slice(head[0].length)}})();`;
}
