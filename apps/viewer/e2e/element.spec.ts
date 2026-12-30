// <archie-viewer> as a guest: what its page can ask of it, and what neither may do to the other.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { decodeContentState, encodeContentState } from "@render/core";
import { buildSingleFileHtml } from "../../studio/src/single-file-export.js";
import { canvasInk } from "./offline.js";
import { go, hold, inlineFonts, openContracts, openPage, PUBLISHED, publishedZip, wholeReader } from "./element.js";

// A test can end while a stand-in still asks the server, as in missing-part.spec.ts.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

const viewer = (page: Page) => page.locator("archie-viewer");
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const set = (page: Page, name: string, value: string | null) => page.evaluate(([name, value]) => {
  const el = document.querySelector("archie-viewer")!;
  if (value === null) el.removeAttribute(name!); else el.setAttribute(name!, value);
}, [name, value] as const);

test.describe("what the page asks for", () => {
  test("the element registers, and has the properties of its attributes", async ({ page }) => {
    await openPage(page, "<archie-viewer></archie-viewer>");
    await expect(viewer(page).getByRole("button", { name: /open a library/i })).toBeVisible();
    expect(await page.evaluate(async () => {
      const code = "/viewer/element/archie-viewer.js";
      const all = await import(code);
      const el = document.querySelector("archie-viewer")!;
      all.defineArchieViewer(); // a second time changes nothing
      el.offline = el.showUnlisted = true;
      el.iiifContent = "abc";
      el.gestureHandling = "greedy";
      el.target = "#/";
      return {
        same: customElements.get("archie-viewer") === all.ArchieViewerElement, exports: Object.keys(all).sort(),
        markup: el.outerHTML, observed: all.ArchieViewerElement.observedAttributes, open: el.currentContentState(),
      };
    })).toEqual({
      same: true, open: null, observed: ["src", "target", "iiif-content", "offline", "show-unlisted", "gesture-handling"],
      markup: '<archie-viewer show-unlisted="" offline="" iiif-content="abc" gesture-handling="greedy" target="#/"></archie-viewer>',
      exports: ["ArchieViewerElement", "defineArchieViewer"],
    });
  });

  test("the gallery loads neither the canvas nor anything from another site, and finds every file", async ({ page }) => {
    const parts: string[] = [];
    page.on("request", (r) => { if (r.url().includes("/element/")) parts.push(r.url()); });
    const log = await openPage(page, `<archie-viewer ${PUBLISHED}></archie-viewer>`);
    await expect(viewer(page).locator("a.card")).toHaveCount(6);
    await page.waitForLoadState("networkidle");
    const bodies = await Promise.all(parts.map(async (url) => (await page.request.get(url).catch(() => null))?.text() ?? ""));
    expect(parts.length).toBeGreaterThan(0);
    expect(bodies.join("")).not.toContain("openseadragon-container");
    expect(await page.evaluate(() => performance.getEntriesByType("resource").some((r) => /exhibits\.json$/.test(r.name) && !r.name.includes("/viewer/published/")))).toBe(false);
    expect(log.missing).toEqual([]);
    expect(log.errors).toEqual([]);
    // Nor does it write the page's address, title or history.
    await viewer(page).locator("a.card", { hasText: "Archie, Annotated" }).click();
    await expect(viewer(page).locator(".narrative")).toBeVisible();
    expect(await page.evaluate(() => [location.hash, document.title, history.length <= 2])).toEqual(["", "", true]);
  });

  test("target opens every rung of the address grammar, and a new one moves there", async ({ page }) => {
    await openPage(page, `<archie-viewer ${PUBLISHED} target="#/voynich"></archie-viewer>`);
    await expect(heading(page, "Pages of the Voynich Manuscript")).toBeVisible();
    await set(page, "target", "#/voynich/o/ex-voynich.o2");
    await expect(viewer(page).locator(".reader")).toBeVisible();
    await expect(viewer(page).getByRole("navigation", { name: "Items in this exhibit" })).toContainText("2 of 12");
    await set(page, "target", "#/screenshots/s/sec-2");
    await expect(viewer(page).locator(".panes")).toContainText("Section 2 of 16");
    await set(page, "target", "#/");
    await expect(heading(page, "Archie Library")).toBeVisible();
    await set(page, "target", "#/nothing-here");
    await expect(viewer(page).getByRole("status").filter({ hasText: "isn’t in this library" })).toBeVisible();
    await expect(viewer(page).locator("a.card")).toHaveCount(6);
  });

  test("the code of the place that target names does not wait for the library", async ({ page }) => {
    const parts: string[] = [];
    page.on("request", (r) => { if (r.url().includes("/element/")) parts.push(r.url().split("/").pop()!.replace(/-.*/, "")); });
    const list = await hold(page, "**/published/archie.json*");
    const open = (attributes: string) => openPage(page, `<archie-viewer ${attributes}></archie-viewer>`);
    await open(`${PUBLISHED} target="#/voynich/o/ex-voynich.o2"`);
    await list.asked;
    await expect.poll(() => parts).toEqual(expect.arrayContaining(["ExhibitView", "Reader"]));
    list.answer();
    await expect(viewer(page).locator(".reader")).toBeVisible();

    // An exhibit asks for no item's code, and an element with no library for neither.
    parts.length = 0;
    await open(`${PUBLISHED} target="#/voynich"`);
    await expect(viewer(page).locator(".object").first()).toBeVisible();
    expect(parts).toContain("ExhibitView");
    expect(parts).not.toContain("Reader");
    parts.length = 0;
    await open('target="#/voynich/o/ex-voynich.o2"');
    await expect(viewer(page).getByRole("button", { name: /open a library/i })).toBeVisible();
    expect(parts).not.toContain("ExhibitView");
  });

  test("a link to a missing note opens its exhibit and says so", async ({ page }) => {
    await openPage(page, `<archie-viewer ${PUBLISHED} target="#/voynich/a/01NOTHING"></archie-viewer>`);
    await expect(viewer(page).locator(".object").first()).toBeVisible();
    await expect(viewer(page).locator(".notice")).toBeVisible();
  });

  test("an IIIF Content State opens the item, and the open item gives one", async ({ page }) => {
    const manifest = await (await page.request.get("./published/voynich/manifest.json")).json() as { id: string; items: { id: string }[] };
    const canvas = manifest.items[2]!.id;
    const state = encodeContentState(canvas, canvas, { type: "FragmentSelector", value: "xywh=10,10,100,100" });
    await openPage(page, `<archie-viewer ${PUBLISHED} iiif-content="${state}"></archie-viewer>`);
    await expect(viewer(page).getByRole("navigation", { name: "Items in this exhibit" })).toContainText("3 of 12");
    const given = await page.evaluate(() => document.querySelector("archie-viewer")!.currentContentState());
    expect(decodeContentState(given!)!.source).toBe(canvas);

    // The way out, and back in by the same link.
    await set(page, "iiif-content", encodeContentState(manifest.id, manifest.id, { type: "FragmentSelector" }));
    await expect(heading(page, "Pages of the Voynich Manuscript")).toBeVisible();
    expect(await page.evaluate(() => document.querySelector("archie-viewer")!.currentContentState())).toBeNull();

    for (const past of ["not a state", encodeContentState("https://else.test/c", "https://else.test/c", { type: "FragmentSelector" })]) {
      await set(page, "iiif-content", past);
      await expect(viewer(page).getByRole("status").filter({ hasText: "past what this library holds" })).toBeVisible();
      await expect(viewer(page).locator("a.card")).toHaveCount(6);
      await set(page, "iiif-content", null);
      await expect(viewer(page).locator(".notice")).toHaveCount(0);
    }
    await set(page, "iiif-content", state);
    await expect(viewer(page).locator(".reader")).toBeVisible();
    await set(page, "target", "#/"); // Archie's own address goes before it
    await expect(heading(page, "Archie Library")).toBeVisible();
  });

  test("an exhibit that is not listed shows only on request, and a link opens it", async ({ page }) => {
    await page.route(/\/published\/exhibits\.json/, async (route) => {
      const library = await (await route.fetch()).json() as { exhibits: { slug: string; unlisted?: boolean }[] };
      library.exhibits.find((e) => e.slug === "voynich")!.unlisted = true;
      await route.fulfill({ json: library });
    });
    await openPage(page, `<archie-viewer ${PUBLISHED}></archie-viewer>`);
    await expect(viewer(page).locator("a.card")).toHaveCount(5);
    await set(page, "show-unlisted", "");
    await expect(viewer(page).locator("a.card")).toHaveCount(7); // one of the fixtures is not listed either
    await set(page, "show-unlisted", null);
    await expect(viewer(page).locator("a.card")).toHaveCount(5);
    await set(page, "target", "#/voynich");
    await expect(heading(page, "Pages of the Voynich Manuscript")).toBeVisible();
  });

  test("a new src opens that library, a wrong one says so, and none asks for a file", async ({ page }) => {
    await openPage(page, `<archie-viewer ${PUBLISHED}></archie-viewer>`);
    await expect(heading(page, "Archie Library")).toBeVisible();
    await expect(viewer(page).getByRole("button", { name: "Open another library" })).toHaveCount(0);
    await set(page, "src", "/viewer/nowhere/");
    await expect(viewer(page).getByRole("alert")).toContainText("This library’s data couldn’t be read");
    await expect(viewer(page).locator('input[type="file"], a.card')).toHaveCount(0);
    await set(page, "src", "published/"); // relative to the page
    await expect(viewer(page).locator("a.card")).toHaveCount(6);
    await set(page, "src", null);
    await expect(viewer(page).locator('input[type="file"]')).toHaveCount(1);
  });

  test("a library whose list is damaged says why, and Reload opens it once it is whole", async ({ page }) => {
    await page.route(/\/published\/exhibits\.json/, (route) => route.fulfill({ body: "<html>" }));
    await openPage(page, `<archie-viewer ${PUBLISHED}></archie-viewer>`);
    const said = viewer(page).getByRole("alert");
    await expect(said).toContainText("This library’s data couldn’t be read");
    await page.unroute(/\/published\/exhibits\.json/);
    await said.getByRole("button", { name: "Reload" }).click();
    await expect(viewer(page).locator("a.card")).toHaveCount(6);
  });

  test("a file: from the page, from the visitor, and one that is no library", async ({ page }) => {
    const zip = await publishedZip((path) => !/^(voynich|geo|language|sampler)/.test(path));
    const log = await openPage(page, `<archie-viewer target="#/screenshots"></archie-viewer>`);
    const file = { name: "library.archie.zip", mimeType: "application/zip", buffer: Buffer.from(zip) };
    await viewer(page).locator('input[type="file"]').setInputFiles({ ...file, buffer: Buffer.from("no library") });
    await expect(viewer(page).getByRole("alert")).toContainText("library.archie.zip");
    await viewer(page).locator('input[type="file"]').setInputFiles(file);
    await expect(viewer(page).locator(".narrative")).toBeVisible(); // the place that the page asked for
    await expect.poll(() => canvasInk(page)).toBeGreaterThan(50);

    await set(page, "target", null);
    const open = (bytes: number[]) => page.evaluate((bytes) => document.querySelector("archie-viewer")!.openFile(new Blob([new Uint8Array(bytes)])), bytes);
    await open([1, 2, 3]);
    await expect(viewer(page).getByRole("alert")).toBeVisible();
    await open([...await publishedZip((path) => /^[^/]*$/.test(path))]);
    await expect(viewer(page).locator("a.card")).toHaveCount(6);
    expect(log.errors).toEqual([]);
  });

  test("a tree that is not Archie's is refused", async ({ page }) => {
    await openContracts(page);
    await page.evaluate(async () => {
      const fs = window.fixture.fs as unknown as { root(): Promise<{ getFile(n: string): Promise<{ writable(): Promise<{ write(t: string): Promise<void>; close(): Promise<void> }> }> }> };
      const file = await (await (await fs.root()).getFile("archie.json")).writable();
      await file.write('{"format":"another"}');
      await file.close();
      await window.el.openLibraryFs(window.fixture.fs);
    });
    await expect(viewer(page).getByRole("alert")).toBeVisible();
    await expect(viewer(page).locator("a.card")).toHaveCount(0);
  });

  test("the element can leave the page and come back", async ({ page }) => {
    const log = await openPage(page, `<archie-viewer ${PUBLISHED} target="#/screenshots"></archie-viewer>`);
    await expect(viewer(page).locator(".narrative")).toBeVisible();
    await page.evaluate(() => { const el = document.querySelector("archie-viewer")!; el.remove(); document.body.append(el); });
    await expect(viewer(page).locator(".narrative")).toHaveCount(1);
    expect(log.errors).toEqual([]);
  });
});

