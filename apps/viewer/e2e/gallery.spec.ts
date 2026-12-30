import { test, expect, type Locator, type Page } from "@playwright/test";
import { publishedZip } from "./element.js";
import { goOffline } from "./offline.js";

// A test can end while a stand-in still asks the server, as in missing-part.spec.ts.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

// Archie-a897 / UX-AUDIT-viewer-browse V6/V7/V20/V21 — the gallery inherits Studio's LibraryHome
// decisions: search spans exhibits AND images, covers resolve, the wall opens dense.

test.describe("the gallery", () => {
  test.beforeEach(async ({ page }) => {
    await goOffline(page);
    await page.goto("./");
    await expect(page.locator("a.card").first()).toBeVisible();
  });

  test("a tree-relative cover resolves against the published tree (V7)", async ({ page }) => {
    // The audit first read this as "the exhibit declares no cover". It doesn't: the cover WAS
    // declared and on disk, and the src was a tree-relative ref ("screenshots/assets/...") emitted
    // into a page served from a different depth, so it 404'd. `publishedAssetUrl` anchors it.
    //
    // The seed's `screenshots` exhibit is the only one with a LOCAL cover — every other sample points
    // at a remote IIIF service — so it is both the regression case and the one cover this offline
    // suite can prove actually decodes.
    const srcs = await page.locator("img.cover").evaluateAll((els) =>
      els.map((e) => (e as HTMLImageElement).getAttribute("src") ?? ""),
    );
    expect(srcs.length).toBeGreaterThan(0);

    // No src may be a bare tree-relative ref — that is the bug's exact signature.
    for (const s of srcs) {
      expect(s, `cover src must be absolute or root-anchored, got ${s}`).toMatch(/^([a-z][a-z0-9+.-]*:|\/\/|\/)/i);
    }

    const local = srcs.find((s) => s.includes("/published/"));
    expect(local, "the seed's local cover should be anchored under /published/").toBeTruthy();

    // Anchored is not the same as loading — assert the bytes actually decoded.
    await expect.poll(() => page.locator(`img.cover[src="${local}"]`).evaluate(
      (e) => (e as HTMLImageElement).complete && (e as HTMLImageElement).naturalWidth > 0,
    ), { message: `${local} did not decode` }).toBe(true);
  });

  test("a long title in the place of a cover that did not load does not move the cards below", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const title = page.locator(".cover-fallback").first(); // no remote cover loads here
    await title.evaluate((n) => { n.textContent = "The Rosettes, with all that was written about it by the people who kept it. ".repeat(8); });
    for (const size of await page.locator(".cover").evaluateAll((all) => all.map((n) => n.clientWidth / n.clientHeight))) expect(size).toBeCloseTo(4 / 3, 1);
  });

  test("search reaches items as well as exhibits (V6)", async ({ page }) => {
    // Before the fix the lens was an either/or toggle, so a title search could not see images at all.
    // Searching shows BOTH groups, each with its own count, and hides the lens while it does.
    await page.locator("input.search").fill("ros");
    const heads = page.locator("h2.group-head");
    await expect(heads.nth(0)).toHaveText(/^Exhibits \(\d+\)$/);
    await expect(heads.nth(1)).toHaveText(/^Items \(\d+\)$/);

    // A term in the seed that matches on both sides, so this fails if either half stops being searched.
    await expect(heads.nth(0)).not.toHaveText("Exhibits (0)");
    await expect(heads.nth(1)).not.toHaveText("Items (0)");
  });

  test("a search that finds only items starts with them", async ({ page }) => {
    await page.locator("input.search").fill("f67r");
    await expect(page.locator("h2.group-head").first()).toHaveText(/^Items \(\d+\)$/);
    await expect(page.locator(".results .empty")).toHaveCount(0);
    await page.locator("input.search").fill("zeppelin");
    await expect(page.locator(".results")).toHaveText("No “zeppelin” in the titles, details, credits, notes, sections and readings of this library.");
  });
});

