import { expect, test } from "@playwright/test";
import { openPage, PUBLISHED } from "./element.js";

// A test can end while a stand-in still asks the server, as in missing-part.spec.ts.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

// At the end of an exhibit's text, the wheel goes on to the page, as from any box that scrolls. When the text ended
// between two pixels, Chromium kept each notch in the panel for as long as the picture moved.
test("the wheel goes from the end of the text to the page while the picture moves", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.route(/language-atlas\/manifest\.json/, async (route) => {
    const response = await route.fetch(), json = await response.json(), canvas = json.items[0].id;
    json.structures = ["", "#xywh=pixel:200,200,900,900", "#xywh=pixel:1300,2100,600,650"].map((view, i) => ({
      id: `${canvas}/range/${i}`, type: "Range", label: { none: [`Bed ${i + 1}`] }, items: [{ id: canvas, type: "Canvas" }], start: { id: canvas + view, type: "Canvas" },
      summary: { none: ["Beans grow along the wall. The rows are short, and the soil is dark and wet."] },
    }));
    await route.fulfill({ response, json });
  });
  await openPage(page, `<archie-viewer ${PUBLISHED} target="#/language-atlas" style="display:block;width:320px;height:614px"></archie-viewer><p style="height:3000px">After</p>`);
  const panel = page.locator(".panel");
  await expect(panel.locator(".sections li")).toHaveCount(3);
  await page.waitForTimeout(1500); // the picture comes to rest
  await panel.evaluate((el) => { // the panel can scroll a whole number of pixels, and 0.6 of one
    const height = (e: Element) => e.getBoundingClientRect().height, end = el.appendChild(document.createElement("div"));
    const over = [...el.children].reduce((sum, e) => sum + height(e), 0) - height(el);
    end.style.height = `${20.6 - (over - Math.floor(over))}px`;
  });
  const box = (await panel.boundingBox())!;
  await page.mouse.move(box.x + 100, box.y + box.height / 2);

  const places: string[] = [];
  while (places.length < 12) {
    places.push(await page.evaluate(() => `${document.querySelector("archie-viewer")!.shadowRoot!.querySelector(".panel")!.scrollTop} ${scrollY}`));
    await page.mouse.wheel(0, 100);
    await page.waitForTimeout(90);
  }
  expect(places.filter((place, i) => place === places[i - 1])).toEqual([]);
});