test.describe("links", () => {
  const link = async (page: Page) => {
    await viewer(page).locator(".cite-trigger").click();
    return viewer(page).getByRole("textbox", { name: /^Link for/ });
  };

  test("of a site: the address of its own viewer", async ({ page, baseURL }) => {
    await openPage(page, `<archie-viewer src="/viewer/published" target="#/voynich/o/ex-voynich.o2"></archie-viewer>`);
    await expect(await link(page)).toHaveValue(new URL("published/viewer.html#/voynich/o/ex-voynich.o2", baseURL).href);
    await expect(viewer(page).getByRole("dialog")).not.toHaveAttribute("aria-modal"); // it covers the reader only
  });

  test("of the sample library: it opens the section, and says so when it has found the address", async ({ page }) => {
    await openPage(page, `<archie-viewer ${PUBLISHED} target="#/voynich-reading/s/s4"></archie-viewer>`);
    const address = await (await link(page)).inputValue();
    await expect(viewer(page).getByRole("dialog")).toContainText("It opens this section.");
    await page.goto(address);
    await expect(page.locator(".sections li.active")).toContainText("Cosmological");
  });

  /** A library on a site of its own that has no viewer.html, as one that was put together by hand. */
  const byHand = (page: Page, headers: Record<string, string>) => page.route("https://hand.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith("/host")) return route.fallback();
    const body = await readFile(fileURLToPath(new URL(`../public/published${path}`, import.meta.url))).catch(() => null);
    return body && path !== "/viewer.html" ? route.fulfill({ headers, body }) : route.fulfill({ status: 404, headers });
  });
  const anybody = { "access-control-allow-origin": "*" };

  test("of a library without a viewer: that of Archie, which reads it from there", async ({ page }) => {
    await openPage(page, `<archie-viewer target="#/voynich/o/ex-voynich.o2"></archie-viewer>`);
    await byHand(page, anybody);
    await page.evaluate(() => { document.querySelector("archie-viewer")!.src = "https://hand.test/"; });
    await expect(await link(page)).toHaveValue(/^https:\/\/[^/]+\/Archie\/viewer\/#\/voynich\/o\/ex-voynich\.o2\?src=https%3A%2F%2Fhand\.test%2F$/);
    await expect(viewer(page).getByRole("dialog")).toContainText("Send it to anyone.");
  });

  test("while nobody knows whether it works, the panel promises nothing", async ({ page }) => {
    await page.route("**/published/viewer.html", (route) => route.abort());
    await openPage(page, `<archie-viewer ${PUBLISHED} target="#/voynich/o/ex-voynich.o2"></archie-viewer>`);
    await expect(await link(page)).toHaveValue(/viewer\.html/);
    await expect(viewer(page).getByRole("dialog")).toContainText("could not check that it works");
    await expect(viewer(page).getByRole("dialog")).not.toContainText("Send it to anyone");
  });

  test("of a file that no other site can read: none", async ({ page }) => {
    const zip = await publishedZip((path) => !/^(voynich|geo|language|sampler)/.test(path));
    await page.route("**/closed.archie.zip", (route) => route.fulfill({ body: Buffer.from(zip) }));
    await openPage(page, `<archie-viewer src="/viewer/closed.archie.zip" target="#/screenshots"></archie-viewer>`);
    await expect(viewer(page).locator(".narrative")).toBeVisible();
    await expect(await link(page)).toHaveCount(0);
    await expect(viewer(page).getByRole("textbox", { name: /^Citation for/ })).toBeVisible();
  });

  test("of a library without an address: none", async ({ page }) => {
    await openContracts(page);
    await go(page, "#/contracts/o/audio");
    await expect(await link(page)).toHaveCount(0);
    await expect(viewer(page).getByRole("textbox", { name: /^Citation for/ })).toBeVisible();
  });
});

