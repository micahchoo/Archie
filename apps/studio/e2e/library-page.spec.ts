import { test, expect, type Page } from "@playwright/test";
import { makeWav } from "./wav.js";
import { cpSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chooseFolder } from "./from-computer.js";
import { openLocalArticle } from "./local-article.js";
import { libraryButton, libraryMenu } from "./exhibit-pages.js";

const search = (page: Page) => page.getByRole("searchbox", { name: "Search exhibits, items and notes" });

/** A library of exhibits with ten items each, stored as Studio stores them. The items have no picture. */
async function seed(page: Page, count: number): Promise<void> {
  await page.goto("/studio/");
  await expect(page.locator(".safety-state")).toHaveText("Only in this browser, not in a file"); // the app's own first save is over
  await page.evaluate(async (count) => {
    const store = await import("/studio/src/store.ts" as string);
    const meta = await store.loadLibraryMeta();
    const own = Array.from({ length: count }, (_, i) => ({
      id: `big-${i}`, slug: `big-${i}`, title: `Box ${i}`, changedAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
      objects: Array.from({ length: 10 }, (_, j) => ({ id: `big-${i}-${j}`, source: "https://fixture.test/none.jpg", label: `Harbour ${i}, ${j}`, width: 40, height: 30 })),
    }));
    await store.saveLibraryMeta({ ...meta, exhibits: [...meta.exhibits, ...own] });
  }, count);
  await page.reload();
}

test("the examples can be put away for good, and the Library menu brings them back", async ({ page }) => {
  await page.goto("/studio/");
  const example = page.locator('[data-exhibit="voynich-rosettes"]');
  await expect(example).toBeVisible();
  await page.getByRole("button", { name: "Hide examples" }).click();
  await expect(example).toHaveCount(0);
  await expect(libraryButton(page)).toBeFocused(); // the button that was pressed is gone, and here is the way back
  await page.reload();
  await expect(page.getByRole("button", { name: "New exhibit" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Examples/ })).toHaveCount(0);

  await seed(page, 2);
  await search(page).fill("Rosettes");
  await expect(page.getByText("No “Rosettes” in the titles, descriptions, details, credits, file names, notes and narratives of this library.")).toBeVisible(); // away means away: not in a search either
  await search(page).fill("");

  await libraryMenu(page, "Show examples");
  await expect(example).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /^Examples/ })).toBeVisible();
});

test("in a library of hundreds a letter in the search keeps the cards, shows the first images, and the rest on request", async ({ page }) => {
  await page.route("https://fixture.test/**", (route) => route.abort());
  await seed(page, 300);
  const card = page.locator('[data-exhibit="big-7"]');
  await expect(page.locator("main > ul .title").first()).toHaveText("Box 299"); // the last one worked on
  await card.evaluate((el) => { (el as any).same = true; });
  await search(page).fill("harbour");
  const all = page.getByRole("button", { name: "Show all 3000 items" });
  await expect(all).toBeVisible();
  await expect(page.getByRole("heading", { name: "Items (3000)" })).toBeVisible();
  expect(await page.locator(".tile").count()).toBeLessThan(60);
  expect(await card.evaluate((el) => (el as any).same)).toBe(true); // else each letter would load each picture again

  await search(page).fill("harbour 7,");
  await expect(page.getByRole("heading", { name: "Items (10)" })).toBeVisible();
  await expect(page.locator(".tile")).toHaveCount(10);
  await expect(page.locator("main > ul .title")).toHaveText(["Box 7"]);
  await expect(page.getByRole("button", { name: /^Show all/ })).toHaveCount(0);

  await search(page).fill('"harbour 1"'); // without the marks also the first item of each other box
  await page.getByRole("button", { name: /^Show all/ }).click();
  await expect(page.locator(".tile")).toHaveCount(1110); // 1, 10 to 19 and 100 to 199
});

