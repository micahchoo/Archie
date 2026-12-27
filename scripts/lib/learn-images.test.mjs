// The tutorial's images must exist and stay small. A reader downloads every image on a slide page,
// and Studio ships docs/learn inside the app (apps/studio/scripts/sync-learn.mjs), so one
// full-size screenshot costs both. Plain node, no deps:
//   node --test scripts/lib/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const LEARN = new URL("../../docs/learn/", import.meta.url);
const MAX_BYTES = 500_000;

/** Every <img> in the tutorial pages that loads a file from this repo. Commented-out markup is not shown, so it is skipped. */
const images = readdirSync(LEARN)
  .filter((page) => page.endsWith(".html"))
  .flatMap((page) => {
    const html = readFileSync(new URL(page, LEARN), "utf8").replace(/<!--[\s\S]*?-->/g, "");
    return [...html.matchAll(/<img\b[^>]*>/gi)].map(([tag]) => {
      const src = /\ssrc\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
      assert.ok(src, `${page}: cannot read the src of ${tag}`);
      return { page, src };
    });
  })
  .filter(({ src }) => !/^([a-z][a-z\d+.-]*:|\/\/)/i.test(src))
  .map(({ page, src }) => ({ page, src, file: fileURLToPath(new URL(src, new URL(page, LEARN))) }));

test("the tutorial pages have local images to check", () => {
  assert.ok(images.length > 0, "found no local <img> in docs/learn/*.html, so this file checks nothing");
});

test("every tutorial image exists", () => {
  const missing = images.filter(({ file }) => !existsSync(file)).map(({ page, src }) => `${page}: ${src}`);
  assert.deepEqual(missing, []);
});

test(`every tutorial image is at most ${MAX_BYTES} bytes`, () => {
  const heavy = images
    .filter(({ file }) => existsSync(file) && statSync(file).size > MAX_BYTES)
    .map(({ page, src, file }) => `${page}: ${src} is ${statSync(file).size} bytes`);
  assert.deepEqual(heavy, []);
});
