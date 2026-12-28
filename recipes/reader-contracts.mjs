// Real-browser embed contract regressions. Build @render/archie-viewer first, then run this file.
// Uses its package dist directly and publishes a local fixture through the real in-memory publisher.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { join, basename } from "node:path";

const repo = fileURLToPath(new URL("..", import.meta.url));
const require = createRequire(join(repo, "package.json"));
const { chromium } = require("playwright");
const { build } = createRequire(join(repo, "packages/archie-viewer/package.json"))("esbuild");
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");
async function bounded(promise, label) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), 10000);
    })]);
  } finally { clearTimeout(timer); }
}
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

export async function runReaderContracts() {
  const helper = await build({
    entryPoints: [join(repo, "packages/archie-viewer/src/reader-contract-fixture.ts")],
    bundle: true, format: "esm", platform: "browser", write: false, logLevel: "silent",
  });
  const html = `<!doctype html><style>archie-viewer{display:block;height:800px}</style><script type="module">
    import '/dist/archie-viewer.js';
    import { readerContractFixture } from '/fixture.js';
    window.fixture = await readerContractFixture();
    window.ready = true;
  </script>`;
  const server = createServer(async (req, res) => {
    try {
      if (req.url === "/") { res.setHeader("content-type", "text/html"); res.end(html); return; }
      res.setHeader("content-type", "text/javascript");
      if (req.url === "/fixture.js") { res.end(helper.outputFiles[0].text); return; }
      if (!req.url.startsWith("/dist/")) { res.writeHead(404).end(); return; }
      res.end(await readFile(join(repo, "packages/archie-viewer/dist", basename(req.url))));
    } catch (e) { res.writeHead(500).end(String(e)); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  let passed = 0;
  const cases = async (label, test) => {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const remote = [];
    await page.route("https://tracker.test/**", async route => {
      remote.push(route.request().url());
      await route.fulfill({ contentType: "image/png", body: pixel });
    });
    try {
      await page.goto(base);
      await page.waitForFunction(() => window.ready);
      await test(page, remote);
      assert.deepEqual(errors, [], "uncaught browser errors");
      ++passed;
      console.log(`  PASS  reader contract · ${label}`);
    } finally { await page.close(); }
  };
  const mount = (page, offline = false) => page.evaluate(async offline => {
    window.el = document.createElement("archie-viewer");
    el.offline = offline;
    document.body.append(el);
    await el.openLibraryFs(fixture.fs);
  }, offline);
  const target = (page, address) => page.evaluate(value => { el.target = value; }, address);
  const noteTarget = (page, id, slug = "contracts") => page.evaluate(([key, slug]) => { el.target = `#/${slug}/a/${fixture[key]}`; }, [id, slug]);

  try {
    await cases("offline covers, thumbnails, note bodies, media sheets and narrative emit no remote requests", async (page, remote) => {
      await mount(page, true);
      await target(page, "#/contracts");
      await page.locator('archie-viewer [data-act="index"]').click();
      await page.locator('archie-viewer [data-obj="image"]').waitFor();
      await noteTarget(page, "mediaId");
      await page.locator("archie-viewer .archie-note-card:visible").waitFor();
      await page.locator("archie-viewer .archie-note-card__expand").click();
      await page.locator('archie-viewer [role="dialog"]:visible').waitFor();
      await target(page, "#/contracts");
      await page.locator("archie-viewer .nr-prose").waitFor();
      assert.equal(await page.locator('archie-viewer [src*="tracker.test"], archie-viewer [poster*="tracker.test"], archie-viewer [srcset*="tracker.test"]').count(), 0);
      assert.deepEqual(remote, []);
    });

    await cases("Reading-only citations and same-object search activate the Reading and open paused", async page => {
      await mount(page);
      await noteTarget(page, "readingId");
      await page.locator("archie-viewer .archie-note-card:visible").waitFor();
      assert.equal(await page.locator('archie-viewer [data-reading="cipher"]').getAttribute("aria-checked"), "true");
      assert.match(await page.locator("archie-viewer .archie-note-card").innerText(), /Exclusive cipher zebra/);
      assert.deepEqual(await page.locator("archie-viewer .av audio").evaluate(n => ({ paused: n.paused, time: n.currentTime })), { paused: true, time: 0 });
      await target(page, "#/contracts/o/audio");
      await page.locator("archie-viewer .rc-find").fill("zebra");
      await page.locator('archie-viewer [aria-label="Search results"] button').click();
      await page.locator("archie-viewer .archie-note-card:visible").waitFor();
      assert.equal(await page.locator('archie-viewer [data-reading="cipher"]').getAttribute("aria-checked"), "true");
      // A hit in the Reading that is shown is only a move: the recording plays on.
      await page.evaluate(() => { window.kept = el.shadowRoot.querySelector(".av audio"); });
      await page.locator("archie-viewer .rc-find").fill("context");
      await page.locator('archie-viewer [aria-label="Search results"] button').click();
      await page.locator("archie-viewer .archie-note-card:visible", { hasText: "Whole recording context" }).waitFor();
      assert.equal(await page.evaluate(() => kept.isConnected), true, "the recording was not opened again");
    });

    await cases("switching offline tears down live media and blocks subsequent note requests", async (page, remote) => {
      // A request reaches this process some time after the page makes it. Behind this marker, the requests
      // that the page made earlier are in the list.
      const requested = async () => {
        await page.evaluate(() => fetch("https://tracker.test/marker", { mode: "no-cors" }));
        return remote.filter(url => !url.endsWith("/marker"));
      };
      await mount(page);
      const hostile = page.waitForRequest("https://tracker.test/note.png"); // the online control: it is asked for
      await noteTarget(page, "mediaId");
      await page.locator("archie-viewer .archie-note-card:visible").waitFor();
      await hostile;
      await page.evaluate(() => {
        window.oldAudio = el.shadowRoot.querySelector(".av audio");
        el.offline = true;
      });
      await page.waitForFunction(() => el.shadowRoot.querySelector(".av audio")?.readyState >= 1);
      assert.deepEqual(await page.evaluate(() => ({ src: oldAudio.getAttribute("src"), paused: oldAudio.paused })), { src: null, paused: true });
      const before = await requested();
      await target(page, "#/");
      await noteTarget(page, "mediaId");
      await page.locator("archie-viewer .archie-note-card:visible").waitFor();
      await page.locator("archie-viewer .archie-note-card__expand").click();
      await page.locator('archie-viewer [role="dialog"]:visible').waitFor();
      assert.deepEqual(await requested(), before);
    });

    for (const chunk of ["reading-layer", "reader"]) {
      await cases(`gallery supersedes a held ${chunk} import`, async page => {
        const held = defer();
        const started = defer();
        await page.route(new RegExp(`/dist/${chunk}-[^/]+\\.js$`), async route => {
          started.resolve(route.request().url());
          await held.promise;
          await route.continue();
        });
        await mount(page);
        await target(page, "#/contracts/o/image");
        const url = await bounded(started.promise, `${chunk} request`);
        await target(page, "#/");
        held.resolve();
        // Await that actual module's evaluation, so absence isn't asserted ahead of the stale continuation.
        await page.evaluate(url => import(url), url);
        assert.equal(await page.locator("archie-viewer .intro h1").innerText(), "Reader contracts");
        assert.equal(await page.locator("archie-viewer .reader, archie-viewer .archie-note-card").count(), 0);
      });
    }

    // A script part can be gone after a new release, or stopped by the reader's own blocker. `cases` also
    // asserts that nothing reached the host page as an uncaught error.
    await cases("a reader part that does not arrive leaves a notice, and the host page as it was", async page => {
      await page.route(/\/dist\/reader-chrome-[^/]+\.js$/, route => route.abort());
      const reasons = [];
      page.on("console", m => { if (m.type() === "error") reasons.push(m.text()); });
      await page.evaluate(() => { document.body.insertAdjacentHTML("afterbegin", '<p id="host" class="notice err partial">The host page</p>'); });
      const hostStyle = () => page.locator("#host").evaluate(n => { const { color, padding, textAlign, fontSize } = getComputedStyle(n); return { color, padding, textAlign, fontSize }; });
      const before = await hostStyle();
      await mount(page);
      await target(page, "#/contracts/o/audio");
      await page.locator("archie-viewer .reader-aside .notice").waitFor();
      assert.equal(await page.locator("archie-viewer .reader-aside").innerText(), "The notes couldn’t load.");
      assert.ok(reasons.some(text => text.includes("couldn't show the notes")), "the console gives the reason");
      assert.deepEqual(await hostStyle(), before);
    });

    await cases("offline cancels a pending OSD mount without reviving it after the source arrives", async page => {
      const held = defer();
      const started = defer();
      await page.route("https://tracker.test/image.jpg", async route => {
        started.resolve();
        await held.promise;
        await route.fulfill({ contentType: "image/png", body: pixel }).catch(() => {});
      });
      await mount(page);
      await target(page, "#/contracts/o/image");
      await bounded(started.promise, "OSD source request");
      await page.evaluate(() => { el.offline = true; });
      await page.locator("archie-viewer .reader-surface .notice").waitFor();
      // The notice stands on the dark canvas ground: text in the page's own ink cannot be read there.
      const contrast = await page.locator("archie-viewer .reader-surface .notice").evaluate(notice => {
        const light = css => {
          const [r, g, b] = css.match(/[\d.]+/g).map(Number).map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
          return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
        };
        const text = light(getComputedStyle(notice).color), ground = light(getComputedStyle(notice.parentElement).backgroundColor);
        return Math.max(text, ground) / Math.min(text, ground);
      });
      assert.ok(contrast >= 4.5, `the notice reads against the canvas (contrast ${contrast.toFixed(1)}:1)`);
      held.resolve();
      // A subsequent public navigation proves the cancelled opener cannot own the new surface.
      await target(page, "#/contracts/o/audio");
      await page.waitForFunction(() => el.shadowRoot.querySelector(".av audio")?.readyState >= 1);
      assert.equal(await page.locator("archie-viewer .openseadragon-container").count(), 0);
      assert.equal(await page.locator("archie-viewer .topbar .title").innerText(), "Audio");
    });
    // THE TEXT DOES NOT WAIT FOR THE PICTURE. The server takes the request and gives no answer until `answer`.
    const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="800"><rect width="1000" height="800" fill="#ccd"/></svg>';
    const slowPlate = async page => {
      const held = defer();
      const asked = [];
      await page.route("https://tracker.test/plate.svg", async route => {
        asked.push(route.request().url());
        await held.promise;
        await route.fulfill({ contentType: "image/svg+xml", headers: { "access-control-allow-origin": "*" }, body: picture }).catch(() => {});
      });
      return { asked, answer: held.resolve };
    };
    const row = (page, text) => page.locator("archie-viewer .rc-notes button", { hasText: text });
    const openCard = (page, text) => page.locator("archie-viewer .archie-note-card:visible", { hasText: text });
    /** Wait until the camera has brought this note's mark, whole and enlarged, into the middle of the canvas. */
    const framed = (page, label) => page.waitForFunction(label => {
      const root = el.shadowRoot;
      const mark = root.querySelector(`.reader-surface [aria-label="${label}"]`)?.getBoundingClientRect();
      const stage = root.querySelector(".reader-surface").getBoundingClientRect();
      if (!mark) return false;
      const off = (a, b, size) => Math.abs(a - b) / size;
      return mark.left >= stage.left && mark.right <= stage.right && mark.top >= stage.top && mark.bottom <= stage.bottom
        && mark.width > stage.width / 4
        && off((mark.left + mark.right) / 2, (stage.left + stage.right) / 2, stage.width) < 0.1
        && off((mark.top + mark.bottom) / 2, (stage.top + stage.bottom) / 2, stage.height) < 0.1;
    }, label);

    await cases("with no answer for the image, the notes are listed, open on a click, and the way out works", async page => {
      const { asked } = await slowPlate(page);
      await mount(page);
      await target(page, "#/slow/o/plate");
      await row(page, "Near corner note").click();
      await openCard(page, "Near corner note").waitFor();
      assert.equal(await row(page, "Near corner note").getAttribute("aria-current"), "true");
      assert.ok(asked.length > 0, "the image was asked for, and is still on its way");
      assert.equal(await page.locator("archie-viewer .reader-surface .notice").count(), 0);
      await page.locator('archie-viewer [data-act="next"]').click();
      await page.locator("archie-viewer .topbar .title", { hasText: "Tape" }).waitFor();
      assert.equal(await page.locator("archie-viewer .openseadragon-container, archie-viewer .archie-note-card:visible").count(), 0);
      await page.locator('archie-viewer [data-act="overview"]').click();
      await page.locator('archie-viewer [data-obj="plate"]').waitFor();
    });

    await cases("the last note chosen before the image is the one framed when it arrives, and the focus stays", async page => {
      const { answer } = await slowPlate(page);
      await mount(page);
      await target(page, "#/slow/o/plate");
      await row(page, "Near corner note").click();
      await row(page, "Far corner note").click();
      await openCard(page, "Far corner note").waitFor();
      const seat = () => page.evaluate(() => {
        const { x, y } = el.shadowRoot.querySelector(".reader-aside").getBoundingClientRect();
        return { x, y, focus: el.shadowRoot.activeElement?.textContent };
      });
      const before = await seat();
      answer();
      await framed(page, "Far corner note");
      assert.deepEqual(await seat(), before);
      assert.match(before.focus, /Far corner note/);
      // The other direction still works: the mark on the picture moves the list.
      await row(page, "Near corner note").click();
      await framed(page, "Near corner note");
    });

    await cases("an address to a note opens its text before the image, and frames it after", async page => {
      const { answer } = await slowPlate(page);
      await mount(page);
      await noteTarget(page, "farId", "slow");
      await openCard(page, "Far corner note").waitFor();
      await page.locator('archie-viewer .rc-notes [aria-current="true"]', { hasText: "Far corner note" }).waitFor();
      answer();
      await framed(page, "Far corner note");
    });

    await cases("a Reading chosen before the image is the one drawn when it arrives", async page => {
      const { answer } = await slowPlate(page);
      await mount(page);
      await target(page, "#/slow/o/plate");
      await page.locator('archie-viewer [data-reading="layer"]').click();
      await row(page, "Note of the layer").waitFor();
      answer();
      await page.waitForFunction(() => el.shadowRoot.querySelectorAll('.reader-surface svg[id^="archie-region-"]').length === 3);
    });

    await cases("the story can be read before the image, and a step keeps the image that is on its way", async page => {
      const { answer } = await slowPlate(page);
      await mount(page);
      await target(page, "#/slow/s/near");
      await page.locator('archie-viewer [data-section="0"][aria-current="true"]').waitFor();
      await page.locator("archie-viewer .reader-surface > .openseadragon-container").evaluate(n => { window.pending = n; });
      await page.locator('archie-viewer [data-act="next-section"]').click();
      await page.locator('archie-viewer [data-section="1"][aria-current="true"]').waitFor();
      answer();
      await framed(page, "Far corner note");
      assert.equal(await page.evaluate(() => pending.isConnected), true);
    });

    await cases("a recording that does not answer holds back neither its notes nor the cited one", async page => {
      await page.route("https://tracker.test/tape.wav", () => {});
      await mount(page);
      await noteTarget(page, "lateId", "slow");
      await openCard(page, "Late moment").waitFor();
      await row(page, "Early moment").click();
      await openCard(page, "Early moment").waitFor();
    });

    await cases("without the script of the canvas, a note still opens", async page => {
      await page.route(/\/dist\/reader-[A-Z0-9]+\.js$/, route => route.abort());
      await mount(page);
      await target(page, "#/slow/o/plate");
      await page.locator("archie-viewer .reader-surface .notice").waitFor();
      await row(page, "Near corner note").click();
      await openCard(page, "Near corner note").waitFor();
    });
    await cases("while the image is on its way the canvas says so, and stops when it arrives or fails", async page => {
      const loading = page.locator("archie-viewer .reader-surface .loading");
      const { answer } = await slowPlate(page);
      await mount(page);
      await target(page, "#/slow/o/plate");
      await loading.waitFor();
      assert.equal(await loading.innerText(), "Loading…");
      assert.equal(await loading.getAttribute("role"), "status");
      answer();
      await loading.waitFor({ state: "detached" });
      assert.equal(await page.locator("archie-viewer .reader-surface .notice").count(), 0);

      // A tiled image answers in two steps, and the canvas is empty until the second.
      const tile = defer(), asked = defer();
      await page.route("https://tracker.test/tiled/**", async route => {
        const headers = { "access-control-allow-origin": "*" };
        if (route.request().url().endsWith("/info.json")) {
          return route.fulfill({ headers, json: {
            "@context": "http://iiif.io/api/image/2/context.json", "@id": "https://tracker.test/tiled", protocol: "http://iiif.io/api/image",
            profile: ["http://iiif.io/api/image/2/level2.json"], tiles: [{ width: 512, scaleFactors: [1, 2] }], width: 1000, height: 800,
          } });
        }
        asked.resolve();
        await tile.promise;
        await route.fulfill({ headers, contentType: "image/svg+xml", body: picture }).catch(() => {});
      });
      await target(page, "#/long/o/tiled");
      await bounded(asked.promise, "the first tile request");
      assert.equal(await loading.count(), 1, "no part of the image is drawn yet");
      tile.resolve();
      await loading.waitFor({ state: "detached" });

      await page.route("https://tracker.test/image.jpg", route => route.abort());
      await target(page, "#/contracts/o/image");
      await page.locator("archie-viewer .reader-surface .notice").waitFor();
      assert.equal(await loading.count(), 0);
    });

    const find = (page, words) => page.locator("archie-viewer .rc-find").fill(words);
    const regions = page => page.locator('archie-viewer .reader-surface svg[id^="archie-region-"]');
    const regionNames = page => regions(page).evaluateAll(marks => marks.map(m => m.getAttribute("aria-label")).sort());

    await cases("a search hit on the open object goes to the note, and keeps the image and the search", async page => {
      const { answer } = await slowPlate(page);
      answer();
      await mount(page);
      await target(page, "#/slow/o/plate");
      await regions(page).nth(1).waitFor({ state: "attached" });
      await page.evaluate(() => { window.kept = el.shadowRoot.querySelector(".openseadragon-container"); });
      await find(page, "corner");
      await row(page, "Far corner note").click();
      await openCard(page, "Far corner note").waitFor();
      await framed(page, "Far corner note");
      assert.equal(await page.evaluate(() => kept.isConnected), true, "the image was not opened again");
      assert.equal(await page.locator("archie-viewer .rc-find").inputValue(), "corner");
      assert.equal(await row(page, "Far corner note").getAttribute("aria-current"), "true");
      await find(page, "");
      assert.equal(await row(page, "Far corner note").getAttribute("aria-current"), "true", "the whole list also shows the open note");
      // A hit in a Reading that is not shown: the Reading comes on, over the same image.
      await find(page, "layer");
      await row(page, "Note of the layer").click();
      await openCard(page, "Note of the layer").waitFor();
      await framed(page, "Note of the layer");
      assert.equal(await page.evaluate(() => kept.isConnected), true);
      await page.locator('archie-viewer [data-reading="layer"][aria-checked="true"]').waitFor();
      await page.locator('archie-viewer .rc-notes [aria-current="true"]', { hasText: "Note of the layer" }).waitFor();
    });

    await cases("the marks keep the words of their notes when the Reading changes", async page => {
      const { answer } = await slowPlate(page);
      answer();
      await mount(page);
      await target(page, "#/slow/o/plate");
      await regions(page).nth(1).waitFor({ state: "attached" });
      await page.locator('archie-viewer [data-reading="layer"]').click();
      await regions(page).nth(2).waitFor({ state: "attached" });
      assert.deepEqual(await regionNames(page), ["Far corner note", "Near corner note", "Note of the layer"]);
      await page.locator('archie-viewer [data-reading=""]').click();
      await regions(page).nth(2).waitFor({ state: "detached" });
      assert.deepEqual(await regionNames(page), ["Far corner note", "Near corner note"]);
    });

    // The embed is one box in somebody else's page. Side by side the list is beside the image; in a narrow
    // page it is below, so there a mark and its row are never on the screen together.
    for (const width of [1000, 500]) {
      await cases(`nothing in the embed moves the page around it (${width} px wide)`, async page => {
        await page.setViewportSize({ width, height: 600 });
        const { answer } = await slowPlate(page);
        answer();
        await mount(page);
        await page.evaluate(() => {
          el.style.height = "auto";
          for (const where of ["beforebegin", "afterend"]) el.insertAdjacentHTML(where, '<div style="height:1600px"></div>');
        });
        /** Put the page at `top`, act, and wait until the act has had its effect. Then the page must be where it was. */
        const still = async (label, top, act, done) => {
          await page.evaluate(top => new Promise(ready => {
            scrollTo(0, top);
            requestAnimationFrame(() => requestAnimationFrame(() => { window.moves = []; onscroll = () => moves.push(scrollY); ready(); }));
          }), top);
          await act();
          await done();
          const after = await page.evaluate(() => new Promise(seen => {
            requestAnimationFrame(() => requestAnimationFrame(() => seen({ at: scrollY, moves })));
          }));
          assert.deepEqual(after, { at: top, moves: [] }, `the page moved: ${label}`);
        };
        // By script: Playwright's own click scrolls the page to what it clicks.
        const press = (selector, text = "") => page.evaluate(([selector, text]) => {
          [...el.shadowRoot.querySelectorAll(selector)].find(n => n.textContent.includes(text)).click();
        }, [selector, text]);
        const current = text => page.locator('archie-viewer .rc-notes [aria-current="true"]', { hasText: text }).waitFor();
        /** The open note's row can be read: inside the list, and not behind the bar at its foot. */
        const rowInList = () => page.evaluate(() => {
          const box = s => el.shadowRoot.querySelector(s).getBoundingClientRect();
          const row = box('.rc-notes [aria-current="true"]'), pane = box(".reader-aside"), bar = box(".rc-nav");
          return row.top >= pane.top - 1 && row.bottom <= Math.min(pane.bottom, bar.top) + 1;
        });
        // The top of the embed is 200 px down the screen, and its foot is below the screen.
        const partly = 1400;

        await still("a link to a note", 0, () => page.evaluate(() => { el.target = `#/long/a/${fixture.longIds[23]}`; }), () => current("Folio line 24"));
        assert.equal(await rowInList(), true, "the row of the linked note shows in the list");
        await still("a row in the list", partly, () => press(".rc-notes button", "Folio line 12"), () => current("Folio line 12"));
        assert.equal(await rowInList(), true, "the list goes back up to the row");
        await regions(page).nth(23).waitFor({ state: "attached" });
        await still("a mark on the image", partly, () => page.evaluate(() => {
          el.shadowRoot.querySelector('.reader-surface [aria-label="Folio line 24"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        }), () => current("Folio line 24"));
        assert.equal(await rowInList(), true, "the list goes down to the row of the mark");
        await still("from mark to mark with the arrow keys", partly, () => page.evaluate(() => {
          const marks = [...el.shadowRoot.querySelectorAll('.reader-surface svg[id^="archie-region-"]')];
          marks[23].focus({ preventScroll: true });
          marks[23].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
        }), () => page.waitForFunction(() => el.shadowRoot.activeElement?.getAttribute("aria-label") === "Folio line 23"));
        assert.deepEqual(await page.evaluate(() => [...el.shadowRoot.querySelectorAll(".reader-surface *")].filter(n => n.scrollTop || n.scrollLeft).length), 0, "the marks stay on the image");
        await framed(page, "Folio line 23"); // the camera goes to it, for it was outside the enlarged part
        await find(page, "line 2");
        await still("a search hit on this object", partly, () => press(".rc-notes button", "Folio line 23"), () => current("Folio line 23"));
        await find(page, "overleaf");
        await still("a search hit on the next object", partly, () => press(".rc-notes button", "Overleaf line"), () => openCard(page, "Overleaf line").waitFor());
        await still("back to the object before", partly, () => press('[data-act="prev"]'), () => page.locator("archie-viewer .topbar .title", { hasText: "Page" }).waitFor());
        await press(".rc-notes button", "Folio line 24");
        await still("the note opened as a sheet", partly + 500, () => press(".archie-note-card__expand"), () => page.locator('archie-viewer [role="dialog"]').waitFor());
        await still("the sheet closed", partly - 150, () => press(".archie-note-sheet__head button"), () => page.waitForFunction(() => el.shadowRoot.activeElement?.className === "archie-note-card__expand"));
        await still("a link to a story", partly, () => target(page, "#/slow/s/near"), () => page.locator('archie-viewer [data-section="0"][aria-current="true"]').waitFor());
        await still("the next section", partly, () => press('[data-act="next-section"]'), () => page.locator('archie-viewer [data-section="1"][aria-current="true"]').waitFor());
      });
    }

    await cases("a long note in the list ends with a whole line, and a hit still names its item", async page => {
      await mount(page);
      await target(page, "#/long/o/page");
      await find(page, "overleaf");
      const cut = await row(page, "Overleaf line").evaluate(button => {
        const where = button.querySelector(".rc-where").getBoundingClientRect();
        const words = document.createRange();
        words.selectNodeContents(button.querySelector(".rc-note-text"));
        let clip = button.querySelector(".rc-note-text");
        while (getComputedStyle(clip).overflowY !== "hidden") clip = clip.parentElement;
        const end = clip.getBoundingClientRect().bottom;
        return {
          lines: [...words.getClientRects()].filter(line => line.top < end - 1 && line.bottom > end + 1).length,
          where: where.bottom > Math.min(end, button.getBoundingClientRect().bottom) && clip.contains(button.querySelector(".rc-where")),
        };
      });
      assert.deepEqual(cut, { lines: 0, where: false });
    });

    await cases("on a dark page with its own text style, the embed reads as it does anywhere", async page => {
      const { answer } = await slowPlate(page);
      answer();
      const look = () => page.evaluate(() => [".topbar .title", ".archie-note-card__body", ".rc-pos"].map(s => {
        const n = el.shadowRoot.querySelector(s), c = getComputedStyle(n);
        let ground = n, colour;
        while (/, 0\)$|^transparent$/.test(colour = getComputedStyle(ground).backgroundColor)) {
          const up = ground.parentElement ?? ground.getRootNode().host;
          if (!up) break;
          ground = up;
        }
        return { s, colour, ink: c.color, style: c.fontStyle, spacing: c.letterSpacing, align: c.textAlign, case: c.textTransform, line: c.lineHeight };
      }));
      await mount(page);
      await noteTarget(page, "nearId", "slow");
      await openCard(page, "Near corner note").waitFor();
      await page.evaluate(() => { document.body.style.background = "#fff"; });
      const plain = await look();
      assert.notEqual(plain[0].colour, "rgb(255, 255, 255)", "the bar over the image has the embed's own ground");
      await page.evaluate(() => {
        document.body.style.cssText = "background:#101418;color:#cde;font-style:italic;letter-spacing:.2em;line-height:3;text-align:center;text-transform:uppercase";
      });
      assert.deepEqual(await look(), plain);
    });
    await cases("a step or a change of Reading by keyboard leaves the keyboard on that control", async page => {
      const { answer } = await slowPlate(page);
      answer();
      await mount(page);
      await page.evaluate(() => { document.body.style.paddingTop = "1500px"; });
      /** Press Enter on `from`, and wait until the keyboard is on `to`. The page must not move for it. */
      const press = async (from, to, landed) => {
        const at = await page.evaluate(from => {
          el.shadowRoot.querySelector(from).focus({ preventScroll: true });
          return scrollY;
        }, from);
        await page.keyboard.press("Enter");
        await page.locator(`archie-viewer ${landed}`).waitFor();
        await page.waitForFunction(to => el.shadowRoot.activeElement?.matches(to), to, { timeout: 3000 })
          .catch(() => assert.fail(`${from} to ${landed}: the keyboard is not on ${to}`));
        assert.equal(await page.evaluate(() => scrollY), at, "the page stays where it is");
      };
      const section = n => `[data-section="${n}"][aria-current="true"]`;
      const next = '[data-act="next-section"]', prev = '[data-act="prev-section"]';
      await target(page, "#/slow/s/near");
      await page.locator(`archie-viewer ${section(0)}`).waitFor();
      await press(next, next, section(1)); // on the same item
      await press(next, prev, section(2)); // on another item, and the last: Next is disabled
      await press(prev, prev, section(1));
      await press(prev, next, section(0));
      await press('[data-section="2"]', section(2), section(2));

      const object = n => `.rc-pos:text("Object ${n} of 3")`;
      await target(page, "#/long/o/page");
      await page.locator(`archie-viewer ${object(1)}`).waitFor();
      await press('[data-act="next"]', '[data-act="next"]', object(2));
      await press('[data-act="next"]', '[data-act="prev"]', object(3));
      await press('[data-act="prev"]', '[data-act="prev"]', object(2));

      for (const [slug, item, reading] of [["slow", "plate", "layer"], ["contracts", "audio", "cipher"]]) { // a recording is opened again with its Reading
        await target(page, `#/${slug}/o/${item}`);
        await page.locator(`archie-viewer .topbar .title`, { hasText: new RegExp(item, "i") }).waitFor();
        await page.locator('archie-viewer [data-reading="' + reading + '"]').waitFor();
        for (const id of [reading, ""]) {
          const radio = `[data-reading="${id}"]`;
          await press(radio, radio, `${radio}[aria-checked="true"]`);
        }
      }
    });

    await cases("the section and the Reading that are open can be seen in their own lists", async page => {
      const { answer } = await slowPlate(page);
      answer();
      await mount(page);
      await page.setViewportSize({ width: 360, height: 420 });
      await target(page, "#/slow/s/near");
      await page.locator('archie-viewer [data-section="0"]').waitFor();
      for (const n of [1, 2, 1, 0]) {
        await page.evaluate(n => el.shadowRoot.querySelector(`[data-section="${n}"]`).click(), n);
        await page.locator(`archie-viewer [data-section="${n}"][aria-current="true"]`).waitFor();
        await page.waitForFunction(() => {
          const box = s => el.shadowRoot.querySelector(s).getBoundingClientRect();
          const row = box('[data-section][aria-current="true"]'), pane = box(".reader-aside"), foot = box(".nr-foot");
          return row.top >= pane.top - 1 && row.top < Math.min(pane.bottom, foot.top) - 30;
        }, undefined, { timeout: 3000 }).catch(() => assert.fail(`section ${n} is out of view`));
      }
      await target(page, "#/slow/o/plate");
      const radio = page.locator('archie-viewer [data-reading="layer"]');
      await radio.waitFor();
      await page.evaluate(() => { el.style.width = "220px"; });
      await radio.evaluate(n => n.click());
      await page.locator('archie-viewer [data-reading="layer"][aria-checked="true"]').waitFor();
      assert.equal(await radio.evaluate(n => n.getBoundingClientRect().right <= n.parentElement.getBoundingClientRect().right + 1), true, "the Reading shows in the row");
    });

    await cases("the controls at the foot of the reader keep to one line, inside the pane", async page => {
      const { answer } = await slowPlate(page);
      answer();
      await mount(page);
      await page.evaluate(() => { document.body.style.margin = 0; });
      for (const width of [1200, 800, 360]) {
        await page.setViewportSize({ width, height: 800 });
        for (const [address, stepper, longest] of [["#/slow/s/near", ".nr-stepper", "Section 100 of 100"], ["#/long/o/page", ".rc-stepper", "Object 100 of 100"]]) {
          await target(page, address);
          await page.locator(`archie-viewer ${stepper}`).waitFor();
          const seen = await page.evaluate(([stepper, longest]) => {
            const bar = el.shadowRoot.querySelector(stepper), pane = el.shadowRoot.querySelector(".reader-aside");
            bar.querySelector("span").textContent = longest;
            return {
              lines: [...bar.children].map(part => {
                const words = document.createRange();
                words.selectNodeContents(part);
                return new Set([...words.getClientRects()].map(line => Math.round(line.top))).size;
              }),
              over: bar.scrollWidth > bar.clientWidth || pane.scrollWidth > pane.clientWidth,
            };
          }, [stepper, longest]);
          assert.deepEqual(seen, { lines: [1, 1, 1], over: false }, `${stepper} at ${width} px`);
        }
      }
    });

    await cases("an image that opens but sends no part of itself says so, until a part arrives", async page => {
      let refuse = () => true, asked = 0;
      await page.route("https://tracker.test/tiled/**", async route => {
        const headers = { "access-control-allow-origin": "*" };
        if (route.request().url().endsWith("/info.json")) {
          return route.fulfill({ headers, json: {
            "@context": "http://iiif.io/api/image/2/context.json", "@id": "https://tracker.test/tiled", protocol: "http://iiif.io/api/image",
            profile: ["http://iiif.io/api/image/2/level2.json"], tiles: [{ width: 256, scaleFactors: [1, 2, 4, 8, 16, 32] }], width: 8000, height: 6400,
          } });
        }
        if (refuse(++asked)) return route.fulfill({ status: 503, headers, body: "" });
        await route.fulfill({ headers, contentType: "image/svg+xml", body: picture }).catch(() => {});
      });
      const notice = page.locator("archie-viewer .reader-surface .notice"), loading = page.locator("archie-viewer .loading");
      await mount(page);
      await target(page, "#/long/o/tiled");
      await notice.waitFor();
      assert.equal(await notice.innerText(), "Couldn't load this media item.");
      assert.ok(asked > 1, "more than one part was asked for");

      // One part that fails among good ones is not a failure of the image.
      refuse = n => n === 1;
      asked = 0;
      await page.evaluate(() => {
        window.told = 0;
        new MutationObserver(() => { if (el.shadowRoot.querySelector(".reader-surface .notice")) told++; }).observe(el.shadowRoot, { childList: true, subtree: true, attributes: true });
      });
      await target(page, "#/long/o/page");
      await page.locator("archie-viewer .rc-notes button").first().waitFor();
      await target(page, "#/long/o/tiled");
      await page.waitForFunction(() => !el.shadowRoot.querySelector(".loading") && el.shadowRoot.querySelector(".reader-surface canvas"));
      await page.waitForTimeout(300);
      assert.ok(asked > 1);
      assert.equal(await page.evaluate(() => told), 0, "no notice for one part");

      // The server recovers while the visitor looks: the picture takes the place of the notice.
      refuse = () => true;
      await target(page, "#/long/o/page");
      await page.locator("archie-viewer .rc-notes button").first().waitFor();
      await target(page, "#/long/o/tiled");
      await notice.waitFor();
      refuse = () => false;
      await page.locator("archie-viewer .reader-surface").hover();
      for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, -400); await page.waitForTimeout(100); }
      await notice.waitFor({ state: "detached" });
      assert.equal(await loading.count(), 0);
    });
    await cases("an open item stays inside the height that the page gives, and its text is in view on a phone", async page => {
      const { answer } = await slowPlate(page);
      answer();
      await mount(page);
      await page.evaluate(() => {
        document.body.style.margin = "16px";
        document.body.insertAdjacentHTML("beforeend", "<p id=after>The page goes on.</p>");
      });
      /** The part of each that a person can see: inside the pane, the element and the window, and not under the foot. */
      const seen = n => page.waitForFunction(n => {
        const root = el.shadowRoot, pane = root.querySelector(".reader-aside").getBoundingClientRect();
        const end = Math.min(pane.bottom, root.querySelector(".nr-foot").getBoundingClientRect().top, innerHeight);
        const inside = s => {
          const words = document.createRange();
          words.selectNodeContents(root.querySelector(`[data-section="${n}"][aria-current="true"] ${s}`));
          const box = words.getBoundingClientRect();
          return box.top >= pane.top - 1 && box.bottom <= end + 1;
        };
        return inside(".nr-num") && inside(".nr-prose") && root.querySelector(".nr-foot").getBoundingClientRect().bottom <= innerHeight + 1;
      }, n, { timeout: 3000 });
      for (const [width, height] of [[390, 844], [1440, 900]]) {
        await page.setViewportSize({ width, height });
        for (const given of ["600px", "420px", "auto"]) {
          const where = `${width} px wide, height ${given}`;
          await page.evaluate(given => { el.style.height = given; }, given);
          await target(page, "#/slow");
          await target(page, "#/slow/s/near");
          await page.locator('archie-viewer [data-section="0"][aria-current="true"]').waitFor();
          await page.evaluate(() => el.scrollIntoView());
          const over = await page.evaluate(() => {
            const end = n => n.getBoundingClientRect().bottom;
            return Math.max(...[...el.shadowRoot.querySelectorAll(".reader, .reader-stage, .reader-aside")].map(end)) - end(el);
          });
          assert.ok(over <= 1, `${where}: the reader covers ${Math.round(over)} px of the page below it`);
          assert.ok(await page.evaluate(() => el.shadowRoot.querySelector(".reader-surface").offsetHeight) >= 120, `${where}: there is room for the picture`);
          await seen(0).catch(() => assert.fail(`${where}: the first section cannot be read`));
          await page.locator('archie-viewer [data-act="next-section"]').click();
          await page.locator('archie-viewer [data-section="1"][aria-current="true"]').waitFor();
          await seen(1).catch(() => assert.fail(`${where}: the second section cannot be read`));
        }
      }
    });
    console.log(`reader contracts: ${passed}/26 passed`);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await runReaderContracts();