test("a photographer and the number in a file name find the item, and Item details says that visitors do not see that name", async ({ page }) => {
  await page.route("https://fixture.test/**", (route) => route.abort());
  await seed(page, 2);
  await page.evaluate(async () => {
    const store = await import("/studio/src/store.ts" as string), meta = await store.loadLibraryMeta();
    Object.assign(meta.exhibits.find((e: { slug: string }) => e.slug === "big-1").objects[4], { requiredStatement: { label: "Credit", value: "Tollmar Studio" }, fileName: "TA-0257.tif" });
    await store.saveLibraryMeta(meta);
  });
  await page.reload();
  await search(page).fill("tollmar");
  await expect(page.locator(".tile")).toHaveText(["Harbour 1, 4 Box 1 Credit: Tollmar Studio"]);
  await search(page).fill("ta-0257");
  await expect(page.locator(".tile")).toHaveText(["Harbour 1, 4 Box 1 File name: TA-0257.tif"]);
  await page.locator(".tile").click();
  await expect(page.locator(".field").filter({ hasText: "File name" })).toHaveText("File name TA-0257.tif Not shown to visitors.");
});

test("a word of a note, or of an item's details, finds the item; a press on the note opens it", async ({ page }) => {
  await page.route("https://fixture.test/**", (route) => route.abort());
  await seed(page, 3);
  await page.evaluate(async () => {
    const store = await import("/studio/src/store.ts" as string), core = await import("/studio/@id/@render/core" as string), { BASE } = await import("/studio/src/seed-data.ts" as string);
    const meta = await store.loadLibraryMeta();
    const box = meta.exhibits.find((e: { slug: string }) => e.slug === "big-1");
    box.objects[4].metadata = [{ property: "dcterms:date", value: "3 May 1887" }];
    await store.saveLibraryMeta(meta);
    const notes = new core.AnnotationSession(core.asClientId("ada"));
    const say = (value: string) => notes.createNote({ target: core.canvasIdFor(BASE, "big-1", "big-1-7"), body: [{ type: "TextualBody", value, purpose: "commenting" }] });
    say("The **lighthouse** keeper signed here");
    notes.deleteNote(say("A windmill"));
    await notes.save(await store.openExhibitAnnotationsDir("big-1"), { baseUrl: BASE });
  });
  await page.reload();

  await search(page).fill("1887");
  await expect(page.locator(".tile")).toHaveText(["Harbour 1, 4 Box 1 Date: 3 May 1887"]);
  await expect(page.locator("main > ul .card")).toHaveCount(0); // the item is what has the date

  await search(page).fill("windmill");
  await expect(page.getByText("No “windmill” in the titles, descriptions, details, credits, file names, notes and narratives of this library.")).toBeVisible();
  await search(page).fill("lighthouse");
  const note = page.getByRole("button", { name: /The lighthouse keeper signed here/ });
  await expect(note).toContainText("Harbour 1, 7 · Box 1");
  await note.click();
  await expect(page.getByRole("textbox", { name: "Item name" })).toHaveValue("Harbour 1, 7");
  await expect(page.locator(".note-editor-region").getByRole("textbox").first()).toHaveValue("The **lighthouse** keeper signed here"); // open, not only in the list
  await expect(page.locator(".note-editor-region").getByRole("textbox").first()).toBeFocused();
  await page.keyboard.press("Control+z"); // nothing was done here, so nothing is taken back
  await page.waitForTimeout(600);
  await expect(page.locator(".note-editor-region").getByRole("textbox").first()).toHaveValue("The **lighthouse** keeper signed here");
  await page.keyboard.press("End");
  await page.keyboard.type(" twice");
  await page.keyboard.press("Control+z"); // the browser, for what was typed
  await expect(page.locator(".note-editor-region").getByRole("textbox").first()).toHaveValue("The **lighthouse** keeper signed here");
});

test("a sentence of a narrative is found in the library, and a press opens its section", async ({ page }) => {
  await page.route("https://fixture.test/**", (route) => route.abort());
  await seed(page, 2);
  await page.evaluate(async () => {
    const store = await import("/studio/src/store.ts" as string), meta = await store.loadLibraryMeta();
    meta.exhibits.find((e: { slug: string }) => e.slug === "big-1").sections = Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, title: `Part ${i}`, objectId: "big-1-2", prose: i === 7 ? "The **marzipan** was gone by noon." : "Words. ".repeat(80) }));
    await store.saveLibraryMeta(meta);
  });
  await page.reload();
  await search(page).fill("marzipan was gone");
  await expect(page.getByRole("heading", { name: "Sections (1)" })).toBeVisible();
  const found = page.getByRole("list", { name: "Sections that were found" }).getByRole("button");
  await expect(found).toHaveText("The marzipan was gone by noon. Section “Part 7” · Box 1");
  await found.click();
  await expect(page).toHaveURL(/#\/big-1\/s\/s7$/);
  await expect(page.locator('[data-section-id="s7"]').first()).toBeInViewport();
  await expect(page.locator('article[data-section-id="s7"]')).toBeFocused(); // the keyboard goes on there

  // Nothing was done here yet, so Ctrl+Z takes nothing back. After a move it takes back the move.
  const order = () => page.evaluate(async () => (await (await import("/studio/src/store.ts" as string)).loadLibraryMeta().catch(() => null))?.exhibits.find((e: { slug: string }) => e.slug === "big-1").sections.map((s: { id: string }) => s.id).join(" "));
  const start = await order();
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(600);
  expect(await order()).toBe(start);
  await page.locator('article[data-section-id="s7"]').locator("[aria-haspopup]").first().click();
  await page.getByRole("menuitem", { name: "Move up" }).click();
  await expect.poll(order).toBe("s0 s1 s2 s3 s4 s5 s7 s6 s8");
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toHaveCount(1);
  await page.keyboard.press("Control+z");
  await expect.poll(order).toBe(start);
});

