import { test, expect, type Page } from "@playwright/test";
import { aHaloNote, goOffline } from "./offline.js";

// A test can end while a stand-in still asks the server, as in missing-part.spec.ts.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

// A link to a note or a region is a promise: follow it and you stand there. It must hold the second
// time as well as the first, and the address it leaves in the bar must be the same link.

const REGION = "xywh=pixel:20,20,80,80";
const hash = (page: Page): Promise<string> => page.evaluate(() => location.hash);
type Published = { id: string; target: { selector?: { value?: string } }; body: { value: string } | { value: string }[] };

/** Two notes that share a picture and a reading, each with a region of its own. Read from the published tree. */
async function twoNotesOnOnePicture(baseURL: string, slug: string) {
  const { items } = await (await fetch(new URL(`published/${slug}/manifest.json`, baseURL))).json();
  const pages: { items: Published[] }[] = items.flatMap((c: { annotations?: { items: Published[] }[] }) => c.annotations ?? []);
  const pair = pages.map((p) => p.items.filter((n) => n.target.selector?.value?.startsWith("xywh="))).find((ns) => ns.length > 1);
  if (!pair) throw new Error(`no picture in ${slug} has two notes with regions`);
  return pair.slice(0, 2).map((n) => ({
    ulid: n.id.split("/annotations/")[1]!.split("/")[0]!,
    words: [n.body].flat()[0]!.value.slice(0, 24),
  })) as [{ ulid: string; words: string }, { ulid: string; words: string }];
}
const beats = (page: Page) => page.locator("aside ol.sections > li");
const scale = (page: Page) => page.getByText(/^Zoom [\d.]+×$/);

test("the same link lands again after the reader has moved on, and Back still leaves the exhibit", async ({ page, baseURL }) => {
  const note = await aHaloNote(baseURL!);
  const target = `#/screenshots/a/${note.ulid}?${REGION}`;
  await goOffline(page);
  // The first section cites the region, in the form a published cite has (cite-cards.test.ts).
  await page.route(/\/published\/screenshots\/manifest\.json/, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.structures[0].summary = { none: [`Start here.\n\n[The detail](${baseURL}${target})`] };
    await route.fulfill({ response, json });
  });
  await page.goto("./");
  await page.locator('a.card[href="#/screenshots"]').click();

  const cite = beats(page).first().getByRole("link", { name: /The detail/ });
  await cite.click();
  await expect(page.locator(".open-note")).toBeVisible();

  await page.getByRole("button", { name: "Sections", exact: true }).click();
  await beats(page).first().locator("h2 button").click();
  await expect(page.locator(".open-note")).toHaveCount(0);
  await expect.poll(() => hash(page)).toMatch(/^#\/screenshots\/s\//);

  await cite.click();
  await expect(page.locator(".open-note"), "the second follow must land where the first did").toBeVisible();
  await expect.poll(() => hash(page)).toBe(target);

  // One entry for opening the exhibit and one for each link followed. Landing adds none of its own.
  for (let i = 0; i < 3; i++) await page.goBack();
  await expect(page.locator("a.card").first()).toBeVisible();
});

test("a region in a narrative stays in the address until the reader opens another note", async ({ page, baseURL }) => {
  const [note, other] = await twoNotesOnOnePicture(baseURL!, "screenshots");
  const target = `#/screenshots/a/${note.ulid}?${REGION}`;
  await goOffline(page);
  await page.goto(`./${target}`);
  await expect(page.locator(".open-note")).toBeVisible();
  // The region is a small corner of the picture, so landing on it is a close zoom.
  const zoomed = async () => Number((await scale(page).textContent())?.match(/[\d.]+/)?.[0]);
  await expect.poll(zoomed).toBeGreaterThan(5);
  expect(await hash(page)).toBe(target);

  await page.reload();
  await expect(page.locator(".open-note")).toBeVisible();
  await expect.poll(zoomed, "a reload must land on the region, not on the whole note").toBeGreaterThan(5);

  // The region described the note it came with. It must not follow the reader to a different one.
  await page.locator("aside .notes-list li > button", { hasText: other.words }).click();
  await expect.poll(() => hash(page)).toBe(`#/screenshots/a/${other.ulid}`);
});

test("a note found by search does not take over the region of the link before it", async ({ page, baseURL }) => {
  const [note, other] = await twoNotesOnOnePicture(baseURL!, "geo-map");
  await goOffline(page);
  await page.goto(`./#/geo-map/a/${note.ulid}?${REGION}`);
  await expect(page.locator(".open-note")).toBeVisible();

  await page.keyboard.press("/");
  await page.locator(".finder-input").fill(other.words);
  await page.locator(".result", { hasText: other.words }).first().click();
  await expect.poll(() => hash(page)).toBe(`#/geo-map/a/${other.ulid}`);
});

test("Back from a link in a section returns to that section, also when another one was open", async ({ page, baseURL }) => {
  await goOffline(page);
  await page.route(/\/published\/screenshots\/manifest\.json/, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.structures[1].summary = { none: ["See [the other](#/voynich-rosettes)."] };
    await route.fulfill({ response, json });
  });
  await page.goto("./#/screenshots");
  await beats(page).nth(2).locator("h2 button").click();
  await expect.poll(() => hash(page)).toMatch(/^#\/screenshots\/s\//);
  const third = await hash(page);
  await beats(page).nth(1).locator("h2 button").click();
  await expect.poll(() => hash(page)).not.toBe(third);
  const second = await hash(page);
  await beats(page).nth(2).locator("h2 button").click();
  await expect.poll(() => hash(page)).toBe(third);

  await beats(page).nth(1).getByRole("link", { name: "the other" }).click();
  // Its one item opens, and that completes the address. Chromium drops a Back that comes in the same few milliseconds.
  await expect.poll(() => hash(page)).toMatch(/^#\/voynich-rosettes\/o\//);
  await page.goBack();
  await expect.poll(() => hash(page)).toBe(second);
});
