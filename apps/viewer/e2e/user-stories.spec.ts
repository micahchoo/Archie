import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CANVAS, HALO, canvasInk, goOffline, inkOf, mountEmbed, openPaintedNote, screenshotNotes, SINGLE_BUNDLE } from "./offline.js";
import { withRecording } from "./media-fixtures.js";

const SAVED_ARCHIVE = fileURLToPath(new URL("../libraries/archie-library.archie.zip", import.meta.url));

/** Serve the real JSON at `pattern` with `mutate` applied to it. */
async function patchJson(page: Page, pattern: string | RegExp, mutate: (json: any, url: string) => void) {
  await page.route(pattern, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    mutate(json, route.request().url());
    await route.fulfill({ response, json });
  });
}

/** Open the committed library archive in a mounted embed. The page fetches the bytes: passing 19 MB
 *  through `evaluate` serialises it as a number array, which ran the worker out of heap. */
async function openSavedArchive(page: Page, viewer: Locator) {
  await page.route("**/saved.archie.zip", (route) => route.fulfill({ path: SAVED_ARCHIVE, contentType: "application/zip" }));
  await viewer.evaluate(async (el) => {
    const blob = await (await fetch("saved.archie.zip")).blob();
    await (el as HTMLElement & { openFile(file: File): Promise<void> }).openFile(new File([blob], "saved.archie.zip"));
  });
}