test("a note far down in a recording opens from the library's search at its time, and its row is in view", async ({ page }) => {
  await page.route("https://fixture.test/**", (route) => (route.request().url().endsWith(".wav") ? route.fulfill({ contentType: "audio/wav", headers: { "Access-Control-Allow-Origin": "*" }, body: makeWav(8_000 * 300) }) : route.abort()));
  await seed(page, 2);
  await page.evaluate(async () => {
    const store = await import("/studio/src/store.ts" as string), core = await import("/studio/@id/@render/core" as string), { BASE } = await import("/studio/src/seed-data.ts" as string);
    const meta = await store.loadLibraryMeta();
    Object.assign(meta.exhibits.find((e: { slug: string }) => e.slug === "big-1").objects[7], { source: "https://fixture.test/interview.wav", mediaType: "sound", duration: 300 });
    await store.saveLibraryMeta(meta);
    const notes = new core.AnnotationSession(core.asClientId("ada")), source = core.canvasIdFor(BASE, "big-1", "big-1-7");
    for (let i = 0; i < 100; i++) notes.createNote({ target: { type: "SpecificResource", source, selector: { type: "FragmentSelector", value: `t=${i * 2},${i * 2 + 1}` } }, body: [{ type: "TextualBody", value: i === 90 ? "About marzipan" : `Line ${i}`, purpose: "commenting" }] });
    await notes.save(await store.openExhibitAnnotationsDir("big-1"), { baseUrl: BASE });
  });
  await page.reload();
  await search(page).fill("marzipan");
  await page.getByRole("button", { name: /About marzipan/ }).click();
  await expect(page.locator(".note-editor-region").getByRole("textbox").first()).toHaveValue("About marzipan");
  await expect(page.locator(".note-editor-region")).toBeInViewport();
  await expect(page.locator(".clock, .time").filter({ hasText: "3:00" }).first()).toBeVisible();
});

test("on a phone the place of the work is said without a press, and all acts on the library are in one menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, 30);
  await expect(page.locator(".safety-state", { hasText: "Only in this browser, not in a file" })).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "More", exact: true }).click();
  for (const act of ["Preview", "Publish library", "Export…", "Open a library file…", "Open a library folder…", "Library details…"]) await expect(page.getByRole("button", { name: act, exact: true })).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Library details…" }).click();
  await expect(page.getByRole("dialog", { name: "Library details" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.evaluate(() => scrollTo(0, 2000));
  await expect(search(page)).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "New exhibit" })).toBeInViewport({ ratio: 1 });
});

test("a folder of folders becomes exhibits while the library stays on screen, and one line takes them away again", async ({ page }, info) => {
  const told: string[] = [];
  page.on("dialog", (d) => { told.push(d.message()); void d.accept(); });
  const folder = info.outputPath("archive");
  for (const box of ["Box 1", "Box 2", "Box 3"]) {
    mkdirSync(join(folder, box), { recursive: true });
    cpSync(resolve(process.cwd(), "public/voynich/script.jpg"), join(folder, box, "leaf.jpg"));
  }
  await seed(page, 0);
  const cards = page.locator("main > ul .card").filter({ hasText: "Box" });
  const before = await cards.count();
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, folder);
  await page.getByRole("button", { name: "Create 3 exhibits" }).click();
  await expect(page.getByText("Added 3 files to 3 exhibits.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(cards).toHaveCount(before + 3);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(cards).toHaveCount(before);
  await expect(page.getByText("Added 3 files to 3 exhibits.")).toHaveCount(0);
  // The same folder again gets the same addresses, because the Undo left no picture behind.
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, folder);
  await page.getByRole("button", { name: "Create 3 exhibits" }).click();
  await expect(cards).toHaveCount(before + 3);
  expect(await page.locator("[data-exhibit^='box-']").evaluateAll((all) => all.map((el) => el.getAttribute("data-exhibit")))).toEqual(["box-3", "box-2", "box-1"]);
  expect(told).toEqual([]);
});

