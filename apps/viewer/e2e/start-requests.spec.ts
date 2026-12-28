import { fileURLToPath } from "node:url";
import { test, expect, type Page } from "@playwright/test";
import { asLibraryId } from "@render/core";
import { viewerShellHtml } from "../../../packages/render-core/src/publish/static-pages.js";
import { goOffline } from "./offline.js";

// What the Viewer asks for when it starts, and what waits for what. Each request that waits for another
// one adds a full round trip on a slow connection. These tests hold one request back and look at whether
// the other one still comes, so they do not depend on time.

/** Hold every request that matches. Returns the release. */
async function hold(page: Page, url: RegExp): Promise<() => void> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.route(url, async (route) => { await released; await route.continue(); });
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
    expect(paths().filter((path) => path !== "images.json")).toEqual(files);
  });
}
