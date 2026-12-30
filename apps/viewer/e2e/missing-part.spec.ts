import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { HALO, canvasInk, goOffline } from "./offline.js";

// A request can still be on its way when a test ends, and its stand-in would then answer a page that is closed.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

// Each deploy replaces every script file, so a page that stayed open cannot load the parts it had not
// loaded yet. The reader must be told, and must keep what did load.

const slowInfo = { "@context": "http://iiif.io/api/image/2/context.json", "@id": "https://iiif.test/one", protocol: "http://iiif.io/api/image", width: 1200, height: 800, tiles: [{ width: 256, scaleFactors: [1, 2, 4] }], profile: ["http://iiif.io/api/image/2/level2.json"] };
const slowTile = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#a33"/></svg>';

/** Open the first item of an exhibit whose image is on another server, at `https://iiif.test/one`. */
async function withRemoteImage(page: Page): Promise<void> {
  await page.route(/published\/voynich\/manifest\.json/, async (route) => {
    const manifest = JSON.parse((await (await route.fetch()).text()).replace(/https:\/\/[^"]*?\/iiif\/[^"]*?(?=\/info\.json|\/full\/|")/g, "https://iiif.test/one"));
    return route.fulfill({ json: manifest });
  });
  await page.goto("./#/voynich");
  await page.locator(".object").first().click();
}

/** Remove a component's script file. Returns how many times the page asked for it. */
async function withoutPart(page: Page, name: string): Promise<() => number> {
  let asked = 0;
  await page.route(new RegExp(`/_astro/${name}\\.[^/]+\\.js`), (route) => { asked += 1; return route.fulfill({ status: 404 }); });
  return () => asked;
}

test("an exhibit whose reader cannot load says so", async ({ page }) => {
  await goOffline(page);
  const asked = await withoutPart(page, "Reader");
  await page.goto("./#/voynich");
  await page.locator(".object").first().click();
  const said = page.getByRole("alert");
  await expect(said).toContainText("This exhibit couldn’t be opened. Reload to try again.");
  expect(asked(), "the reader's script was never requested").toBeGreaterThan(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await said.getByRole("button", { name: "Reload" }).click();
  await expect(page.locator(".reader")).toBeVisible(); // at the same item
});

/** The reader at an address that is not this computer: there a page needs a network. `lost` takes the network away; `believes`
 *  is what the browser says of it, and one that has a network which leads nowhere says that it has one. */
async function farAway(page: Page, baseURL: string) {
  let gone = false;
  await page.route("https://far.test/**", async (route) => {
    if (gone) return route.abort("internetdisconnected");
    const { pathname, search } = new URL(route.request().url());
    const answer = await page.request.get(new URL(pathname + search, baseURL).href);
    return route.fulfill({ status: answer.status(), contentType: answer.headers()["content-type"] ?? "", body: await answer.body() });
  });
  return { network: async (there: boolean, believes = there) => { gone = !there; await page.context().setOffline(!believes); } };
}

test("without a network a page that is not there yet says so, a press loses nothing, and it opens when the network is back", async ({ page, baseURL }) => {
  await goOffline(page);
  const { network } = await farAway(page, baseURL!);
  await page.goto("https://far.test/viewer/#/screenshots/s/sec-4");
  await expect(page.locator(".sections li.active")).toBeVisible();
  await network(false);
  await page.getByRole("link", { name: "Notes", exact: true }).click();
  const said = page.getByRole("alert");
  await expect(said).toContainText("You are not connected to the internet, so this exhibit can’t be loaded. Connect, and try again.");
  await said.getByRole("button", { name: "Try again" }).click();
  await expect(said).toContainText("Still no answer.");
  await network(true);
  await expect(page.locator(".notes-page li").first()).toBeVisible();
  await expect(page).toHaveURL(/#\/screenshots\/notes/);
});

test("on a network that leads nowhere, a press asks first, and Back leads to the story", async ({ page, baseURL }) => {
  await goOffline(page);
  const { network } = await farAway(page, baseURL!);
  await page.goto("https://far.test/viewer/#/screenshots/s/sec-4");
  await expect(page.locator(".sections li.active")).toBeVisible();
  await network(false, true);
  await page.getByRole("link", { name: "About", exact: true }).click();
  const said = page.getByRole("alert");
  await said.getByRole("button", { name: "Reload" }).click();
  await expect(said).toContainText("Still no answer. Check your connection, and try again.");
  await page.goBack();
  await expect(page.locator(".sections li.active")).toBeVisible();
  await page.goForward();
  await network(true);
  await said.getByRole("button", { name: /Reload|Try again/ }).click();
  await expect(page.locator(".about-page")).toBeVisible();
});

test("a search that cannot load says so and leaves the exhibit in place", async ({ page }) => {
  await goOffline(page);
  const asked = await withoutPart(page, "SearchOverlay");
  await page.goto("./#/voynich");
  await expect(page.locator(".object").first()).toBeVisible();
  await page.getByRole("button", { name: "Search notes", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("The note search couldn’t be loaded.");
  await expect(page.locator(".object").first()).toBeVisible();
  expect(asked(), "the search script was never requested").toBeGreaterThan(0);
});

test("an exhibit's page does not load the gallery, and the way up says when that cannot load", async ({ page }) => {
  await goOffline(page);
  const asked = await withoutPart(page, "Gallery");
  await page.goto("./#/voynich");
  await expect(page.locator(".object").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(asked()).toBe(0);
  const up = page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link");
  await up.click();
  const said = page.getByRole("alert");
  await expect(said).toContainText("This library couldn’t be opened. Reload to try again.");
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await said.getByRole("button", { name: "Reload" }).click();
  await expect(page.locator("a.card").first()).toBeVisible();
});

test("a gallery whose app cannot load says so, and its links stay", async ({ page }) => {
  await goOffline(page);
  await withoutPart(page, "AppWindow");
  await page.goto("./");
  await expect(page.getByRole("alert")).toContainText("couldn’t be loaded");
  await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
  await expect(page.locator('a.card[href$="/voynich/"]')).toBeVisible();
  await expect(page.getByText("Opening the library…").filter({ visible: true })).toHaveCount(0);
});

for (const [asked, hash, said, cards] of [
  ["another library", "#/?src=https%3A%2F%2Fexample.org%2Flibrary%2F", "This library couldn’t be opened. Reload to try again.", 0],
  ["an exhibit", "#/voynich", "This exhibit couldn’t be opened. Reload to try again.", 1],
] as const) {
  test(`a link to ${asked} whose app cannot load says what did not open`, async ({ page }) => {
    await goOffline(page);
    await withoutPart(page, "AppWindow");
    await page.goto(`./${hash}`);
    await expect(page.getByRole("alert")).toContainText(said);
    await expect(page.locator('a.card[href$="/voynich/"]')).toHaveCount(cards);
  });
}

test("an image that did not load can be tried again in its place", async ({ page }) => {
  await goOffline(page);
  await page.route(/\/screenshots\/assets\//, (route) => route.abort());
  await page.goto("./#/screenshots");
  const said = page.getByRole("alert");
  await expect(said).toContainText("This image couldn’t be loaded.");
  await page.unroute(/\/screenshots\/assets\//);
  await said.getByRole("button", { name: "Try again" }).click();
  await expect(said).toHaveCount(0);
  await expect.poll(() => canvasInk(page)).toBeGreaterThan(50);
});

test("an image that is open but has no picture yet says that it is loading", async ({ page }) => {
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => route.abort());
  let send = () => {};
  const held = new Promise<void>((resolve) => { send = resolve; });
  await page.route("https://iiif.test/**", async (route) => {
    const url = route.request().url();
    if (url.endsWith("info.json")) return route.fulfill({ json: slowInfo, headers: { "access-control-allow-origin": "*" } });
    await held;
    return route.fulfill({ contentType: "image/svg+xml", body: slowTile, headers: { "access-control-allow-origin": "*" } });
  });
  await withRemoteImage(page);
  const waiting = page.getByText("Loading the image…");
  await expect(page.locator(".archie-canvas .openseadragon-canvas canvas").first()).toBeAttached();
  await expect(waiting).toBeVisible();
  await page.waitForTimeout(500);
  await expect(waiting).toBeVisible();
  send();
  await expect(waiting).toHaveCount(0);
});

test("an image whose picture cannot load says so, keeps its notes, and can be tried again", async ({ page }) => {
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => route.abort());
  let broken = true;
  await page.route("https://iiif.test/**", (route) => {
    const url = route.request().url();
    if (url.endsWith("info.json")) return route.fulfill({ json: slowInfo, headers: { "access-control-allow-origin": "*" } });
    return broken ? route.abort() : route.fulfill({ contentType: "image/svg+xml", body: slowTile, headers: { "access-control-allow-origin": "*" } });
  });
  await withRemoteImage(page);
  const said = page.getByRole("alert");
  await expect(said).toContainText("This image couldn’t be loaded.");
  await page.locator('[id^="archie-region-"]').first().click();
  await expect(page.locator(HALO)).toBeAttached();
  const viewers = page.locator(".archie-canvas .openseadragon-canvas");
  const before = await viewers.count();
  broken = false;
  await said.getByRole("button", { name: "Try again" }).click();
  await expect(said).toHaveCount(0);
  await expect(page.getByText("Loading the image…")).toHaveCount(0);
  expect(await viewers.count(), "the first viewer is gone").toBe(before);
});

test("a part of an image that was lost on the way is asked for again", async ({ page }) => {
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => route.abort());
  const lost = new Set<string>(), came = new Set<string>();
  await page.route("https://iiif.test/**", (route) => {
    const url = route.request().url();
    if (url.endsWith("info.json")) return route.fulfill({ json: slowInfo, headers: { "access-control-allow-origin": "*" } });
    if (!lost.has(url)) { lost.add(url); return route.abort("connectionreset"); } // each part, the first time
    came.add(url);
    return route.fulfill({ contentType: "image/svg+xml", body: slowTile, headers: { "access-control-allow-origin": "*" } });
  });
  await page.addInitScript(() => {
    const seen = ((window as unknown as { alerts: string[] }).alerts = []) as string[];
    new MutationObserver(() => { for (const e of document.querySelectorAll('[role="alert"]')) seen.push(e.textContent!); }).observe(document, { childList: true, subtree: true });
  });
  await withRemoteImage(page);
  const parts = () => [...lost].filter((url) => /\/\d+,\d+,\d+,\d+\//.test(url));
  await expect.poll(() => parts().length > 0 && parts().every((url) => came.has(url))).toBe(true);
  await expect(page.getByText("Loading the image…")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { alerts: string[] }).alerts.filter((said) => said.includes("This image")))).toEqual([]);
});

test("the full picture of a note that did not load can be tried again", async ({ page }) => {
  await goOffline(page);
  const picture = /iiif\/2\/1006076\/full\/400,/;
  await page.route(picture, (route) => route.abort());
  await page.goto("./#/sampler");
  await page.locator(".object").last().click();
  await page.locator(".note-row").first().click();
  await page.getByRole("button", { name: /^Open image/ }).click();
  const said = page.getByRole("dialog").getByRole("alert");
  await expect(said).toContainText("This image couldn’t be loaded.");
  await page.route(picture, (route) => route.fulfill({ contentType: "image/svg+xml", body: slowTile }));
  await said.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => page.getByRole("dialog").locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await expect(said).toHaveCount(0);
});

for (const [fault, answer] of [["does not answer", { status: 500 }], ["is damaged", { status: 200, body: '{"items": [' }]] as const)
  for (const many of [true, false])
    test(`an exhibit whose data ${fault} says so, in a library of ${many ? "many" : "one"}`, async ({ page }) => {
      await goOffline(page);
      if (!many) await page.route("**/published/exhibits.json*", async (route) => {
        const library = await (await route.fetch()).json() as { exhibits: { slug: string }[] };
        return route.fulfill({ json: { ...library, exhibits: library.exhibits.filter((e) => e.slug === "voynich") } });
      });
      let asked = 0;
      await page.route("**/published/voynich/manifest.json*", (route) => { asked += 1; return route.fulfill(answer); });
      await page.goto("./#/voynich");
      const said = page.getByRole("alert");
      await expect(said).toContainText("This exhibit couldn’t be loaded.");
      await expect(page.getByText("isn’t in this library")).toHaveCount(0);
      expect(asked).toBe(1);
      await expect(page).toHaveURL(/#\/voynich$/);
      if (many) await expect(page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link")).toHaveAttribute("href", "#/");
      await page.unroute("**/published/voynich/manifest.json*");
      await said.getByRole("button", { name: "Try again" }).click();
      await expect(page.locator(".object").first()).toBeVisible();
      await expect(said).toHaveCount(0);
    });

for (const file of ["exhibits.json", "voynich/manifest.json", "voynich/readings.json"])
  test(`${file}, lost once on the way, is asked for again, and nobody is told`, async ({ page }) => {
    await goOffline(page);
    let asked = 0;
    await page.route(`**/published/${file}*`, (route) => (asked++ ? route.continue() : route.abort("connectionreset")));
    await page.goto("./#/voynich");
    await expect(page.locator(".object").first()).toBeVisible();
    await expect.poll(() => asked).toBe(2);
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByText("couldn’t be loaded").filter({ visible: true })).toHaveCount(0);
    expect(asked).toBe(2);
  });

test("a library file whose opener cannot load says so", async ({ page }) => {
  await goOffline(page);
  const asked = await withoutPart(page, "unzip");
  await page.goto("./#/");
  await expect(page.locator("a.card, .card a").first()).toBeVisible();
  await page.getByRole("button", { name: "Open another library" }).click();
  await page.locator('input[type="file"]').setInputFiles(fileURLToPath(new URL("../libraries/archie-library.archie.zip", import.meta.url)));
  await expect(page.getByRole("alert")).toContainText("The part of Archie that opens library files couldn’t be loaded. Check your connection, reload the page and try again.");
  expect(asked(), "the opener's script was never requested").toBeGreaterThan(0);
});