test("one exhibit from a folder of folders keeps the folders together, and their names can be searched", async ({ page }, info) => {
  const folder = info.outputPath("archive");
  for (const [box, leaf] of [["Box 10", "1"], ["Box 2", "1"], ["Box 2", "2"]] as const) {
    mkdirSync(join(folder, box), { recursive: true });
    cpSync(resolve(process.cwd(), "public/voynich/script.jpg"), join(folder, box, `${leaf}.jpg`));
  }
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, folder);
  await expect(page.getByText("This will create 2 exhibits")).toBeVisible();
  await page.getByText("One exhibit from everything").click();
  await expect(page.getByText("This will create 1 exhibit", { exact: true })).toBeVisible();
  await expect(page.getByText("Each keeps the name of its folder in its details.")).toBeVisible();
  await page.getByRole("button", { name: "Create exhibit", exact: true }).click();
  await expect(page.locator("main [data-plate-id]")).toHaveCount(3);
  await page.getByRole("button", { name: "Exhibits" }).click();
  await search(page).fill("box 10");
  await expect(page.locator(".tile")).toHaveText(["1 archive Folder: Box 10"]);
  await search(page).fill("box 2");
  await expect(page.locator(".tile")).toHaveCount(2);
});

test("a link that is not a picture makes nothing; one that is says so, and leads to its item", async ({ page }) => {
  await page.route("https://fixture.test/**", (route) => route.request().url().endsWith("pier.jpg")
    ? route.fulfill({ path: resolve(process.cwd(), "public/voynich/script.jpg") })
    : route.fulfill({ contentType: "text/html", body: "<p>a page</p>" }));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("Start empty", { exact: true }).click();
  await page.locator("#createTitle").fill("Harbour");
  await page.getByRole("button", { name: "Create exhibit", exact: true }).click();
  const add = async (link: string, name: string) => {
    await page.getByRole("button", { name: "Add media" }).first().click();
    await page.getByText("From a link", { exact: true }).click();
    await page.locator("#linkUrl").fill(link);
    await page.locator("#linkLabel").fill(name);
    await page.locator(".dialog").getByRole("button", { name: "Add to exhibit", exact: true }).click();
  };
  await add("https://fixture.test/watch?v=1", "A film");
  await expect(page.getByText("Nothing was added: there is no picture at https://fixture.test/watch?v=1.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^1 A film/ })).toHaveCount(0);
  await add("https://fixture.test/pier.jpg", "The pier");
  await expect(page.getByText("Added “The pier” to “Harbour”.")).toBeVisible();
  await page.getByRole("button", { name: "Open it" }).click();
  await expect(page.getByRole("textbox", { name: "Item name" })).toHaveValue("The pier");
});

/** A IIIF server: `/set` is a collection of four volumes, `/v<n>` a volume of two pages, or three. `cut` says which volumes do not answer. */
async function iiif(page: Page, cut: (volume: number) => boolean = () => false): Promise<void> {
  const at = "https://iiif.test", label = (text: string) => ({ none: [text] });
  await page.route(`${at}/**`, (route) => {
    const n = Number(/\/v(\d)$/.exec(route.request().url())?.[1] ?? -1);
    if (n >= 0 && cut(n)) return route.abort();
    const json = n < 0
      ? { id: `${at}/set`, type: "Collection", label: label("Set"), items: [1, 2, 3, 4].map((v) => ({ id: `${at}/v${v}`, type: "Manifest", label: label(`Volume ${v}`) })) }
      : { id: `${at}/v${n}`, type: "Manifest", label: label(`Volume ${n}`), items: Array.from({ length: n === 4 ? 3 : 2 }, (_, p) => ({ id: `${at}/v${n}/${p}`, type: "Canvas", label: label(`page ${p + 1}`), width: 40, height: 30,
          items: [{ type: "AnnotationPage", items: [{ type: "Annotation", motivation: "painting", body: { type: "Image", id: `${at}/shared-${p}.jpg` } }] }] })) };
    return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json });
  });
}

