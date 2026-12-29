// The guide, the tutorial and the tour in the sample library show in bold the words that stand on a control or a heading of Archie. This fails when Archie does
// not have such words any more, so that nobody looks for a button that is gone. Plain node, no deps:
//   node --test scripts/lib/*.test.mjs
// It reads the source and not the screen: it finds words that are nowhere, not a button that is at another place.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const at = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const filesIn = (dir, wanted) => readdirSync(at(dir), { recursive: true }).filter((f) => wanted.test(f)).map((f) => join(at(dir), f));

/** As a person reads it: one space, plain quotation marks, no markup and no dots at the end of a label. */
const plain = (text) => text
  .replace(/<Icon[^>]*\/>|<\/?[a-z][^>]*>/g, " ").replace(/\{" "\}/g, " ")
  .replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/&#39;|[’']/g, "'")
  .replace(/\s+/g, " ").trim();

const files = ["apps/studio/src", "packages/reader/src", "packages/render-svelte/src", "apps/viewer/fixtures"] // the last has the examples
  .flatMap((dir) => filesIn(dir, /^(?!.*\.test\.).*\.(svelte|ts)$/))
  .map((file) => readFileSync(file, "utf8").replace(/^\s*(\/\/|\*|\/\*).*$/gm, "")) // a comment is not on the screen
  .join("\n");
const source = plain(files) + files.replace(/\s+/g, " "); // the second also has what stands in an attribute: a placeholder, a name

const pages = [
  ...filesIn("docs/guide", /\.md$/).map((file) => ({ file, bold: /\*\*([^*]+)\*\*/g })),
  { file: at("scripts/lib/tour.mjs"), bold: /\*\*([^*\n]+)\*\*/g }, // "Archie, Annotated"
  ...filesIn("docs/learn", /\.html$/).map((file) => ({ file, bold: /<b>([\s\S]+?)<\/b>/g })),
];

test("each word in bold is in Archie", () => {
  let words = 0;
  const gone = pages.flatMap(({ file, bold }) => [...readFileSync(file, "utf8").matchAll(bold)].flatMap(([, text]) => {
    words++;
    const wanted = plain(text).replace(/…$/, "");
    return source.includes(wanted) ? [] : [`${file.slice(at("").length)}: ${text}`];
  }));
  assert.ok(words > 50, `only ${words} words in bold, so this checks nothing`);
  assert.deepEqual(gone, []);
});
