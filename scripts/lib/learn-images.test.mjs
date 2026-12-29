// The pictures of the tutorial and the guide must exist, say in words what they show, and stay small: Studio ships
// docs/learn inside the app (apps/studio/scripts/sync-learn.mjs), and a reader of the guide loads each picture of a page.
// scripts/guide-pictures.mjs takes them. Plain node, no deps:
//   node --test scripts/lib/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const MAX_BYTES = 150_000, MAX_ALL = 904_000;
const LEARN = new URL("../../docs/learn/", import.meta.url), GUIDE = new URL("../../docs/guide/", import.meta.url);

const pagesIn = (dir, end) => readdirSync(dir).filter((page) => page.endsWith(end))
  .map((page) => ({ page, at: new URL(page, dir), text: readFileSync(new URL(page, dir), "utf8").replace(/<!--[\s\S]*?-->/g, "") }));
const images = [
  ...pagesIn(LEARN, ".html").flatMap(({ page, at, text }) => [...text.matchAll(/<img\b[^>]*>/g)]
    .map(([tag]) => ({ page, at, src: /\ssrc="([^"]+)"/.exec(tag)?.[1] ?? "", alt: /\salt="([^"]*)"/.exec(tag)?.[1] ?? "" }))),
  ...pagesIn(GUIDE, ".md").flatMap(({ page, at, text }) => [...text.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)]
    .map(([, alt, src]) => ({ page, at, src, alt }))),
].map((image) => ({ ...image, file: fileURLToPath(new URL(image.src, image.at)) }));
const size = ({ file }) => (existsSync(file) ? statSync(file).size : 0);
const named = ({ page, src }) => `${page}: ${src}`;

test("there are pictures to check, in the tutorial and in the guide", () => {
  assert.ok(images.some((i) => i.page.endsWith(".html")) && images.some((i) => i.page.endsWith(".md")));
});
test("every picture exists", () => {
  assert.deepEqual(images.filter(({ file }) => !existsSync(file)).map(named), []);
});
test("every picture says in words what it shows", () => {
  assert.deepEqual(images.filter(({ alt }) => alt.length < 20).map(named), []);
});
test(`no picture is over ${MAX_BYTES} bytes, and all together are not over ${MAX_ALL}`, () => {
  assert.deepEqual(images.filter((i) => size(i) > MAX_BYTES).map(named), []);
  const all = [...new Map(images.map((i) => [i.file, size(i)])).values()].reduce((n, one) => n + one, 0);
  assert.ok(all <= MAX_ALL, `${all} bytes together`);
});
