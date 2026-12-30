import { expect, test } from "@playwright/test";
import { goOffline } from "./offline.js";

// A map is many small pictures. The browser keeps the ones that it has shown, so a map without a network can still have
// one far view of the world. Drawn over the whole window, that is grey, and it is not the picture that was asked for.
const TILE = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#ddd"/></svg>';

test("a map that loses the network says so where it has no picture, and loads when the network is back", async ({ page, context }) => {
  test.setTimeout(60_000);
  let network = true, asked = 0;
  await goOffline(page);
  await page.route("https://tile.openstreetmap.org/**", (route) => {
    if (!network) return route.abort("internetdisconnected");
    asked++;
    return route.fulfill({ contentType: "image/svg+xml", headers: { "access-control-allow-origin": "*" }, body: TILE });
  });
  await page.goto("./#/geo-map");
  await expect.poll(() => asked).toBeGreaterThan(0);
  const said = page.getByRole("main").getByRole("alert");
  await page.waitForLoadState("networkidle");
  await expect(said).toHaveCount(0);

  network = false;
  await context.setOffline(true);
  await page.locator(".note-row").first().click(); // much nearer than what is here
  await expect(said).toContainText("You are not connected to the internet, so this map can’t be loaded.", { timeout: 20_000 });
  const zoom = page.locator(".scale-cue"), was = await zoom.textContent();

  asked = 0;
  await said.getByRole("button", { name: "Try again" }).click(); // still nothing
  await expect(said).toHaveCount(0);
  await expect(said).toContainText("You are not connected", { timeout: 20_000 });
  network = true;
  await context.setOffline(false); // nobody presses anything
  await expect(said).toHaveCount(0);
  await expect.poll(() => asked).toBeGreaterThan(3);
  await page.waitForLoadState("networkidle");
  await expect(said).toHaveCount(0);
  expect(await zoom.textContent(), "the visitor is where they were").toBe(was);
});
