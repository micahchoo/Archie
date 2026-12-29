import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test, expect, type Page } from "@playwright/test";
import { asExhibitId, asLibraryId, asObjectId, type AObject, type Library } from "@render/core";
import { readerParts, TREE_VIEWER_ENTRY, viewerShellHtml, type ReaderParts } from "../../../packages/render-core/src/publish/static-pages.js";
import { goOffline } from "./offline.js";

// What the Viewer asks for when it starts, and what waits for what. Each request that waits for another
// one adds a full round trip on a slow connection. These tests hold one request back and look at whether
// the other one still comes, so they do not depend on time.

/** Hold every request that matches. Returns the release. */
async function hold(page: Page, url: RegExp): Promise<() => void> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.route(url, async (route) => { await released; await route.fallback(); });
  return release;
}

const requestsFor = (page: Page, url: RegExp): string[] => {
  const seen: string[] = [];
  page.on("request", (r) => { if (url.test(r.url())) seen.push(r.url()); });
  return seen;
};
const EXHIBIT_CODE = /\/ExhibitView\.[^/]*\.js/;
const MARKER = /\/published\/archie\.json/;

test("a link to an exhibit asks for the exhibit's code before the library list has arrived", async ({ page }) => {
  await goOffline(page);
  const release = await hold(page, /\/published\/exhibits\.json/);
  const code = page.waitForRequest(EXHIBIT_CODE);
  await page.goto("./#/voynich");
  await code;
  release();
  await expect(page.locator("button.object").first()).toBeVisible();
});

test("the gallery does not ask for the exhibit's code", async ({ page }) => {
  await goOffline(page);
  const code = requestsFor(page, EXHIBIT_CODE);
  await page.goto("./");
  await expect(page.locator("a.card").first()).toBeVisible();
  expect(code).toEqual([]);
});

test("the library's marker is asked for before the app's code has arrived", async ({ page }) => {
  await goOffline(page);
  const release = await hold(page, /\/ViewerShell\.[^/]*\.js/);
  const marker = page.waitForRequest(MARKER);
  await page.goto("./", { waitUntil: "commit" });
  expect((await marker).url()).toContain("/viewer/published/archie.json");
  release();
  await expect(page.locator("a.card").first()).toBeVisible();
});

for (const [name, hash, shown] of [["the gallery", "", "a.card"], ["an exhibit", "#/voynich", "button.object"]] as const) {
  test(`${name} downloads the marker and the exhibit's code at most once`, async ({ page }) => {
    await goOffline(page);
    const marker = requestsFor(page, MARKER);
    const code = requestsFor(page, EXHIBIT_CODE);
    await page.goto(`./${hash}`);
    await expect(page.locator(shown).first()).toBeVisible();
    expect(marker).toHaveLength(1);
    expect(code).toHaveLength(hash ? 1 : 0);
  });
}

test("when the exhibit's code cannot be loaded the reader is told, and nothing is thrown past the page", async ({ page }) => {
  await goOffline(page);
  const thrown: string[] = [];
  page.on("pageerror", (e) => thrown.push(e.message));
  await page.route(EXHIBIT_CODE, (route) => route.abort());
  await page.goto("./#/voynich");
  await expect(page.getByText("This exhibit couldn’t be opened. Reload to try again.")).toBeVisible();
  expect(thrown).toEqual([]);
});