test.describe("the search of the whole library", () => {
  const search = (page: Page) => page.getByRole("searchbox", { name: "Search exhibits, items and notes" });
  const SEARCH = /\/search\.json/;
  test.beforeEach(({ page }) => goOffline(page));

  test("a word of a note finds it and opens it, and Back returns to the row", async ({ page }) => {
    const asked: string[] = [];
    page.on("request", (r) => { if (SEARCH.test(r.url())) asked.push(r.url()); });
    const { items } = await (await page.request.get("./published/search.json")).json() as { items: { exhibitSlug: string; notes?: { id: string; text: string }[] }[] };
    const slug = "screenshots", note = items.find((i) => i.exhibitSlug === slug && i.notes)!.notes![0]!;
    await page.goto("./");
    await expect(page.locator("a.card").first()).toBeVisible();
    expect(asked).toEqual([]);
    const words = `"${note.text.split(" ").slice(0, 6).join(" ")}"`;
    await search(page).fill(words);
    const row = page.locator("a.found-note").first();
    await expect(row).toContainText(note.text.split(" ")[1]!);
    await row.click();
    await expect(page).toHaveURL(new RegExp(`#/${slug}/a/${note.id}`));
    await expect(page.locator(".note-body").filter({ hasText: note.text.split(" ").slice(0, 4).join(" ") }).first()).toBeVisible();
    await page.goBack();
    await expect(search(page)).toHaveValue(words);
    await expect(row).toBeFocused();
    expect(asked).toHaveLength(1);
  });

  test("a word of a narrative finds its section and opens it", async ({ page }) => {
    const { exhibits } = await (await page.request.get("./published/search.json")).json() as { exhibits: { slug: string; texts?: { sectionId?: string; title: string; text: string }[] }[] };
    const section = exhibits.find((e) => e.slug === "screenshots")!.texts![2]!;
    const words = `"${section.text.split(" ").slice(0, 7).join(" ")}"`;
    await page.goto("./");
    await search(page).fill(words);
    await page.getByRole("list", { name: "Sections that were found" }).getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`#/screenshots/s/${section.sectionId}$`));
    await expect(page.locator('.sections [aria-current="true"]')).toContainText(section.title);
    await page.goBack();
    await expect(search(page)).toHaveValue(words);
  });

  test("a site from before that says so, with a title that matches too", async ({ page }) => {
    await page.route(SEARCH, (route) => route.fulfill({ status: 404 }));
    await page.goto("./");
    await search(page).fill("f67r");
    await expect(page.locator("a.tile").first()).toBeVisible();
    await expect(page.getByText("Only titles were searched.")).toBeInViewport();
  });

  test("titles come at once, and a file that does not come is said and asked for again", async ({ page }) => {
    let answer: (() => void) | undefined;
    await page.route(SEARCH, async (route) => { await new Promise<void>((go) => { answer = go; }); await route.fulfill({ status: 503 }); });
    await page.goto("./");
    await search(page).fill("f67r");
    await expect(page.locator("a.tile").first()).toBeVisible();
    await expect(page.locator(".looking")).toHaveText("Looking in the notes…");
    await search(page).fill("zeppelin");
    await expect.poll(() => answer !== undefined).toBe(true);
    answer!();
    const failed = page.locator(".results").getByRole("alert");
    await expect(failed).toContainText("couldn’t be loaded");
    await expect(page.locator(".results .empty")).toHaveCount(0);
    await page.unroute(SEARCH);
    await failed.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator(".results .empty")).toHaveText("No “zeppelin” in the titles, details, credits, notes, sections and readings of this library.");
    await expect(failed).toHaveCount(0);
  });
});

