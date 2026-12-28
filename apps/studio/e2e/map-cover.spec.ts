import { test, expect, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { expectStored } from "./stored-text.js";

const WORLD_TILE = "https://tile.openstreetmap.org/0/0/0.png";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");

/** Save an exhibit that holds only a map, then open Studio home in a new tab. `tiles` lists what that
 *  tab asks the tile host for, so the map editor's own tiles are not in it. */
async function homeWithMapExhibit(context: BrowserContext): Promise<{ home: Page; tiles: string[] }> {
  // Answer as the real host does: a filled-in address is a tile, the bare template is an error.
  await context.route("https://tile.openstreetmap.org/**", (route) =>
    /\/\d+\/\d+\/\d+\.png$/.test(route.request().url())
      ? route.fulfill({ status: 200, contentType: "image/png", body: PNG })
      : route.fulfill({ status: 400 }));
  const author = await context.newPage();
  await author.goto("/studio/");
  await author.getByRole("button", { name: /New exhibit/ }).first().click();
  await author.getByText("Start empty", { exact: true }).click();
  await author.locator("#createTitle").fill("Only a map");
  await author.getByRole("button", { name: "Create exhibit", exact: true }).click();
  await expect(author.getByRole("heading", { name: "Only a map" })).toBeVisible();
  await author.getByRole("button", { name: "Add media" }).first().click();
  await author.getByText("A map", { exact: true }).click();
  await author.locator("#mapName").fill("London map");
  await author.locator(".dialog").getByRole("button", { name: "Add to exhibit", exact: true }).click();
  await expect(author.getByRole("textbox", { name: "Item name" })).toHaveValue("London map", { timeout: 15_000 });
  await expectStored(author, "London map");
  await author.close();

  const home = await context.newPage();
  const tiles: string[] = [];
  home.on("request", (r) => { if (new URL(r.url()).host === "tile.openstreetmap.org") tiles.push(r.url()); });
  await home.goto("/studio/");
  return { home, tiles };
}

async function expectLoaded(img: Locator) {
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
}

test("Studio home shows a map from its world tile, on the exhibit's cover and on the All images wall", async ({ context }) => {
  const { home, tiles } = await homeWithMapExhibit(context);

  await test.step("the home page shows a map exhibit's cover from one world tile", async () => {
    const card = home.locator("button.card").filter({ hasText: "Only a map" });
    await expect(card).toBeVisible();
    await card.scrollIntoViewIfNeeded();
    await expect.poll(() => tiles).toEqual([WORLD_TILE]);
    await expectLoaded(card.locator("img"));
    expect(tiles).toEqual([WORLD_TILE]);
  });

  await test.step("the All images wall shows a map from its world tile", async () => {
    tiles.length = 0;
    await home.getByRole("button", { name: "All images", exact: true }).click();
    const tile = home.locator("[data-object]").filter({ hasText: "London map" });
    await tile.scrollIntoViewIfNeeded();
    await expectLoaded(tile.locator("img"));
    expect(tiles.filter((url) => url !== WORLD_TILE)).toEqual([]); // the wall may use the cover's cached tile
  });
});
