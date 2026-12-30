// What a researcher does with a story: they follow a claim to the note, and come back to the sentence. They open things in
// other tabs, compare what two people say, and cite.
import { expect, test, type Page } from "@playwright/test";
import { appendNew, asClientId, asExhibitId, asLibraryId, asObjectId, type AnnotationLog, type Library } from "@render/core";
import { LIBRARY_AT, serveLibrary } from "./library-site.js";
import { goOffline } from "./offline.js";

const svg = (colour: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1100"><rect width="1600" height="1100" fill="${colour}"/></svg>`);
const LONG = "The people of the market did not write much about their work. We know it from the account books, from the pictures and from three letters in the town archive. A clerk counted the barrels, the boats and the days of rain. ";
let log: AnnotationLog = [];
const note = (canvas: string, value: string, box: string, reading?: string) => {
  const made = appendNew(log, { target: { source: `${LIBRARY_AT}north/canvas/${canvas}`, selector: { type: "FragmentSelector", value: `xywh=pixel:${box}` } } as never, body: { type: "TextualBody", purpose: "commenting", value }, ...(reading ? { reading } : {}), lastEditor: asClientId("Marta"), now: log.length + 1 });
  log = made.log;
  return log.at(-1)!.logicalId;
};
const bark = note("boat", "The crew boiled the sail in bark.", "100,100,600,600", "bark");
note("boat", "The harbour asked for a red sail: a mark for tax.", "200,200,300,300", "tax");
note("market", "A clerk with a bell.", "100,100,200,200");
const wharf = note("wharf", "The wharf is new.", "100,100,200,200");
const library = {
  id: asLibraryId("l"), title: "Norhaven", rights: "http://creativecommons.org/licenses/by/4.0/",
  exhibits: [{
    id: asExhibitId("e"), slug: "north", title: "Harbours of the North", summary: "Five harbours.", metadata: [{ property: "dcterms:creator", value: "Marta Eklund" }],
    readings: [{ id: "bark", name: "Bark reading", colour: "#aa5500" }, { id: "tax", name: "Tax reading", colour: "#0055aa" }],
    objects: [["boat", "Fishing boat"], ["market", "Herring market"], ["wharf", "The wharf"]].map(([id, label]) => ({ id: asObjectId(id!), label, source: `/assets/${id}.svg`, width: 1600, height: 1100 })),
    sections: [
      { id: "s1", title: "The red sail", objectId: "boat", prose: `A boat came home with a red sail. Some say [the crew boiled it](archie:north/#/a/${bark}).` },
      { id: "s2", title: "The herring market", objectId: "market", prose: `${LONG.repeat(3)}\n\n${LONG.repeat(3)}` },
      { id: "s3", title: "The wharf", objectId: "wharf", prose: `${LONG.repeat(6)}\n\nLook at [the new wharf](archie:north/#/a/${wharf}).\n\n${LONG.repeat(6)}` },
      { id: "s4", title: "The end", objectId: "boat", prose: "The boat was sold." },
    ],
  }],
} as unknown as Library;

const open = async (page: Page, hash = "") => {
  await goOffline(page);
  await serveLibrary(page, library, log, { "boat.svg": svg("#355"), "market.svg": svg("#553"), "wharf.svg": svg("#535") });
  await page.goto(`./#/north${hash}`);
};
const sections = (page: Page) => page.getByRole("button", { name: "Sections", exact: true });
const notes = (page: Page) => page.getByRole("button", { name: /^Notes/ });
/** In the text: a card with the same link can stand under the pointer. */
const link = (page: Page, name: string) => page.locator("ol.sections").getByRole("link", { name });
const active = (page: Page) => page.locator("ol.sections > li.active h2");

test.use({ viewport: { width: 1440, height: 900 } });

for (const compare of [false, true]) {
  test(`Back from a note ${compare ? "and a comparison " : ""}leads to the sentence with the link`, async ({ page }) => {
    await open(page, "/s/s1");
    await link(page, "the crew boiled it").click();
    await expect(page.locator(".open-note")).toContainText("boiled the sail in bark");
    if (compare) await page.getByRole("button", { name: "Compare two readings" }).click();
    await page.goBack();
    await expect(sections(page)).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".open-note")).toHaveCount(0);
    await expect(link(page, "the crew boiled it")).toBeInViewport();
    await expect(page).toHaveURL(/#\/north\/s\/s1(\?reading=\w+)?$/);
    await notes(page).click();
    await expect(page.getByRole("button", { name: "Stop comparing" })).toHaveCount(0);
  });
}

