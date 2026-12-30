import { createRequire } from "node:module";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { goOffline, openPainted } from "./offline.js";

// A test can end while a stand-in still asks the server, as in missing-part.spec.ts.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

// What a visitor needs who uses the keyboard, a screen reader, the system's colours or no motion.

const require = createRequire(import.meta.url);

/** What axe finds, as "rule: element". Its rules on the page's own frame and on contrast are looked at elsewhere. */
async function faults(page: Page): Promise<string[]> {
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  return page.evaluate(async () => {
    const axe = (window as unknown as { axe: typeof import("axe-core") }).axe;
    const { violations } = await axe.run(document, { rules: { "color-contrast": { enabled: false } } });
    return violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")}`));
  });
}

test("an item, a narrative, Notes and About have no fault that axe finds", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 }); // with the column of items
  await goOffline(page);
  await page.goto("./#/screenshots/o/o4");
  await expect(page.locator(".item-column")).toBeVisible();
  await page.getByRole("button", { name: "Compare two readings" }).click();
  await expect(page.locator(".panel li").first()).toBeVisible();
  expect(await faults(page)).toEqual([]);
  await page.goto("./#/screenshots");
  await expect(page.locator(".sections")).toBeVisible();
  expect(await faults(page)).toEqual([]);
  for (const list of ["notes", "about"]) {
    await page.goto(`./#/screenshots/${list}`);
    await expect(page.locator(`.${list}-page`)).toBeVisible();
    expect(await faults(page)).toEqual([]);
  }
});

test("the width of the panel is told, and changes by a key", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/screenshots/o/o4");
  const divider = page.getByRole("separator", { name: "Resize notes" });
  const wide = () => page.locator(".panel").evaluate((el) => Math.round(el.getBoundingClientRect().width));
  await expect(divider).toHaveAttribute("aria-valuenow", String(await wide()));
  await divider.press("ArrowLeft");
  await expect(divider).toHaveAttribute("aria-valuenow", String(await wide()));
});

test("the keyboard goes to the name of the item that was opened, and a link takes no focus", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/screenshots/items");
  await page.locator(".object").nth(2).press("Enter");
  await expect(page.locator(".reader h1")).toBeFocused();
  await expect(page).toHaveTitle(/^.+ — .+ — Archie Library$/);
  await page.goBack();
  await expect(page.locator(".object").nth(2)).toBeFocused();
  await page.goto("./#/screenshots/o/o4");
  await page.reload();
  await expect(page.locator(".reader h1")).toBeVisible();
  await expect(page.locator("body")).toBeFocused();
});

/** The keyboard is at this name, and a screen reader says it. */
const isAt = (page: Page, name: Locator) => expect(name).toBeFocused();

test("each way into a place puts the keyboard at the name of the place", async ({ page }) => {
  await goOffline(page);
  await page.goto("./");
  await page.locator('a.card[href="#/voynich"]').press("Enter");
  await isAt(page, page.getByRole("heading", { level: 1 }));
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link").press("Enter");
  await expect(page.locator('a.card[href="#/voynich"]')).toBeFocused(); // where the visitor was
  await page.locator('a.card[href="#/screenshots"]').press("Enter"); // a story
  await isAt(page, page.locator(".narrative h1"));
  await page.evaluate(() => { location.hash = "#/sampler"; }); // Back, Forward, or an address that is typed
  await expect(page).toHaveTitle(/A Film, a Recording/);
  await isAt(page, page.getByRole("heading", { level: 1 }));
  for (const [hash, name] of [["#/screenshots/o/o4", ".reader h1"], ["#/voynich/notes", ".notes-page h1"], ["#/screenshots/about", ".about-page h1"], ["#/screenshots/s/sec-4", '.sections button[aria-current="true"]']] as const) {
    await page.evaluate((to) => { const a = document.createElement("a"); a.href = to; document.querySelector(".route main")!.append(a); a.focus(); a.click(); }, hash); // as a link in the words
    await isAt(page, page.locator(name));
  }
  await expect(page.locator('.sections button[aria-current="true"]')).toHaveJSProperty("tabIndex", 0);
});

test("a search result of the library leads to the name of its item", async ({ page }) => {
  await goOffline(page);
  await page.goto("./");
  await page.getByRole("searchbox").first().fill("rosettes");
  const found = page.locator('main a[href*="/o/"]').first();
  await found.press("Enter");
  await isAt(page, page.getByRole("heading", { level: 1 }));
});

test("with the system's colours one page and one reading look chosen", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await goOffline(page);
  await page.goto("./#/screenshots/items");
  const lines = page.getByRole("navigation", { name: "Pages of this exhibit" }).getByRole("link");
  await expect(lines.first()).toBeVisible();
  const ground = await page.locator("body").evaluate((el) => { el.style.color = "Canvas"; const c = getComputedStyle(el).color; el.style.color = ""; return c; });
  const drawn = await lines.evaluateAll((all, ground) => all.map((el) => [el.getAttribute("aria-current"), getComputedStyle(el).borderBottomColor !== ground]), ground);
  expect(drawn.length).toBeGreaterThan(1);
  for (const [current, line] of drawn) expect(line).toBe(current !== null);
  await page.goto("./#/screenshots/o/o4");
  await expect(page.getByRole("radio").first()).toBeVisible();
  const outlined = await page.getByRole("radio").evaluateAll((all) => all.map((el) => [el.getAttribute("aria-checked"), getComputedStyle(el).outlineStyle !== "none"]));
  expect(outlined.length).toBeGreaterThan(1);
  for (const [checked, outline] of outlined) expect(outline).toBe(checked === "true");
});

test("without motion the picture is at the note at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await goOffline(page);
  await openPainted(page, "screenshots/o/o4");
  await page.getByRole("radio").nth(1).click();
  const mark = page.locator('[id^="archie-region-"]').last();
  await expect(mark).toBeAttached();
  await page.locator(".note-row").last().click();
  // Where the mark is in each of the next frames: it has one place from the second on.
  const places = await mark.evaluate(async (el) => {
    const seen: string[] = [];
    for (let i = 0; i < 20; i++) {
      await new Promise(requestAnimationFrame);
      const { x, y, width } = el.getBoundingClientRect();
      seen.push([x, y, width].map(Math.round).join());
    }
    return seen;
  });
  expect(new Set(places.slice(3)).size, places.join(" ")).toBe(1);
});

test("words that people wrote have their own direction", async ({ page }) => {
  await goOffline(page);
  await page.route(/screenshots\/manifest\.json/, async (route) => {
    const text = await (await route.fetch()).text();
    await route.fulfill({ contentType: "application/json", body: text.replaceAll("Drag an item", "\u05d2\u05e8\u05d5\u05e8 \u05dc\u05d5\u05d7\u05d5\u05ea, drag an item") });
  });
  await page.goto("./#/screenshots/o/o3");
  await page.getByRole("radio", { name: /^Studio/ }).click();
  const row = page.locator(".note-row", { hasText: "drag an item" });
  await expect(row.locator(".words")).toHaveCSS("direction", "rtl");
  await row.click();
  await expect(page.locator(".note-body")).toHaveCSS("direction", "rtl");
});
