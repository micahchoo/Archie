import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The front page fetches the first files of Studio by the names in Studio's own page. A build that no longer finds
// them must stop: the front page works without them, so nobody would see that they are gone.

const BUILD = fileURLToPath(new URL("../front-page/build.mjs", import.meta.url));
const MAIN = '<script type="module" crossorigin src="/Archie/studio/assets/index-abc.js"></script>';
const STYLE = '<link rel="stylesheet" crossorigin href="/Archie/studio/assets/index-abc.css">';
const FILES = ["studio/boot-error.js", "studio/assets/index-abc.js", "studio/assets/index-abc.css", "viewer/index.html", "viewer/voynich-reading/index.html", "viewer/favicon.svg", "viewer/fonts/fonts.css"];

/** Runs the build on a small site whose Studio page has `head`, or on one without that page. */
function build(head, files = FILES) {
  const site = mkdtempSync(join(tmpdir(), "front-page-"));
  try {
    const put = (file, text) => { mkdirSync(dirname(join(site, file)), { recursive: true }); writeFileSync(join(site, file), text); };
    for (const file of files) put(file, "");
    if (head !== null) put("studio/index.html", `<html><head><!-- ${MAIN} -->\n<link rel="icon" href="/Archie/studio/favicon.svg">\n${head}</head></html>`);
    const { status, stderr } = spawnSync(process.execPath, [BUILD, site, "/Archie/"], { encoding: "utf8" });
    return { status, stderr, page: status === 0 ? readFileSync(join(site, "index.html"), "utf8") : "" };
  } finally {
    rmSync(site, { recursive: true, force: true });
  }
}

test("the front page has Studio's page, scripts and styles, and nothing else of it", () => {
  const { status, stderr, page } = build(`<script src="/Archie/studio/boot-error.js"></script>${MAIN}${STYLE}`);
  assert.equal(status, 0, stderr);
  assert.deepEqual([...page.matchAll(/"(\/Archie\/studio\/[^"]*)"/g)].map((m) => m[1]).sort(), [
    "/Archie/studio/", "/Archie/studio/assets/index-abc.css", "/Archie/studio/assets/index-abc.js", "/Archie/studio/boot-error.js",
  ]);
  assert.doesNotMatch(page, /\{\{/);
  assert.match(page, /Archie is free\..* Your pictures stay on your computer until you send or publish them\./);
});

for (const [what, head, files, says] of [
  ["Studio's page is not there", null, FILES, /the site has no .*studio\/index\.html/],
  ["Studio's page names no main script", STYLE, FILES, /names no main script/],
  ["Studio's page names no style sheet", MAIN, FILES, /names no style sheet/],
  ["a named file is not in the site", MAIN + STYLE, FILES.filter((f) => !f.endsWith("abc.js")), /names \/Archie\/studio\/assets\/index-abc\.js, which is not in the site/],
  ["Studio was built for another path", (MAIN + STYLE).replaceAll("/Archie/", "/"), FILES, /which is not in the site at \/Archie\//],
]) {
  test(`the build stops when ${what}`, () => {
    const { status, stderr } = build(head, files);
    assert.notEqual(status, 0, "the build went on without the start of Studio");
    assert.match(stderr, says);
  });
}