test("Back finds the sentence in the middle of a long section, and Forward the note", async ({ page }) => {
  await open(page, "/s/s1");
  const wharfLink = link(page, "the new wharf");
  await wharfLink.scrollIntoViewIfNeeded();
  const before = (await wharfLink.boundingBox())!.y;
  await wharfLink.click();
  await expect(page.locator(".open-note")).toContainText("The wharf is new");
  await page.goBack();
  await expect(sections(page)).toHaveAttribute("aria-pressed", "true");
  await expect(wharfLink).toBeInViewport();
  await expect.poll(async () => Math.abs((await wharfLink.boundingBox())!.y - before), "where the visitor left it").toBeLessThan(12);
  await page.goForward();
  await expect(page.locator(".open-note")).toContainText("The wharf is new");
});

test("each section has its turn when the visitor scrolls down, and again when they scroll up", async ({ page }) => {
  await open(page);
  await expect(active(page)).toContainText("The red sail");
  await page.locator("ol.sections").hover();
  const seen = async (by: number) => {
    const now = async () => (await active(page).innerText()).replace(/^\d+\s*/, ""), all = new Set([await now()]);
    for (let i = 0; i < 40; i++) {
      await page.mouse.wheel(0, by);
      await page.waitForTimeout(60);
      all.add(await now());
    }
    return [...all];
  };
  const order = ["The red sail", "The herring market", "The wharf", "The end"];
  expect((await seen(100)).at(-1)).toBe("The end");
  expect(await seen(-100)).toEqual([...order].reverse());
  expect(await seen(100)).toEqual(order);
});

test("another reading that is chosen beside a story shows its notes", async ({ page }) => {
  await open(page, `/a/${bark}`);
  await expect(page.locator(".open-note")).toBeVisible();
  await page.getByRole("radio", { name: /^General notes/ }).click();
  await expect(notes(page)).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("radio", { name: /^Tax reading/ }).click();
  await expect(notes(page)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".note-row", { hasText: "a mark for tax" })).toBeVisible();
});