// A library can hold many exhibits, with long descriptions and the same picture in several of them.
test.describe("a gallery of many exhibits", () => {
  const box = async (l: Locator) => (await l.boundingBox())!;

  test.beforeEach(async ({ page }) => {
    await goOffline(page);
    await page.setViewportSize({ width: 1000, height: 500 });
    await page.goto("./");
    await expect(page.locator("a.card").first()).toBeVisible();
    await expect(page.locator(".static-body")).toHaveCount(0); // the reader takes the place of the drawn page, and its cards are new
  });

  test("the search and view controls stay in reach at the end of the page", async ({ page }) => {
    const search = page.locator("input.search");
    await page.locator(".route").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(search).toBeInViewport({ ratio: 1 });

    // From there, another view starts at its first item, clear of the toolbar.
    await page.getByRole("button", { name: "All items" }).click();
    const tile = page.locator("a.tile").first();
    await expect(tile).toBeInViewport();
    const bar = await box(page.locator(".toolbar"));
    expect((await box(tile)).y).toBeGreaterThanOrEqual(bar.y + bar.height);

    // The field that is typed in does not move, and its results also start at the first one.
    await page.locator(".route").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    const before = await box(search);
    await search.fill("ros");
    await expect(page.locator("h2.group-head").first()).toBeInViewport({ ratio: 1 });
    expect(await box(search)).toEqual(before);
  });

  test("a card has at most two lines of description, and a row has one height", async ({ page }) => {
    const lines = await page.locator("a.card .desc").evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(el).lineHeight)));
    expect(lines.length).toBeGreaterThan(3);
    expect(Math.max(...lines)).toBeLessThan(2.1);
    // Both in one look: between two, a card can be drawn again.
    const [first, second] = await page.locator("a.card").evaluateAll((els) => els.slice(0, 2).map((el) => el.getBoundingClientRect().toJSON()));
    expect(second.y).toBe(first.y);
    expect(second.height).toBe(first.height);
  });

  test("an image names itself and its exhibit", async ({ page }) => {
    await page.locator("input.search").fill("rosettes");
    // The same picture is in several exhibits, and only the exhibit tells them apart.
    const tiles = page.locator("a.tile");
    await expect(tiles).toHaveCount(3);
    await expect(tiles.getByText("The Rosettes", { exact: true })).toHaveCount(1);
    await expect(tiles.getByText("Pages of the Voynich Manuscript", { exact: true })).toHaveCount(1);
  });

  test("a long file name is whole, and in the face of plain text", async ({ page }) => {
    const NAMES = ["scan_1013", "scan_1040"].map((n) => `${n}_final_edited_version_of_the_second_accession_box_12_folder_${n}`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route(/\/images\.json/, async (route) => {
      const response = await route.fetch();
      const index = await response.json();
      NAMES.forEach((title, i) => { index.images[i].title = title; });
      await route.fulfill({ response, json: index });
    });
    await page.reload();
    await page.getByRole("button", { name: "All items" }).click();
    for (const name of NAMES) {
      const label = page.getByText(name, { exact: true });
      expect(await label.evaluate((el) => {
        const text = document.createRange();
        text.selectNodeContents(el);
        const [words, tile] = [text.getBoundingClientRect(), el.closest("a")!.getBoundingClientRect()];
        return { cut: el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflow !== "visible", inside: words.right <= tile.right && words.bottom <= tile.bottom, face: getComputedStyle(el).fontFamily === getComputedStyle(document.body).fontFamily };
      })).toEqual({ cut: false, inside: true, face: true });
    }
  });

  test("Compact puts two items side by side on a phone, and Comfortable one", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // Both in one look, and again until it is so: a picture or a font that arrives between two looks moves the second.
    const sideBySide = (items: Locator, yes: boolean, name?: string) =>
      expect.poll(() => items.evaluateAll(([a, b]) => a!.getBoundingClientRect().y === b!.getBoundingClientRect().y), name).toBe(yes);
    const choose = (size: string) => page.getByRole("combobox", { name: "Grid density" }).selectOption(size);
    for (const items of ["a.card", "a.tile"]) {
      if (items === "a.tile") await page.getByRole("button", { name: "All items", exact: true }).click();
      await choose("compact");
      await sideBySide(page.locator(items), true, items);
      await choose("comfortable");
      await sideBySide(page.locator(items), false, items);
    }
    await page.goto("./#/voynich");
    await expect(page.locator(".object").first()).toBeVisible();
    await choose("compact");
    await sideBySide(page.locator(".object"), true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
});

// An exhibit can hold a whole folder of photographs. The bundled ones hold at most 21 items, so these tests
// make the published manifest of one of them longer on its way to the page.
test.describe("an exhibit of many items", () => {
  const items = (page: Page) => page.locator(".object");
  const search = (page: Page) => page.getByRole("searchbox", { name: "Search items" });
  const findNote = (page: Page) => page.getByRole("button", { name: "Search notes", exact: true });

  async function open(page: Page, slug: string, count: number, notes: boolean) {
    await goOffline(page);
    await page.route(new RegExp(`/published/${slug}/manifest\\.json`), async (route) => {
      const response = await route.fetch();
      const manifest = await response.json();
      const first = manifest.items.slice(0, 12);
      manifest.items = Array.from({ length: count }, (_, i) => {
        const canvas = structuredClone(first[i % first.length]);
        if (i >= first.length) { canvas.id += `-${i}`; canvas.label = { none: [`Harbour ${i}`] }; delete canvas.summary; delete canvas.metadata; delete canvas.requiredStatement; delete canvas.archieMetadata; }
        if (i === 41) canvas.requiredStatement = { label: { none: ["Credit"] }, value: { none: ["Tollmar Studio"] } };
        if (i === 40) canvas.archieMetadata = [{ property: "dcterms:date", value: "May 1887" }];
        if (!notes || i > 0) for (const annotations of canvas.annotations) annotations.items = [];
        return canvas;
      });
      await route.fulfill({ response, json: manifest });
    });
    await page.goto(`./#/${slug}`);
  }

  test("is searched from any depth, and keeps the search while an item is open", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 600 });
    await open(page, "voynich", 60, false);
    await expect(items(page)).toHaveCount(60);
    await page.locator("main.overview").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(search(page)).toBeInViewport({ ratio: 1 });

    await search(page).fill("HARBOUR 3");
    await expect(items(page)).toHaveCount(10);
    await expect(page.locator(".found")).toHaveText("10 of 60 items");
    // The results start at the first one, clear of the bar that holds the search.
    const bar = (await page.locator(".toolbar").boundingBox())!;
    expect((await items(page).first().boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height);

    await items(page).first().click();
    await expect(page.locator(".reader")).toBeVisible();
    await page.getByRole("navigation", { name: "Breadcrumb" }).getByText("Pages of the Voynich Manuscript").click();
    await expect(search(page)).toHaveValue("HARBOUR 3");
    await expect(items(page)).toHaveCount(10);

    await search(page).fill("no such title");
    await expect(page.getByText("No items match “no such title”.")).toBeVisible();
    await search(page).fill("");
    await expect(items(page)).toHaveCount(60);
  });

  test("an item is found by its details and its credit, and says which one", async ({ page }) => {
    await open(page, "voynich", 60, false);
    await search(page).fill("1887");
    await expect(items(page)).toHaveCount(1);
    await expect(items(page)).toContainText("Harbour 40");
    await expect(items(page)).toContainText("Date: May 1887");
    await search(page).fill("tollmar");
    await expect(items(page)).toHaveCount(1);
    await expect(items(page)).toContainText("Credit: Tollmar Studio");
  });

  // By its caption: offline, the name of the button also says that the picture is missing.
  const item = (page: Page, name: string) => items(page).filter({ has: page.getByText(name, { exact: true }) });

  /** Open the item with the visitor's mouse, and say where on the screen its card was. */
  async function openItem(page: Page, name: string): Promise<number> {
    const card = item(page, name);
    await card.evaluate((el) => el.scrollIntoView({ block: "center" }));
    let last = -1; // a card takes its real height when it comes into view, so the page settles first
    await expect.poll(async () => { const was = last; last = (await card.boundingBox())!.y; return last === was; }).toBe(true);
    await card.click();
    await expect(page.locator(".reader")).toBeVisible();
    return last;
  }
  async function expectPlace(page: Page, name: string, y: number) {
    const card = item(page, name);
    await expect(card).toBeFocused();
    await expect.poll(async () => Math.abs((await card.boundingBox())!.y - y)).toBeLessThan(3);
  }

  test("browser Back and the breadcrumb return to the same place in the grid", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 600 });
    await open(page, "voynich", 60, false);
    await search(page).fill("harbour");
    let y = await openItem(page, "Harbour 45");
    await page.goBack();
    await expect(items(page)).toHaveCount(48);
    await expectPlace(page, "Harbour 45", y);
    await expect(search(page)).toHaveValue("harbour");

    y = await openItem(page, "Harbour 33");
    await page.reload(); // the way back does not depend on what the page remembers
    await page.getByRole("navigation", { name: "Breadcrumb" }).getByText("Pages of the Voynich Manuscript").click();
    await expectPlace(page, "Harbour 33", y);
    await expect(search(page)).toHaveValue("harbour");

    await page.goBack(); // each way up leaves one grid behind, not two
    await expect(page).toHaveURL("about:blank");
  });

  test("Previous and Next go through the items that a search found", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 600 });
    await open(page, "voynich", 60, false);
    await search(page).fill("harbour 3");
    await openItem(page, "Harbour 30");
    const position = page.locator(".panel-title .cn-pos");
    await expect(position).toHaveText("Result 1 of 10");
    await page.getByRole("link", { name: "Next result: Harbour 31" }).click();
    await page.keyboard.press("ArrowRight");
    await expect(position).toHaveText("Result 3 of 10");
    // The strip shows the whole exhibit, at the item that is open.
    const open32 = page.getByRole("link", { name: "Harbour 32 — item 33 of 60" });
    await expect(open32).toHaveAttribute("aria-current", "true");
    await expect(open32).toBeInViewport({ ratio: 1 });

    // An impatient visitor is still in the exhibit, at the item they saw last.
    await page.evaluate(() => { for (let i = 0; i < 2; i++) document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await expect(item(page, "Harbour 32")).toBeFocused();
    await page.goForward();
    await expect(position).toHaveText("Result 3 of 10");
    await page.getByRole("link", { name: "Harbour 34 — item 35 of 60" }).click();
    await expect(position).toHaveText("Result 5 of 10");
    await page.getByRole("link", { name: "Harbour 29 — item 30 of 60" }).click();
    await expect(position).toHaveText("Item 30 of 60"); // not one of the results, so the whole exhibit again
  });

  test("Back returns to the opened item when the item seen last is not in the search", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 600 });
    await open(page, "voynich", 60, false);
    await search(page).fill("harbour");
    const y = await openItem(page, "Harbour 45");
    const first = page.getByRole("link", { name: /— item 1 of 60$/ }); // from the strip, which shows the whole exhibit
    await first.click();
    await expect(first).toHaveAttribute("aria-current", "true");
    await page.goBack();
    await expect(search(page)).toHaveValue("harbour");
    await expectPlace(page, "Harbour 45", y);
  });

  test("the way back to the grid does not scroll a page that shows the Viewer in a frame", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 600 });
    await open(page, "voynich", 60, false);
    const address = page.url();
    await page.route("**/host.html", (route) => route.fulfill({ contentType: "text/html",
      body: `<body style="margin:0;height:3000px"><iframe style="width:1000px;height:600px;border:0" src="${address}"></iframe></body>` }));
    await page.goto("./host.html");
    const viewer = page.frameLocator("iframe");
    const card = viewer.locator(".object").filter({ has: page.getByText("Harbour 45", { exact: true }) });
    await card.click();
    await expect(viewer.locator(".reader")).toBeVisible();
    await page.evaluate(() => scrollTo(0, 590)); // the reader of the page has gone on, and the frame is almost out of view
    await page.evaluate(() => history.back()); // `goBack` waits for the page to load, and only the frame goes back
    await expect(card).toBeFocused();
    await page.waitForTimeout(300); // the grid corrects its place for some frames
    expect(await page.evaluate(() => scrollY)).toBe(590);
  });

  test("Back from an item returns to the items, and the narrative opens again at the same section", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 600 });
    await open(page, "voynich-reading", 60, false);
    const sections = page.locator("aside ol.sections > li");
    await sections.nth(2).click();
    await expect(page).toHaveURL(/\/s\//);
    const section = page.url();
    await page.getByRole("link", { name: "Items" }).click();
    await search(page).fill("harbour");
    const y = await openItem(page, "Harbour 45");
    await page.goBack();
    await expectPlace(page, "Harbour 45", y);
    await page.getByRole("link", { name: "Narrative" }).click();
    await expect(sections.first()).toBeVisible();
    await expect(page).toHaveURL(section);
  });

  test("is searched in the items of an exhibit with a narrative too", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 600 });
    await open(page, "voynich-reading", 60, false);
    await page.getByRole("link", { name: "Items" }).click();
    await page.locator("main.overview").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await search(page).click();
    await search(page).fill("Harbour 59");
    await expect(items(page)).toHaveCount(1);
    await page.getByRole("link", { name: "Narrative" }).click();
    await expect(page.getByRole("link", { name: "Items" })).toBeVisible();
  });

  test("has no search when a person can see all the items", async ({ page }) => {
    await open(page, "voynich", 24, true);
    await expect(items(page)).toHaveCount(24);
    await expect(search(page)).toHaveCount(0);
    // One item has notes, and only that one says a number.
    await expect(page.locator(".object .count")).toHaveText([/^\d+ notes$/]);
    await expect(findNote(page)).toBeVisible();
  });

  test("offers to find a note only when it has notes", async ({ page }) => {
    await open(page, "voynich", 24, false);
    await expect(items(page)).toHaveCount(24);
    await expect(findNote(page)).toHaveCount(0);
    await page.keyboard.press("/");
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});

