import { expect, test, type Page } from "@playwright/test";

// A test can end while a stand-in still asks the server, as in missing-part.spec.ts.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

// What an author made is what a visitor gets: the part of a picture, and the place of a picture in a text.

const OUTLINE = '<svg><polygon points="1300,2100 1900,2100 1900,2750 1300,2400" /></svg>', OVAL = '<svg xmlns="http://www.w3.org/2000/svg"><ellipse cx="1600" cy="2425" rx="300" ry="325"/></svg>';
const BOX = "xywh=pixel:1300,2100,600,650";
const LEAF = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30"/></svg>')}`;

const change = (page: Page, how: (manifest: any) => void) => page.route(/language-atlas\/manifest\.json/, async (route) => {
  const response = await route.fetch(), json = await response.json();
  how(json);
  await route.fulfill({ response, json });
});

test("a section that has the outline of a note shows its part of the picture, on the screen and on paper", async ({ page }) => {
  await change(page, (json) => {
    const canvas = json.items[0].id;
    json.structures = [BOX, OUTLINE, OVAL].map((part, i) => ({
      id: `${canvas}/range/${i}`, type: "Range", label: { none: [`Part ${i + 1}`] }, items: [{ id: canvas, type: "Canvas" }], start: { id: `${canvas}#${part}`, type: "Canvas" }, summary: { none: ["The same place."] },
    }));
  });
  const said: string[] = [];
  page.on("console", (m) => { if (m.type() === "warning") said.push(m.text()); });
  const seen: string[] = [];
  for (const i of [0, 1, 2]) {
    await page.goto("about:blank");
    await page.goto(`./#/language-atlas/s/${i}`);
    await expect(page.locator(".sections li.active")).toContainText(`Part ${i + 1}`);
    await expect(page.locator(".openseadragon-canvas canvas").first()).toBeVisible();
    const zoom = page.getByText(/^Zoom \d/).first();
    await expect(zoom).not.toHaveText("Zoom 1x");
    await expect.poll(async () => { const was = await zoom.innerText(); await page.waitForTimeout(300); return was === await zoom.innerText(); }).toBe(true);
    seen.push(await zoom.innerText());
  }
  expect(seen).toEqual([seen[0], seen[0], seen[0]]);
  const frames = page.locator(".sections figure > div");
  await expect(frames).toHaveCount(3);
  expect(new Set(await frames.evaluateAll((all) => all.map((el) => (el as HTMLElement).style.cssText + el.querySelector("img:last-child")!.getAttribute("src") + el.querySelector("img:last-child")!.getAttribute("style")))).size).toBe(1);
  expect(said.filter((text) => text.includes("cannot be drawn"))).toEqual([]);
});

test("a picture between two paragraphs of a note stays between them, and opens", async ({ page }) => {
  await change(page, (json) => {
    const note = json.items[0].annotations.flatMap((p: any) => p.items ?? [])[0];
    note.body = [{ type: "TextualBody", purpose: "commenting", format: "text/markdown", value: `The leaf, as you see below.\n\n![A leaf](${LEAF})\n\nAnd the stem.\n\n![A stem](${LEAF})` }];
  });
  await page.goto("./#/language-atlas");
  await page.getByRole("link", { name: /^North America/ }).click();
  await page.locator(".notes-list .note-row", { hasText: "as you see below" }).click();
  const note = page.locator(".open-note"), leaf = note.getByRole("button", { name: "Open image: A leaf" }), stem = note.getByRole("button", { name: "Open image: A stem" });
  const y = async (what: ReturnType<Page["locator"]>) => (await what.boundingBox())!.y;
  const words = (hasText: string) => note.locator(".note-body", { hasText }); // the text itself has no box
  await expect(note).toBeVisible();
  const places = [await y(words("as you see below")), await y(leaf), await y(words("And the stem.")), await y(stem)];
  expect(places).toEqual([...places].sort((a, b) => a - b));
  await stem.click();
  await expect(page.getByRole("dialog")).toContainText("2 / 2");
});