// The page that a published site carries, over the tree this server has. Its preloads must be what the
// embed's own fetches use, or each file comes twice.
for (const [hash, files] of [
  ["", ["archie.json", "exhibits.json"]],
  ["#/voynich", ["archie.json", "exhibits.json", "voynich/manifest.json", "voynich/readings.json"]],
] as const) {
  test(`a published site's viewer.html${hash} asks for its data before its code arrives, and once`, async ({ page }) => {
    await goOffline(page);
    const { generation } = await (await page.request.get("./published/archie.json")).json();
    const dist = fileURLToPath(new URL("../../../packages/archie-viewer/dist/", import.meta.url));
    await page.route("**/published/viewer.html", (route) =>
      route.fulfill({ contentType: "text/html", body: viewerShellHtml({ id: asLibraryId("l"), title: "Site", exhibits: [] }, { generation }) }));
    let release!: () => void;
    const released = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/published/_viewer/*", async (route) => {
      await released;
      await route.fulfill({ path: dist + new URL(route.request().url()).pathname.split("/").pop() });
    });
    const asked = requestsFor(page, /\/published\/.*\.json(\?|$)/);
    const paths = () => asked.map((u) => u.split("/published/")[1]!.split("?")[0]).sort();
    await page.goto(`./published/viewer.html${hash}`, { waitUntil: "commit" });
    await expect.poll(paths).toEqual(files);
    release();
    await expect(page.locator(hash ? "archie-viewer button.object" : "archie-viewer a.card").first()).toBeVisible();
    // The list of all items comes when the page is there. It is for the finder, so no visitor waits for it.
    expect(paths().filter((path) => path !== "images.json")).toEqual(files); // and not search.json, which is only for a search
  });
}

// The scripts of the same page. The bundler wrote their list into the reader's entry, and the page names them, so the
// browser does not find them one step at a time. What a browser asks for when nobody gives it a list is the truth here.
const DIST = fileURLToPath(new URL("../../../packages/archie-viewer/dist/", import.meta.url));
const listOfParts = async (): Promise<ReaderParts> => {
  const names = await readdir(DIST);
  const parts = readerParts(await readFile(DIST + TREE_VIEWER_ENTRY, "utf8"), (name) => names.includes(name));
  if (!parts) throw new Error("the committed reader has no list of its parts");
  return parts;
};

/** What publishing knows of the library: which exhibits open with a story, which have one picture, and which a recording. */
const item = (id: string, mediaType?: "video"): AObject => ({ id: asObjectId(id), source: id, label: id, ...(mediaType ? { mediaType } : {}) });
const SITE: Library = { id: asLibraryId("l"), title: "Site", exhibits: [
  { id: asExhibitId("ex-screenshots"), slug: "screenshots", title: "Archie, Annotated", objects: [], sections: [{ id: "s", title: "S", objectId: "o" }] },
  { id: asExhibitId("ex-voynich"), slug: "voynich", title: "Voynich", objects: [] },
  { id: asExhibitId("ex-rosettes"), slug: "voynich-rosettes", title: "Rosettes", objects: [item("ex-voynich.o9")] },
  { id: asExhibitId("ex-reading"), slug: "voynich-reading", title: "A reading", objects: [item("ex-voynich.o1")], sections: [{ id: "s", title: "S", objectId: "ex-voynich.o1" }] },
  { id: asExhibitId("ex-sampler"), slug: "sampler", title: "Sampler", objects: [item("ex-sampler.sv1", "video"), item("ex-sampler.sp1")] },
] };

/** Open viewer.html of a published site with this list. Returns the names of the scripts it asks for, as they come. */
async function openSite(page: Page, hash: string, parts?: ReaderParts, entry: Promise<void> = Promise.resolve(), exhibit: Promise<void> = Promise.resolve()): Promise<string[]> {
  await goOffline(page);
  const { generation } = await (await page.request.get("./published/archie.json")).json();
  await page.route("**/published/viewer.html", (route) =>
    route.fulfill({ contentType: "text/html", body: viewerShellHtml(SITE, { parts, generation }) }));
  const names = await readdir(DIST);
  const nameOf = (url: string) => new URL(url).pathname.split("/").pop()!;
  await page.route("**/published/_viewer/*.js*", async (route) => {
    const name = nameOf(route.request().url());
    if (name === TREE_VIEWER_ENTRY) await entry;
    if (name.startsWith("ExhibitView-")) await exhibit;
    await (names.includes(name) ? route.fulfill({ path: DIST + name }) : route.fulfill({ status: 404 }));
  });
  const asked: string[] = [];
  // The code for paper comes when the picture on the screen is there. No page asks for it at the start.
  page.on("request", (r) => { if (r.url().includes("/published/_viewer/") && !nameOf(r.url()).startsWith("StoryPicture-")) asked.push(nameOf(r.url())); });
  await page.goto(`./published/viewer.html${hash}`, { waitUntil: "commit" });
  return asked;
}

const PLACES = [
  ["the gallery", "", "a.card"],
  ["an exhibit", "#/voynich", "button.object"],
  ["an item", "#/voynich/o/ex-voynich.o2", ".openseadragon-canvas"],
  ["a story", "#/screenshots", ".narrative"],
  ["a notes page", "#/voynich/notes", "a.row[data-note]"],
] as const;
for (const [name, hash, shown] of PLACES) {
  test(`a published site asks for all the code of ${name} before its first script has arrived, each part once, and for no other`, async ({ page, context }) => {
    const plain = await context.newPage();
    const needed = await openSite(plain, hash); // one step after the other
    await expect(plain.locator(`archie-viewer ${shown}`).first()).toBeVisible();
    await plain.waitForLoadState("networkidle");
    await plain.close();
    needed.sort();

    let release!: () => void;
    const parts = await listOfParts();
    expect(Object.values(parts).flat().filter((part) => part.startsWith("StoryPicture-"))).toEqual([]);
    const asked = await openSite(page, hash, parts, new Promise((resolve) => { release = resolve; }));
    await expect.poll(() => [...asked].sort()).toEqual(needed);
    release();
    await expect(page.locator(`archie-viewer ${shown}`).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect([...asked].sort()).toEqual(needed);
  });
}

// These open an item or a story too, but the address alone does not say so to the reader. The scripts are large, so they
// come after the first one: until that has run, the screen is empty. The exhibit's own script is held back here. From it
// a browser would learn of the others, so what comes before it comes from the page.
const NOTES = { grid: "0000000001SEBWXFTSHHP00TVY", story: "0000000001MQK4A3GK8ATT2SRX", recording: "0000000001XA727G2ZKPRBQWGQ" };
for (const [name, hash, place, shown] of [
  ["an exhibit with one picture", "#/voynich-rosettes", "item", ".openseadragon-canvas"],
  ["a note on an item", `#/voynich/a/${NOTES.grid}`, "item", ".openseadragon-canvas"],
  ["a note in a story", `#/voynich-reading/a/${NOTES.story}`, "story", ".narrative"],
  ["a note on a recording", `#/sampler/a/${NOTES.recording}`, "nothing", ".player"],
] as const) {
  test(`a published site asks for the code of ${name} when its first script has run, not before: ${place}`, async ({ page, context }) => {
    const parts = await listOfParts();
    const plain = await context.newPage();
    const needed = await openSite(plain, hash); // one step after the other
    await expect(plain.locator(`archie-viewer ${shown}`).first()).toBeVisible();
    await plain.waitForLoadState("networkidle");
    await plain.close();

    let releaseEntry!: () => void, releaseExhibit!: () => void;
    const asked = await openSite(page, hash, parts, new Promise((resolve) => { releaseEntry = resolve; }), new Promise((resolve) => { releaseExhibit = resolve; }));
    const first = [...new Set([TREE_VIEWER_ENTRY, ...parts.start, ...parts.exhibit])];
    await expect.poll(() => [...asked].sort()).toEqual([...first].sort());
    releaseEntry();
    await expect.poll(() => [...asked].sort()).toEqual([...new Set([...first, ...(place === "nothing" ? [] : parts[place])])].sort());
    releaseExhibit();
    await expect(page.locator(`archie-viewer ${shown}`).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect([...asked].sort()).toEqual([...needed].sort());
  });
}

test("a viewer.html that a browser kept opens with the scripts of a newer site", async ({ page }) => {
  const parts = await listOfParts();
  const gone = (names: string[]) => names.map((name) => name.replace(/-[^-]+\.js$/, "-GONE.js"));
  const asked = await openSite(page, "#/voynich/o/ex-voynich.o2", { start: gone(parts.start), gallery: gone(parts.gallery), exhibit: gone(parts.exhibit), item: gone(parts.item), story: gone(parts.story), notes: gone(parts.notes) });
  await expect(page.locator("archie-viewer .openseadragon-canvas").first()).toBeVisible();
  expect(asked).toContain("Reader-GONE.js");
});

// The same at a click. The first script of the place is held back: what a browser would learn from it must come all the same.
for (const [name, from, click, held, place, shown] of [
  ["a card on the front page", "", 'a.card[href="#/screenshots"]', "exhibit", "story", ".narrative"],
  ["a picture on the front page", "", 'a.tile[href^="#/voynich/o/"]', "exhibit", "item", ".openseadragon-canvas"],
  ["an item of an exhibit", "#/voynich", "button.object", "item", "item", ".openseadragon-canvas"],
  ["the notes of an exhibit", "#/voynich", 'nav.pages a[href="#/voynich/notes"]', "notes", "notes", "a.row[data-note]"],
] as const) {
  test(`a click on ${name} asks at once for all that the place needs, and each file once`, async ({ page }) => {
    const parts = await listOfParts();
    const data = requestsFor(page, /\/published\/[^/]+\/(manifest|readings)\.json/);
    const asked = await openSite(page, from, parts);
    if (click.startsWith("a.tile")) await page.locator("archie-viewer .views button").last().click();
    const link = page.locator(`archie-viewer ${click}`).first();
    await expect(link).toBeVisible();
    await page.waitForLoadState("networkidle");
    const needed = [...new Set([...parts.start, ...(from ? parts.exhibit : parts.gallery)])];
    expect(asked.filter((file) => file !== TREE_VIEWER_ENTRY).sort()).toEqual(needed.sort()); // nothing before the click
    expect(data).toHaveLength(from ? 2 : 0);

    const release = await hold(page, new RegExp(`/_viewer/${parts[held][0]}`));
    await link.click();
    const all = [...new Set([TREE_VIEWER_ENTRY, ...needed, ...parts.exhibit, ...parts[place]])].sort();
    await expect.poll(() => [...asked].sort()).toEqual(all);
    await expect.poll(() => data.length).toBe(2);
    release();
    await expect(page.locator(`archie-viewer ${shown}`).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect([...asked].sort()).toEqual(all);
    expect(data).toHaveLength(2);
  });
}

test("a click with Ctrl opens another tab, and this page asks for nothing", async ({ page, context }) => {
  const asked = await openSite(page, "", await listOfParts());
  const card = page.locator("archie-viewer a.card").first();
  await expect(card).toBeVisible();
  await page.waitForLoadState("networkidle");
  const before = asked.length;
  const tab = context.waitForEvent("page");
  await card.click({ modifiers: ["ControlOrMeta"] });
  await tab;
  await page.waitForLoadState("networkidle");
  expect(asked).toHaveLength(before);
});