test("exhibits that a cut network kept back can be asked for again, and one Undo takes both tries away", async ({ page }) => {
  let down = true;
  await iiif(page, (volume) => down && volume > 2);
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From a IIIF link", { exact: true }).click();
  await page.getByLabel("IIIF link").fill("https://iiif.test/set");
  await page.getByRole("button", { name: "Create 4 exhibits" }).click();
  const dialog = page.getByRole("dialog"), volumes = page.locator("main > ul .card").filter({ hasText: "Volume" });
  await expect(dialog.getByRole("listitem")).toHaveText([/^2 exhibits \(“Volume 3” and “Volume 4”\) — /]);
  await expect(volumes).toHaveCount(2);
  down = false;
  await dialog.getByRole("button", { name: "Try the 2 again" }).click();
  await expect(dialog.getByText("Created 4 exhibits.")).toBeVisible();
  await expect(volumes).toHaveCount(4);
  await dialog.getByRole("button", { name: "Undo import" }).click();
  await expect(volumes).toHaveCount(0);
});

test("a page that closes during an import asks first, and the next one says how far it came, with Undo", async ({ page }) => {
  let hold = true;
  const release: (() => void)[] = [];
  await iiif(page);
  await page.route("https://iiif.test/v3", async (route) => { if (hold) await new Promise<void>((go) => release.push(go)); await route.fallback().catch(() => {}); });
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From a IIIF link", { exact: true }).click();
  await page.getByLabel("IIIF link").fill("https://iiif.test/set");
  await page.getByRole("button", { name: "Create 4 exhibits" }).click();
  const volumes = page.locator("main > ul .card").filter({ hasText: "Volume" });
  await expect(volumes).toHaveCount(2);

  const asked = page.waitForEvent("dialog");
  const gone = page.reload();
  const question = await asked;
  expect(question.type()).toBe("beforeunload");
  hold = false;
  await question.accept();
  await gone;
  const said = page.getByText("An import stopped when the page closed. 2 of 4 exhibits are here.");
  await expect(said).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(volumes).toHaveCount(0);
  await expect(said).toHaveCount(0);
  await page.reload(); // no question now
  await expect(page.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
  await expect(said).toHaveCount(0);
  for (const go of release) go();
});

test("a manifest that is added a second time says what is here already, and adds it again only when asked", async ({ page }) => {
  await iiif(page);
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("Start empty", { exact: true }).click();
  await page.locator("#createTitle").fill("Pages");
  await page.getByRole("button", { name: "Create exhibit", exact: true }).click();
  const dialog = page.getByRole("dialog"), items = page.locator("main [data-plate-id]");
  const paste = async (volume: number) => {
    await page.getByRole("button", { name: "Add media" }).first().click();
    await page.getByText("From a IIIF link", { exact: true }).click();
    await page.getByLabel("IIIF link").fill(`https://iiif.test/v${volume}`);
    await expect(dialog.getByText("Found it.")).toBeVisible();
  };
  await paste(1);
  await expect(dialog.getByText(/already here/)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Add to exhibit" }).click();
  await expect(items).toHaveCount(2);
  await paste(4); // two of its three pages are the same pictures
  await expect(dialog.getByText("2 of these 3 items are already here.")).toBeVisible();
  await dialog.getByRole("button", { name: "Add to exhibit" }).click();
  await expect(items).toHaveCount(3);
  await paste(1);
  await expect(dialog.getByText("These 2 items are already here.")).toBeVisible();
  await dialog.getByRole("button", { name: "Add again" }).click();
  await expect(items).toHaveCount(5);
});

test("a note that was written on the way through a search is found on the way back", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.getByRole("button", { name: "Exhibits" }).click();
  await search(page).fill("herbal");
  await page.locator(".tile").first().click();
  await page.getByRole("button", { name: /Whole image/ }).click();
  await page.keyboard.type("A sentence about a waterwheel");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Exhibits" }).click();
  await search(page).fill("waterwheel");
  await expect(page.getByRole("button", { name: /A sentence about a waterwheel/ })).toBeVisible();
});

test("while the notes are on their way the page says that it is still looking, and then shows them", async ({ page }) => {
  await seed(page, 1);
  await page.evaluate(async () => {
    const store = await import("/studio/src/store.ts" as string), core = await import("/studio/@id/@render/core" as string), { BASE } = await import("/studio/src/seed-data.ts" as string);
    const notes = new core.AnnotationSession(core.asClientId("ada"));
    notes.createNote({ target: core.canvasIdFor(BASE, "big-0", "big-0-2"), body: [{ type: "TextualBody", value: "The lighthouse keeper", purpose: "commenting" }] });
    await notes.save(await store.openExhibitAnnotationsDir("big-0"), { baseUrl: BASE });
  });
  let letThrough = () => {};
  const held = new Promise<void>((done) => (letThrough = done));
  await page.route("**/library-notes.ts*", async (route) => { await held; await route.continue(); });
  await page.reload();
  await search(page).fill("lighthouse");
  await expect(page.getByText("Looking in the notes…")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Items 0/ })).toBeVisible(); // the search has run
  await expect(page.getByRole("button", { name: "Notes 0" })).toHaveCount(0);
  await expect(page.getByText(/No “lighthouse”/)).toHaveCount(0);
  letThrough();
  await expect(page.getByRole("button", { name: /The lighthouse keeper/ })).toBeVisible();
});