test.describe("size", () => {
  const box = (page: Page) => viewer(page).evaluate((el) => ({ width: (el as HTMLElement).offsetWidth, height: (el as HTMLElement).offsetHeight }));
  const cut = (page: Page) => page.evaluate(() => {
    const all = [...document.querySelector("archie-viewer")!.shadowRoot!.querySelectorAll<HTMLElement>("*")];
    return all.filter((n) => /auto|scroll/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight + 1).map((n) => n.className);
  });

  for (const width of [390, 1440]) {
    test(`with no height from the page, a list is as tall as itself, and a picture fits the window (${width} px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openPage(page, `<archie-viewer ${PUBLISHED}></archie-viewer><p>after</p>`);
      await expect(viewer(page).locator("a.card")).toHaveCount(6);
      await expect.poll(() => cut(page)).toEqual([]);
      const whole = (await box(page)).height;
      await viewer(page).getByRole("searchbox").or(viewer(page).locator("input").first()).first().fill('"Four Cities on One Map"');
      await expect.poll(async () => (await box(page)).height).toBeLessThan(whole);
      await set(page, "target", "#/voynich");
      await expect(viewer(page).locator(".object")).toHaveCount(12);
      await expect.poll(() => cut(page)).toEqual([]);
      await set(page, "target", "#/voynich/o/ex-voynich.o1");
      await expect.poll(async () => (await box(page)).height).toBe(width === 390 ? 720 : 630);
    });

    test(`with a height from the page, it is that height everywhere (${width} px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      for (const [style, height] of [["height:600px", 600], ["height:420px", 420], ["position:absolute;inset:0", 900], ["max-height:500px", 500]] as const) {
        await openPage(page, `<archie-viewer ${PUBLISHED} style="${style}"></archie-viewer>`, { at: `h${height}.html` });
        await expect(viewer(page).locator("a.card")).toHaveCount(6);
        await expect.poll(async () => (await box(page)).height).toBe(height);
        await set(page, "target", "#/screenshots");
        await expect(viewer(page).locator(".narrative")).toBeVisible();
        const end = await viewer(page).locator(".narrative").evaluate((n) => n.getBoundingClientRect().bottom);
        const top = await viewer(page).evaluate((n) => n.getBoundingClientRect().top);
        if (style !== "max-height:500px") expect(Math.round(end - top)).toBe(height);
      }
    });
  }

  test("a narrow element in a wide window has the layout of a phone", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPage(page, `<div style="width:380px"><archie-viewer ${PUBLISHED} target="#/screenshots"></archie-viewer></div>`);
    await expect(viewer(page).locator(".narrative.stacked")).toBeVisible();
    expect(await page.evaluate(() => {
      const el = document.querySelector("archie-viewer")!, right = el.getBoundingClientRect().right;
      const shown = [...el.shadowRoot!.querySelectorAll<HTMLElement>(".narrative, .topbar, .open-note")];
      return shown.filter((n) => n.getBoundingClientRect().right > right + 1).map((n) => n.className);
    })).toEqual([]);
  });

  test("in a frame it tells the page around how tall a list is, and is silent about a picture", async ({ page }) => {
    await openPage(page, `<iframe src="/viewer/inner.html" style="width:800px;height:300px"></iframe>
      <script>window.heights = []; addEventListener("message", (e) => { if (e.data.type === "archie-embed:height") { heights.push(e.data); document.querySelector("iframe").style.height = e.data.height + "px"; } });</script>`);
    // The frame's own page is made by the same routes: add it, and load the frame again.
    await page.route("**/inner.html", (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><body style="margin:0"><archie-viewer id="one" ${PUBLISHED}></archie-viewer><script type="module" src="/viewer/element/archie-viewer.js"></script>` }));
    await page.evaluate(() => { document.querySelector("iframe")!.src += ""; });
    const inner = page.frameLocator("iframe").locator("archie-viewer");
    await expect(inner.locator("a.card")).toHaveCount(6);
    const heights = () => page.evaluate(() => (window as unknown as { heights: { id: string; height: number }[] }).heights);
    await expect.poll(async () => (await heights()).at(-1)?.height ?? 0).toBeGreaterThan(600);
    await expect.poll(async () => (await heights()).at(-1)!.height - await inner.evaluate((el) => (el as HTMLElement).offsetHeight)).toBe(0);
    expect((await heights()).at(-1)).toMatchObject({ type: "archie-embed:height", id: "one" });
    await page.waitForTimeout(500);
    const before = (await heights()).length;
    await inner.evaluate((el) => el.setAttribute("target", "#/screenshots"));
    await expect(inner.locator(".narrative")).toBeVisible();
    await page.waitForTimeout(500);
    expect((await heights()).length).toBe(before);
  });
});

test.describe("the page and the element leave each other alone", () => {
  const HOSTILE = `<style>
    html { font-size: 62.5%; } * { font-family: "Comic Sans MS", cursive; color: red; }
    body { background: #111; color: #cde; font: italic 30px/3 serif; letter-spacing: .3em; word-spacing: 1em; text-align: right; text-transform: uppercase; text-indent: 3em; direction: rtl; white-space: pre; cursor: wait; visibility: visible; }
    :root { --accent: red; --space-4: 90px; --surface-paper: #000; --font-ui: cursive; --text-lede: 60px; }
    button, a, input, p, h1, ul, li, div, .card, .shell, .reader, .open-note { all: unset !important; display: none !important; }
    .wrap, .fill { background: red !important; }
  </style>`;
  /** What the parts of the reader look like. */
  const look = (page: Page) => page.evaluate(() => {
    const root = document.querySelector("archie-viewer")!.shadowRoot!;
    return [".narrative", ".topbar a", ".tools button", ".narrative article, .narrative li", ".choice button", ".notes-list button", ".open-note", ".legend button"].map((s) => {
      const n = root.querySelector(s);
      if (!n) return s;
      const c = getComputedStyle(n), { width, height } = n.getBoundingClientRect();
      return [s, Math.round(width), Math.round(height), c.color, c.backgroundColor, c.font, c.letterSpacing, c.wordSpacing, c.textAlign, c.textTransform, c.textIndent, c.direction, c.whiteSpace, c.cursor, c.padding];
    });
  });

  for (const address of ["#/screenshots", "#/voynich/o/ex-voynich.o1", "#/voynich", "#/"]) {
    test(`a page with rough styles changes nothing in it (${address})`, async ({ page }) => {
      const frame = `<archie-viewer ${PUBLISHED} target="${address}" style="display:block;position:absolute;left:0;top:0;width:900px;height:700px"></archie-viewer>`;
      const shown = viewer(page).locator(".narrative, .reader, .object, a.card").first();
      await openPage(page, frame);
      await expect(shown).toBeVisible();
      await page.waitForLoadState("networkidle");
      const plain = await look(page);
      const picture = await viewer(page).locator(".topbar, .gallery header, .gallery").first().screenshot();
      await openPage(page, frame, { head: HOSTILE, at: "hostile.html" });
      await expect(shown).toBeVisible();
      await page.waitForLoadState("networkidle");
      await expect.poll(() => look(page)).toEqual(plain);
      if (address !== "#/") expect((await viewer(page).locator(".topbar").first().screenshot()).equals(picture)).toBe(true);
    });
  }

  test("nothing of it reaches the page", async ({ page }) => {
    const styles = () => page.evaluate(() => {
      const of = (n: Element) => { const c = getComputedStyle(n); return [...c].map((p) => `${p}:${c.getPropertyValue(p)}`).filter((p) => !/^(height|width|block-size|inline-size|perspective-origin|transform-origin)/.test(p)).join(); };
      return { button: of(document.querySelector("#b")!), link: of(document.querySelector("#a")!), root: of(document.documentElement), sheets: document.styleSheets.length + document.adoptedStyleSheets.length, head: document.head.innerHTML };
    });
    await openPage(page, `<button id="b" class="soft-btn">b</button><a id="a" class="text-link card" href="#x">a</a><div id="here"></div>`);
    const before = await styles();
    await page.evaluate((attribute) => { document.querySelector("#here")!.innerHTML = `<archie-viewer ${attribute} target="#/screenshots"></archie-viewer>`; }, PUBLISHED);
    await expect(viewer(page).locator(".openseadragon-canvas").first()).toBeVisible();
    expect(await styles()).toEqual(before);
  });

  test("the page keeps its own keys until the visitor uses the element", async ({ page }) => {
    await openPage(page, `<input id="mine"><archie-viewer ${PUBLISHED} target="#/screenshots"></archie-viewer>`);
    await expect(viewer(page).locator(".narrative")).toBeVisible();
    await page.locator("#mine").press("/");
    await expect(page.locator("#mine")).toHaveValue("/");
    await page.locator("#mine").evaluate((n) => n.blur());
    await page.keyboard.press("/");
    await expect(viewer(page).locator(".finder")).toHaveCount(0);
    await viewer(page).locator(".bar-title").click();
    await page.keyboard.press("/");
    await expect(viewer(page).locator(".finder")).toBeVisible();
    // A dialog in a shadow root: the focus goes in, stays in, and comes back.
    await expect(viewer(page).getByRole("combobox").or(viewer(page).getByLabel("Search notes and tags"))).toBeFocused();
    await page.keyboard.type("s/");
    await expect(viewer(page).getByLabel("Search notes and tags")).toHaveValue("s/");
    for (let i = 0; i < 12; i++) await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.querySelector("archie-viewer")!.shadowRoot!.activeElement?.closest(".finder"))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(viewer(page).locator(".finder")).toHaveCount(0);
    await viewer(page).locator(".cite-trigger").focus();
    await page.keyboard.press("Enter");
    await expect(viewer(page).getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(viewer(page).locator(".cite-trigger")).toBeFocused();
  });

  test("three on one page: each its own library, place and layout", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const log = await openPage(page, `<archie-viewer id="a" ${PUBLISHED}></archie-viewer>
      <div style="width:380px"><archie-viewer id="b" ${PUBLISHED} target="#/screenshots" style="height:700px"></archie-viewer></div>
      <archie-viewer id="c" src="/viewer/nowhere/"></archie-viewer>`);
    const [a, b, c] = ["#a", "#b", "#c"].map((id) => page.locator(id)) as [ReturnType<Page["locator"]>, ReturnType<Page["locator"]>, ReturnType<Page["locator"]>];
    await expect(a.locator("a.card")).toHaveCount(6);
    await expect(b.locator(".narrative.stacked")).toBeVisible();
    await expect(c.getByRole("alert")).toBeVisible();
    await a.locator("a.card", { hasText: "Archie, Annotated" }).click();
    await expect(a.locator(".narrative:not(.stacked)")).toBeVisible();
    await b.locator(".panes .canvas-nav button").last().click();
    await expect(b.locator(".canvas-nav").first()).toContainText("2 of 16");
    await expect(a.locator(".canvas-nav").first()).toContainText("1 of 16");
    await page.keyboard.press("/");
    await expect(b.locator(".finder")).toBeVisible();
    await expect(a.locator(".finder")).toHaveCount(0);
    await b.evaluate((n) => n.remove());
    await a.getByRole("link", { name: "Archie Library" }).click();
    await expect(a.locator("a.card")).toHaveCount(6);
    expect(log.errors).toEqual([]);
  });
});

test("a page can give the element another ground", async ({ page }) => {
  await openPage(page, `<archie-viewer ${PUBLISHED} style="display:block;height:600px;background:rgb(255, 255, 255)"></archie-viewer>`);
  const ground = async () => (await page.screenshot({ clip: { x: 12, y: 590, width: 1, height: 1 } })).toString("base64");
  await expect(viewer(page).locator("a.card").first()).toBeVisible();
  const own = await ground();
  await page.evaluate(() => { document.querySelector("archie-viewer")!.style.background = "rgb(200, 220, 255)"; });
  expect(await ground()).not.toBe(own);
  await set(page, "target", "#/voynich");
  await expect(viewer(page).locator(".object").first()).toBeVisible();
  const items = await ground();
  await page.evaluate(() => { document.querySelector("archie-viewer")!.style.background = "rgb(255, 255, 255)"; });
  expect(await ground()).not.toBe(items);
});

test.describe("where a page or a browser is strict", () => {
  test("script-src and style-src 'self': no eval, and no style that is written in the page", async ({ page }) => {
    const log = await openPage(page, `<archie-viewer ${PUBLISHED} target="#/screenshots"></archie-viewer>`,
      { policy: "default-src 'self'; script-src 'self'; style-src 'self'; img-src * data: blob:; media-src * data: blob:; connect-src *" });
    await expect.poll(() => canvasInk(page)).toBeGreaterThan(50);
    await viewer(page).getByRole("button", { name: /^Notes/ }).click();
    await set(page, "target", "#/voynich");
    await expect(viewer(page).locator(".object")).toHaveCount(12);
    expect(await viewer(page).locator(".object").first().evaluate((n) => getComputedStyle(n).cursor)).toBe("pointer");
    await page.waitForTimeout(500);
    expect(log.errors).toEqual([]); // a recording has one of its own: the next test
  });

  test("the drawing of a recording's sound has its styles there too", async ({ page }) => {
    const log = await openContracts(page, { policy: "default-src 'self'; script-src 'self'; style-src 'self'; img-src * data: blob:; media-src * data: blob:; connect-src * data:" });
    await go(page, "#/contracts/o/audio");
    await expect(viewer(page).locator(".waveform canvas").first()).toBeAttached();
    await expect(viewer(page).locator(".waveform .scroll")).toHaveCSS("position", "relative");
    expect(await viewer(page).locator(".waveform .cursor").evaluate((n) => getComputedStyle(n).position)).toBe("absolute");
    expect(new Set(log.errors).size, "wavesurfer tries its own <style> once").toBe(1);
  });

  test("the one file opens from file://, with the library inside the page and nothing from the network", async ({ page }) => {
    const dir = await mkdtemp(join(tmpdir(), "archie-element-"));
    try {
      const libraryBytes = await publishedZip((path) => !/^(voynich|geo|language|sampler)/.test(path));
      // What Studio exports, with this element in it.
      await writeFile(join(dir, "export.html"), buildSingleFileHtml({ bundle: await wholeReader(), fonts: await inlineFonts(), libraryBytes }));
      const errors: string[] = [], remote: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("request", (r) => { if (/^(http|file)/.test(r.url())) remote.push(r.url()); });
      await page.goto(pathToFileURL(join(dir, "export.html")).href);
      await viewer(page).locator("a.card", { hasText: "Archie, Annotated" }).click();
      await expect.poll(() => canvasInk(page)).toBeGreaterThan(50);
      expect(await page.evaluate(() => [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replaceAll('"', "")))).toEqual(expect.arrayContaining(["Archie UI", "Archie Heading", "Archie Text"]));
      expect(errors).toEqual([]);
      expect(remote.filter((url) => url !== pathToFileURL(join(dir, "export.html")).href)).toEqual([]); // Firefox does not tell of the file itself
      await expect(page.getByText("Opening the library…")).toHaveCount(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the one file opens the place that its address names, follows the visitor, and offers no link to a disk", async ({ page }) => {
    const dir = await mkdtemp(join(tmpdir(), "archie-element-"));
    try {
      const libraryBytes = await publishedZip((path) => !/^(voynich|geo|language|sampler)/.test(path));
      await writeFile(join(dir, "export.html"), buildSingleFileHtml({ bundle: await wholeReader(), fonts: await inlineFonts(), libraryBytes }));
      const file = pathToFileURL(join(dir, "export.html")).href;
      await page.goto(`${file}#/screenshots/items`);
      await expect(viewer(page).locator(".object").first()).toBeVisible();
      await viewer(page).locator(".object").first().click();
      await expect(page).toHaveURL(/#\/screenshots\/o\//);
      await expect(page).toHaveTitle(/Archie, Annotated/);
      await viewer(page).getByRole("button", { name: /^Share/ }).click();
      await expect(viewer(page).getByRole("dialog").getByRole("button", { name: "Copy citation" })).toBeVisible();
      await expect(viewer(page).getByRole("dialog")).not.toContainText("file:");
      await expect(viewer(page).getByRole("dialog")).toContainText("To pass this on, send the file itself.");
      await expect(viewer(page).getByRole("dialog").getByRole("button", { name: "Copy link" })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await page.goBack();
      await expect(page).toHaveURL(`${file}#/screenshots/items`);
      await expect(viewer(page).locator(".object").first()).toBeVisible();
      await page.reload();
      await expect(viewer(page).locator(".object").first()).toBeVisible();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the one file says that it opens, that a download cut it off, and that its library is damaged", async ({ page }) => {
    const dir = await mkdtemp(join(tmpdir(), "archie-element-"));
    try {
      const libraryBytes = await publishedZip((path) => !/^(voynich|geo|language|sampler)/.test(path));
      const of = async (bytes: Uint8Array) => buildSingleFileHtml({ bundle: await wholeReader(), fonts: await inlineFonts(), libraryBytes: bytes });
      const open = async (html: string) => {
        await writeFile(join(dir, "export.html"), html);
        await page.goto(pathToFileURL(join(dir, "export.html")).href);
      };
      const whole = await of(libraryBytes);
      const status = page.locator('p[role="status"]:not(.told)'); // of the file itself, and not of the reader in it
      const library = whole.indexOf('type="application/vnd.archie.library+base64"');
      for (const [where, at] of [["the library", library + 1000], ["the reader", whole.lastIndexOf("</script>", whole.lastIndexOf("</script>") - 1) - 1000], ["the last script", whole.lastIndexOf("</script>") - 1]] as const) {
        await open(whole.slice(0, at));
        await expect(status, `cut in ${where}`).toHaveText("This file is not complete. Get it again from where it came from.");
        await expect(viewer(page)).toHaveCount(0); // it would ask for a file
      }
      // What it shows from the first moment until the library is there.
      await page.addInitScript(() => {
        const said = (window as unknown as { said: string[] }).said = [] as string[];
        const look = () => {
          const reader = document.querySelector("archie-viewer")?.shadowRoot;
          const now = reader?.querySelector("a.card") ? "gallery" : /open a library/i.test(reader?.textContent ?? "") ? "asks for a file" : document.querySelector('p[role="status"]')?.textContent;
          if (now && said.at(-1) !== now) said.push(now);
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      });
      await open(whole);
      await expect(viewer(page).locator("a.card").first()).toBeVisible();
      await expect.poll(() => page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual(["Opening the library…", "gallery"]);
      await expect(status).toHaveCount(0);

      await open(await of(libraryBytes.slice(0, libraryBytes.length / 2))); // a whole page, with half a library in it
      await expect(viewer(page).getByRole("button", { name: /open a library/i })).toBeVisible();
      await expect(viewer(page).getByRole("alert")).toBeVisible();
      await expect(status).toHaveCount(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
