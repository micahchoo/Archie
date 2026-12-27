import { test, expect, type Page } from "@playwright/test";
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
const EXHIBIT_CODE = /\/exhibit-entry\.[^/]*\.js/;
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
  await expect(page.getByText("Couldn’t load the viewer. Reload to try again.")).toBeVisible();
  expect(thrown).toEqual([]);
});