test.describe("focused user-story baseline", () => {
  test("VIEW-003: unlisted exhibits stay out of cards/wall but direct URL remains reachable", async ({ page }) => {
    await goOffline(page);
    await patchJson(page, /\/published\/exhibits\.json(?:\?.*)?$/, (json) => { json.exhibits[0].unlisted = true; });
    await page.goto("./");
    await expect(page.locator("a.card").first()).toBeVisible();
    await expect(page.locator('a.card[href*="screenshots"]')).toHaveCount(0);
    await page.locator(".views button", { hasText: "All images" }).click();
    await expect(page.locator('a.tile[href*="screenshots"]')).toHaveCount(0);
    await page.goto("./#/screenshots");
    await expect(page.locator("h1").first()).toContainText("Archie, Annotated");
  });

  test("VIEW-005: leaving an exhibit returns to the gallery", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/voynich/o/ex-voynich.o1");
    await expect(page.locator("button.frame").first()).toBeVisible();
    const overview = page.locator(".topbar button.crumb-link");
    await expect(overview).toBeVisible();
    await overview.click();
    await expect(page.locator("button.object").first()).toBeVisible();
    const gallery = page.locator('nav[aria-label="Breadcrumb"] a[href$="#/"]');
    await expect(gallery).toBeVisible();
    await gallery.click();
    await expect(page.locator("a.card").first()).toBeVisible();
  });

  test("VIEW-008: an unknown object falls back to the exhibit with an explanatory notice", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/voynich/o/no-such-object");
    await expect(page.locator("h1")).toContainText("The Whole Manuscript");
    await expect(page.locator(".notice")).toContainText(/item isn’t in this exhibit/i);
    await expect(page).toHaveURL(/#\/voynich$/);
  });

  test("VIEW-011: a temporal note URL seeks the real AV player and stays paused", async ({ page }) => {
    await goOffline(page);
    await withRecording(page);
    await page.goto("./#/voynich/a/000000001F81TR8PT6F3DP2W59?t=120,160");
    const audio = page.locator("audio");
    await expect(audio).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => audio.evaluate((el) => (el as HTMLMediaElement).readyState)).toBeGreaterThan(0);
    await expect.poll(() => audio.evaluate((el) => (el as HTMLMediaElement).currentTime), { timeout: 30_000 }).toBeCloseTo(120, 0);
    await expect(audio).toHaveJSProperty("paused", true);
  });

  test("VIEW-053: a long library summary expands and collapses on a small screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await goOffline(page);
    await patchJson(page, /\/published\/exhibits\.json(?:\?.*)?$/, (json) => { json.library.summary = "A long library summary. ".repeat(30); });
    await page.goto("./");
    const toggle = page.locator("button.summary-toggle");
    await expect(toggle).toHaveText("Read more");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveText("Show less");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    await expect(toggle).toHaveText("Read more");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  test("VIEW-054: object-grid density persists after reload", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/voynich");
    const comfortable = page.locator('.density[aria-label="Grid density"] button', { hasText: "Comfortable" });
    await expect(comfortable).toBeVisible();
    // Only the exhibit's own credit is on this screen, so it is not labelled with a level (Archie-36e6).
    await expect(page.locator(".credit .line").first()).toBeVisible();
    await expect(page.locator(".credit .lvl")).toHaveCount(0);
    await page.getByText("About this exhibit", { exact: true }).click();
    await expect(page.locator(".facts dt").first()).toBeVisible();
    await comfortable.click();
    await expect(comfortable).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(page.locator('.density[aria-label="Grid density"] button', { hasText: "Comfortable" })).toHaveAttribute("aria-pressed", "true");
  });

  test("VIEW-069: image-wall density persists and controls disappear during search", async ({ page }) => {
    await goOffline(page);
    await page.goto("./");
    await page.locator('.views button', { hasText: "All images" }).click();
    const comfortable = page.locator('.density[aria-label="Grid density"] button', { hasText: "Comfortable" });
    // The wall opens compact: its job is to show everything at once (V20).
    const chosen = page.locator('.density[aria-label="Grid density"] button.on');
    await expect(chosen).toHaveText("Compact");
    await expect(chosen).toHaveAttribute("aria-pressed", "true");
    await comfortable.click();
    await expect(comfortable).toHaveAttribute("aria-pressed", "true");
    await page.locator("input.search").fill("ros");
    await expect(page.locator('.density[aria-label="Grid density"]')).toHaveCount(0);
    await page.locator("input.search").fill("");
    await page.reload();
    await page.locator('.views button', { hasText: "All images" }).click();
    await expect(page.locator('.density[aria-label="Grid density"] button', { hasText: "Comfortable" })).toHaveAttribute("aria-pressed", "true");
  });

  test("VIEW-058: keyboard arrows step the open item", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/voynich");
    await page.locator("button.object").first().click();
    const pos = page.locator(".panel-title .cn-pos");
    await expect(pos).toHaveText("Item 1 of 12");
    await page.keyboard.press("ArrowRight");
    await expect(pos).toHaveText("Item 2 of 12");
    await page.keyboard.press("ArrowLeft");
    await expect(pos).toHaveText("Item 1 of 12");
  });

  test("VIEW-073: an exhibit with no objects gives a readable empty state", async ({ page }) => {
    await goOffline(page);
    await patchJson(page, /\/published\/sampler\/manifest\.json(?:\?.*)?$/, (json) => { json.items = []; });
    await page.goto("./#/sampler");
    await expect(page.locator(".empty")).toContainText("Nothing in this exhibit yet");
  });

  test("VIEW-022: a broken AV source shows a readable error and keeps navigation", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/voynich/o/ex-voynich.o12");
    await expect(page.getByRole("alert")).toContainText(/couldn.t be loaded/i, { timeout: 30_000 });
    await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link").first().click();
    await expect(page.locator("a.card").first()).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("alert")).toBeVisible({ timeout: 30_000 });
  });

  for (const width of [390, 700, 1280]) test(`VIEW-040: delayed published data shows opening state before the gallery, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await goOffline(page);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(/\/published\/exhibits\.json(?:\?.*)?$/, async (route) => { await held; await route.continue(); });
    const nav = page.goto("./");
    const where = async (what: string) => page.locator(what).filter({ visible: true }).first().boundingBox();
    let before: unknown[] = [];
    try {
      const line = page.getByText("Opening the library…").filter({ visible: true });
      await expect(line).toBeInViewport();
      await expect(line).toHaveCount(1);
      await expect(page.locator("input.search")).toBeHidden(); // nothing that does not work yet
      await page.evaluate(() => document.fonts.ready);
      before = [await where("h1"), await where("a.card")];
    } finally {
      release();
    }
    await nav;
    await expect(page.locator("input.search")).toBeVisible();
    // What a visitor sees is a drawn frame. "Read more" comes in the same frame as the gallery, but a moment after it.
    await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
    expect([await where("h1"), await where("a.card")], "the title and the cards moved").toEqual(before);
  });

  test("VIEW-041: malformed published data shows an actionable error state", async ({ page }) => {
    await goOffline(page);
    await page.route(/\/published\/exhibits\.json(?:\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{malformed" }));
    await page.goto("./");
    const said = page.getByRole("alert");
    await expect(said).toContainText(/data couldn.t be read/i, { timeout: 30_000 });
    await page.unroute(/\/published\/exhibits\.json(?:\?.*)?$/);
    await said.getByRole("button", { name: "Reload" }).click();
    await expect(page.locator("input.search")).toBeVisible();
  });

  test("VIEW-025: selecting a second AV narrative section seeks its authored start", async ({ page }) => {
    await goOffline(page);
    await withRecording(page);
    await patchJson(page, /\/published\/sampler\/manifest\.json(?:\?.*)?$/, (json) => {
      const base = "https://micahchoo.github.io/Archie/viewer/published/sampler/";
      const canvas = `${base}canvas/ex-sampler.sa1`;
      json.structures = [0, 1].map((n) => ({
        id: `${base}range/av-${n + 1}`, type: "Range", label: { none: [`Audio section ${n + 1}`] },
        summary: { none: [`Audio section ${n + 1} prose`] },
        items: [{ id: canvas, type: "Canvas" }],
        start: { id: `${canvas}#t=${n ? "45,80" : "0,30"}`, type: "Canvas" },
      }));
    });
    await page.goto("./#/sampler");
    await expect(page.locator(".panes .cn-pos")).toHaveText("Section 1 of 2");
    await expect(page.locator("audio")).toBeVisible();
    await page.locator(".panes .cn-step").last().click();
    await expect(page.locator(".panes .cn-pos")).toHaveText("Section 2 of 2");
    await expect.poll(() => page.locator("audio").evaluate((el) => (el as HTMLMediaElement).currentTime), { timeout: 30_000 }).toBeCloseTo(45, 0);
    await page.locator(".panes .cn-step").first().click();
    await expect(page.locator(".panes .cn-pos")).toHaveText("Section 1 of 2");
    await expect.poll(() => page.locator("audio").evaluate((el) => (el as HTMLMediaElement).currentTime), { timeout: 30_000 }).toBeCloseTo(0, 0);
    await expect(page.locator("audio")).toHaveJSProperty("paused", true);
  });

  test("VIEW-051: a host iframe receives embed height messages", async ({ page, baseURL }) => {
    const bundle = readFileSync(SINGLE_BUNDLE, "utf8");
    await goOffline(page);
    await page.route("/test-archie-viewer.js", route => route.fulfill({ contentType: "text/javascript", body: bundle }));
    await page.goto("./");
    const viewerBase = new URL("/viewer/", baseURL).toString();
    await page.evaluate((src) => {
      document.body.innerHTML = `<iframe id="host" title="Archie embed" srcdoc="<!doctype html><base href='${src}'><archie-viewer src='/viewer/published/'></archie-viewer><script src='/test-archie-viewer.js'><\/script>"></iframe>`;
      (window as Window & { heights?: unknown[] }).heights = [];
      window.addEventListener("message", event => {
        if (event.data?.type === "archie-embed:height") (window as unknown as Window & { heights: unknown[] }).heights.push(event.data);
      });
    }, viewerBase);
    const frame = page.locator("iframe#host");
    await expect(frame).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as Window & { heights?: unknown[] }).heights?.length ?? 0), { timeout: 30_000 }).toBeGreaterThan(0);
    const first = await page.evaluate(() => (window as unknown as Window & { heights?: { height: number }[] }).heights?.[0]?.height ?? 0);
    expect(first).toBeGreaterThan(0);
  });

  test("VIEW-052: an embed exposes keyboard reachable gallery, object, and back controls", async ({ page }) => {
    const viewer = await mountEmbed(page);
    await viewer.evaluate((el) => el.setAttribute("src", "/viewer/published/"));
    const card = viewer.locator("button[data-slug='screenshots']");
    await expect(card).toBeVisible({ timeout: 30_000 });
    await card.focus();
    await expect(card).toBeFocused();
    await page.keyboard.press("Enter");
    // An exhibit with sections opens on its narrative (ADR-0016). The grid is one keyboard step behind it.
    const allItems = viewer.getByRole("button", { name: "All items" });
    await expect(allItems).toBeVisible({ timeout: 30_000 });
    await allItems.focus();
    await expect(allItems).toBeFocused();
    await page.keyboard.press("Enter");
    const object = viewer.locator("button[data-obj]").first();
    await object.focus();
    await expect(object).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(viewer.locator(".reader")).toBeVisible({ timeout: 30_000 });
    const back = viewer.locator(".topbar [data-act='back'], .topbar .crumb-link").first();
    await back.focus();
    await expect(back).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(viewer.locator("button[data-obj]").first()).toBeVisible({ timeout: 30_000 });
  });

  test("VIEW-010: a spatial note arrival paints the canvas and its target marker", async ({ page, baseURL }) => {
    const notes = await screenshotNotes(baseURL!);
    const note = notes.find(item => item.halo);
    expect(note).toBeTruthy();
    await goOffline(page);

    /** The canvas once it is painted and holds still, and shows none of the `stale` pictures. A new address
     *  leaves the old picture up until the canvas remounts, so "holds still" alone could be the old view. */
    const settled = async (what: string, ...stale: Buffer[]): Promise<Buffer> => {
      const canvas = page.locator(CANVAS).first();
      let shots: Buffer[] = [];
      await expect.poll(async () => {
        if ((await canvasInk(page)) <= 50) { shots = []; return false; }
        shots = [...shots, await canvas.screenshot()].slice(-3);
        const [first] = shots;
        return shots.length === 3 && shots.every((s) => s.equals(first!)) && !stale.some((s) => s.equals(first!));
      }, { timeout: 30_000, intervals: [100], message: `the canvas never settled on ${what}` }).toBe(true);
      return shots[0]!;
    };
    const goTo = (hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
    const address = `/screenshots/a/${note!.ulid}`;

    await openPaintedNote(page, note!.ulid);
    await expect(page.locator(HALO)).toHaveCount(1);
    const wholeNote = await settled("the note");

    await goTo(`${address}?xywh=pixel:20,20,80,80`);
    const region = await settled("the region in the address", wholeNote);
    await expect(page.locator(HALO)).toHaveCount(1);

    // The same address gives the same view, wherever the reader came from. A different NOTE in between, not
    // this note's plain address: the narrative drops `?xywh` from the address once it has arrived, so that
    // address is already the current one and going to it changes nothing.
    const elsewhere = notes.find((item) => item.halo && item.ulid !== note!.ulid)!;
    await goTo(`/screenshots/a/${elsewhere.ulid}`);
    await settled("another note", region);
    await goTo(`${address}?xywh=pixel:20,20,80,80`);
    await expect.poll(async () => (await page.locator(CANVAS).first().screenshot()).equals(region), {
      timeout: 30_000, message: "the second visit to the region did not give the first visit's view",
    }).toBe(true);
    await expect(page.locator(HALO)).toHaveCount(1);

    // Leaving for another section and coming back shows the section's own view, not the region.
    await page.getByRole("button", { name: "Sections", exact: true }).click();
    const sections = page.locator(".sections h2 button");
    await expect(sections).toHaveCount(21);
    const read = async (i: number) => {
      await sections.nth(i).click();
      await expect(sections.nth(i)).toHaveAttribute("aria-current", "true");
    };
    await read(1);
    const other = await settled("the second section", region);
    await read(0);
    await settled("the first section's own view", region, other);
  });

  test("VIEW-063: a saved archive keeps bundled media readable offline", async ({ page }) => {
    const viewer = await mountEmbed(page);
    const remote: string[] = [];
    page.on("request", request => { if (/^https?:\/\/(?!localhost|127\.0\.0\.1)/.test(request.url())) remote.push(request.url()); });
    await openSavedArchive(page, viewer);
    await viewer.evaluate((el) => el.setAttribute("offline", ""));
    await expect(viewer.locator(".intro h1")).toContainText("Archie Library", { timeout: 30_000 });
    await viewer.evaluate((el) => el.setAttribute("target", "#/screenshots/o/o1"));
    await expect(viewer.locator(".reader")).toBeVisible({ timeout: 30_000 });
    // Painted, not only mounted: this is what "readable" means, and it gives a remote request time to happen.
    await expect.poll(() => inkOf(viewer.locator(".reader canvas")), { timeout: 30_000, message: "the bundled image never painted" })
      .toBeGreaterThan(50);
    expect(remote).toEqual([]);
  });
});