test("cards, the name in the path, the small pictures, the steps and the found notes open in another tab", async ({ page, context }) => {
  await open(page, "/items");
  const elsewhere = async (name: string, target: ReturnType<Page["locator"]>, to: RegExp) => {
    const here = page.url();
    await expect(target, name).toHaveAttribute("href", to);
    for (const how of [{ modifiers: ["ControlOrMeta" as const] }, { button: "middle" as const }]) {
      const [tab] = await Promise.all([context.waitForEvent("page"), target.click(how)]);
      await tab.waitForURL(to);
      await tab.close();
    }
    expect(page.url(), `${name}: this tab stays`).toBe(here);
  };
  await elsewhere("card", page.getByRole("link", { name: /^Fishing boat/ }), /#\/north\/o\/boat$/);
  await page.getByRole("link", { name: /^Fishing boat/ }).click();
  await expect(page).toHaveURL(/#\/north\/o\/boat$/);
  await elsewhere("path", page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Harbours of the North" }), /#\/north\/items$/);
  await elsewhere("small picture", page.getByRole("navigation", { name: "All items" }).getByRole("link", { name: /^Herring market/ }), /#\/north\/o\/market$/);
  await elsewhere("next", page.getByRole("link", { name: "Next item: Herring market" }), /#\/north\/o\/market$/);
  await page.getByRole("link", { name: "Next item: Herring market" }).click();
  await expect(page).toHaveURL(/#\/north\/o\/market$/);
  await page.getByRole("link", { name: "Next item: The wharf" }).click();
  await expect(page.getByRole("link", { name: "This is the last item" }), "the keyboard keeps its place at the end").toBeFocused();
  await page.keyboard.press("/");
  await page.getByRole("searchbox").fill("clerk");
  await elsewhere("found note", page.getByRole("dialog").getByRole("link", { name: /A clerk with a bell/ }), /#\/north\/a\/\w+$/);
  await page.getByRole("dialog").getByRole("link", { name: /A clerk with a bell/ }).click();
  await expect(page.locator(".open-note")).toContainText("A clerk with a bell");
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Harbours of the North" }).click();
  await expect(page).toHaveURL(/#\/north\/items/);
});

test("Share gives BibTeX with the address, and says which page it opens", async ({ page }) => {
  await open(page, "/about");
  await page.getByRole("button", { name: "Share exhibit" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("It opens the page About of this exhibit.");
  await expect(dialog.getByRole("textbox", { name: /^BibTeX/ })).toHaveValue(/^@misc\{[\s\S]*author = \{\{?Marta Eklund\}?\}[\s\S]*url = \{http.*north\/about\}[\s\S]*\}$/);
  await expect(dialog.getByRole("textbox", { name: /^IIIF manifest/ })).toHaveValue(`${LIBRARY_AT}north/manifest.json`);
});

test("Back closes Share, which is about the page that the visitor leaves", async ({ page }) => {
  await open(page);
  await page.getByRole("link", { name: "About", exact: true }).click();
  await page.getByRole("button", { name: "Share exhibit" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.goBack();
  await expect(active(page)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("About says the licence of the library where the exhibit names none, and when it was published", async ({ page }) => {
  await open(page, "/about");
  await page.route(/\/published\/archie\.json/, (route) => route.fulfill({ json: { format: "archie-library", version: 1, publishedAt: "2026-12-05T12:00:00Z" } }));
  await page.reload();
  const about = page.getByRole("main");
  await expect(about.getByRole("link", { name: "CC BY 4.0" })).toBeVisible();
  await expect(about).toContainText("of the whole library");
  await expect(about).toContainText("Last published on 5 December 2026");
});

test("two readings that speak of nearly the same place: the comparison does not say that they share none", async ({ page }) => {
  await open(page, `/a/${bark}`);
  await page.getByRole("button", { name: "Compare two readings" }).click();
  await expect(page.getByText("These two have no notes on exactly the same place here.")).toBeVisible();
});

test("a picture that the other site keeps to itself is not said to be missing", async ({ page }) => {
  await open(page, "/o/boat");
  await page.unrouteAll();
  await goOffline(page);
  const away = { ...library, exhibits: [{ ...library.exhibits[0]!, objects: [{ id: asObjectId("boat"), label: "Fishing boat", source: "https://iiif.test/boat/info.json", width: 1600, height: 1100 }], sections: [] }] } as unknown as Library;
  await serveLibrary(page, away, []);
  await page.route("https://iiif.test/**", (route) => route.fulfill({ headers: { "access-control-allow-origin": "https://its-own.test" }, json: { "@context": "http://iiif.io/api/image/2/context.json", "@id": "https://iiif.test/boat", width: 1600, height: 1100, profile: ["http://iiif.io/api/image/2/level2.json"], protocol: "http://iiif.io/api/image" } })); // only its own pages may read it
  await page.goto("about:blank");
  await page.goto("./#/north/o/boat");
  await expect(page.getByText(/iiif\.test does not let other pages read this image/)).toBeVisible();
  await expect(page.getByText(/may be missing/)).toHaveCount(0);
});

test("a note found with the shorter word opens in another tab, and this tab keeps its search", async ({ page, context }) => {
  await goOffline(page);
  await page.goto("./#/voynich-reading");
  await page.locator(".object, ol.sections").first().waitFor();
  await page.keyboard.press("/");
  const finder = page.getByRole("dialog"), also = finder.getByRole("button", { name: /^plant \(\d+\)$/ });
  await finder.getByRole("searchbox").fill("plants");
  const many = Number(/\d+/.exec(await also.innerText())![0]);
  await also.click();
  await expect(finder.locator(".result")).toHaveCount(many);
  const last = finder.locator(".result").last(), here = page.url();
  const [tab] = await Promise.all([context.waitForEvent("page"), last.click({ modifiers: ["ControlOrMeta"] })]);
  await expect(tab.locator(".open-note")).toBeVisible();
  await tab.close();
  expect(page.url()).toBe(here);
  await expect(finder.getByRole("searchbox")).toHaveValue("plant");
  await expect(finder.locator(".result")).toHaveCount(many);
});

test("a note says who wrote it, and About, one press away, when all of it was published", async ({ page }) => {
  await open(page, `/a/${bark}`);
  await page.route(/\/published\/archie\.json/, (route) => route.fulfill({ json: { format: "archie-library", version: 1, publishedAt: "2026-12-05T12:00:00Z" } }));
  await page.reload();
  await expect(page.locator(".open-note")).toContainText("Marta");
  await page.getByRole("link", { name: "About", exact: true }).click();
  await expect(page.getByRole("main")).toContainText("Last published on 5 December 2026");
});