// A visitor opens one exhibit after another, so the way back must lead to the place they left. The test
// moves only with the visitor's own controls: a page load would start the gallery again.
test.describe("coming back to the gallery", () => {
  const search = (page: Page) => page.locator("input.search");
  const top = (page: Page) => page.locator(".route").evaluate((el) => el.scrollTop);

  /** Scroll down to the link, open it, and say how far down the page was. */
  async function open(page: Page, link: Locator): Promise<number> {
    await link.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const left = await top(page);
    expect(left, "the gallery must be scrolled, or its place cannot be lost").toBeGreaterThan(100);
    // At its point on the screen: `link.click()` can scroll once more, after the position above was read.
    const { x, y, width, height } = (await link.boundingBox())!;
    await page.mouse.click(x + width / 2, y + height / 2);
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toBeVisible();
    await expect(search(page)).toHaveCount(0);
    return left;
  }

  test.beforeEach(async ({ page }) => {
    await goOffline(page);
    await page.setViewportSize({ width: 1000, height: 500 });
    await page.goto("./");
    await expect(search(page)).toBeVisible(); // the app, not the page as it was built
  });

  test("the breadcrumb and browser Back return to the same card", async ({ page }) => {
    const card = page.locator("a.card").last();
    const left = await open(page, card);
    await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link").first().click();
    await expect(card).toBeFocused();
    expect(await top(page)).toBe(left);

    await card.click();
    await expect(search(page)).toHaveCount(0);
    await page.goBack();
    await expect(card).toBeFocused();
    expect(await top(page)).toBe(left);
  });

  test("a search is still there", async ({ page }) => {
    await search(page).fill("a");
    const tile = page.locator("a.tile").nth(6);
    await expect(page.locator("h2.group-head", { hasText: "Notes" })).toBeVisible(); // until then the page says that it looks in the notes
    const heads = await page.locator("h2.group-head").allTextContents();
    const left = await open(page, tile);
    await page.goBack();
    await expect(tile).toBeFocused();
    await expect(search(page)).toHaveValue("a");
    await expect(page.locator("h2.group-head")).toHaveText(heads);
    expect(await top(page)).toBe(left);
  });

  test("All items is still open, at the same image", async ({ page }) => {
    await page.getByRole("button", { name: "All items" }).click();
    const tile = page.locator("a.tile").last();
    const left = await open(page, tile);
    await page.goBack();
    await expect(tile).toBeFocused();
    await expect(tile).toBeInViewport();
    await expect(page.getByRole("button", { name: "All items" })).toHaveAttribute("aria-pressed", "true");
    expect(await top(page)).toBe(left);
  });

  test("another library starts at its own top, without the old search", async ({ page }) => {
    await search(page).fill("a");
    const left = await open(page, page.locator("a.tile").nth(6));
    await page.goBack();
    await expect.poll(() => top(page)).toBe(left);

    await page.getByRole("button", { name: "Open another library" }).click();
    await page.locator('input[type="file"]').setInputFiles({ name: "another.archie.zip", mimeType: "application/zip", buffer: Buffer.from(await publishedZip((path) => !path.includes("/"))) });
    await expect(page.locator("a.card").first()).toBeVisible();
    await expect(search(page)).toHaveValue("");
    expect(await top(page)).toBe(0);
  });
});