test("a search from before that hides all exhibits says so, and one press brings them back", async ({ page }) => {
  await seed(page, 3);
  await search(page).fill("Harbour 1, 4");
  await page.locator(".tile").first().click();
  await expect(page.getByLabel("This item and its notes")).toBeVisible();
  await page.goBack();
  await expect(search(page)).toHaveValue("Harbour 1, 4");
  await search(page).fill("wax");
  await expect(page.getByText("Your 3 exhibits are still here. The search “wax” hides them.")).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/search.png` });
  await page.getByRole("button", { name: "Clear the search" }).click();
  await expect(search(page)).toHaveValue("");
  await expect(search(page)).toBeFocused();
  await expect(page.locator('[data-exhibit^="big-"]')).toHaveCount(3);
});

test("Ctrl+Z says on the page what it took back and what the next one takes, also after the line was closed", async ({ page }) => {
  await page.route("https://fixture.test/**", (route) => route.abort());
  await seed(page, 2);
  await page.getByRole("button", { name: /^All items/ }).click();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  for (const [i, tag] of ["mill", "river"].entries()) {
    await page.locator(".tile").nth(i).click();
    await page.getByRole("button", { name: "Add tags…" }).click();
    await page.getByLabel("Tags (comma-separated)").fill(tag);
    await page.getByRole("button", { name: /^Add to/ }).click();
    await expect(page.getByText(new RegExp(`^Added “${tag}”`))).toBeVisible();
  }
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.locator(".undo-card")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  const line = page.locator(".undo-card");
  await expect(line.getByText(/^Undone: Added “river” to 2 items in 1 exhibit\. \S+ again takes back: Added “mill” to 1 item in 1 exhibit\.$/)).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toHaveCount(0); // its place had the newest act a moment ago
  await page.keyboard.press("ControlOrMeta+z");
  await expect(line.getByText("Undone: Added “mill” to 1 item in 1 exhibit.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.locator(".tile").first().click();
  await expect(page.locator(".tile")).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("button", { name: /^All items/ })).toBeVisible();
  await expect(line).toHaveCount(0); // no news any more
});

test("back to all of thousands of items, the first ones come at once and the others right after", async ({ page }) => {
  await page.route("https://fixture.test/**", (route) => route.abort());
  await seed(page, 200);
  await page.getByRole("button", { name: /^All items/ }).click();
  await page.locator(".tile").nth(4).click();
  await page.getByRole("checkbox", { name: /Hide/ }).check();
  await page.goBack();
  const show = page.getByRole("combobox", { name: "Show items" });
  await show.selectOption({ label: "Hidden (1)" });
  await expect(page.locator(".tile")).toHaveCount(1);
  const first = await show.evaluate(async (el: HTMLSelectElement) => {
    el.value = "all";
    el.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
    return document.querySelectorAll(".tile").length;
  });
  expect(first).toBeGreaterThan(100); // more than a screen
  expect(first).toBeLessThan(500);
  await expect(page.locator(".tile")).toHaveCount(2000);
  await expect(page.locator(".tile").last()).toContainText("Harbour 0, 9"); // the last one worked on comes first
});
