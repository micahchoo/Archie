import { test, expect, type Page } from "@playwright/test";
import { appendNew, asClientId, asExhibitId, asLibraryId, asObjectId, decodeContentState } from "@render/core";
import { LIBRARY_AT, serveLibrary } from "./library-site.js";
import { goOffline } from "./offline.js";

// V102 / V106 — Archie-3ea1: the share panel.
//
// The audit's headline finding: for a tool whose purpose is citable annotation there was NO clipboard
// or share affordance anywhere in the read surface. Every rung was addressable after Archie-99b1 and
// none of them was copyable.
//
// EVERY GRAIN IS ASSERTED FROM THE CLIPBOARD, not from the textarea that displays it. Reading the DOM
// node would pass against a Copy button wired to the wrong value, or to nothing at all — and "the
// text is on screen" is not the deliverable, "the text is on your clipboard" is.

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const clip = (page: Page): Promise<string> => page.evaluate(() => navigator.clipboard.readText());

/** Open an object in voynich, then the share panel over it. */
async function openCiteOnObject(page: Page) {
  await goOffline(page);
  await page.goto("./#/voynich");
  await page.locator("button.object").first().click();
  await expect(page.locator("button.frame").first()).toBeVisible();
  await page.locator("button.cite-trigger").click();
  await expect(page.locator('[role="dialog"][aria-label^="Share"]')).toBeVisible();
}

const grainCopy = (page: Page, name: string) =>
  page.getByRole("button", { name: `Copy ${name}` });

test.describe("the share panel (V102)", () => {
  test("the LINK grain copies the current address, the CITATION grain the credit and the licence too", async ({ page }) => {
    await openCiteOnObject(page);
    const href = await page.evaluate(() => location.href);
    await grainCopy(page, "link").click();
    // Equality, not both-non-empty: the whole point is that the panel READS the address rather than
    // re-deriving it. A second derivation that drifts is the failure this asserts against.
    expect(await clip(page)).toBe(href);
    expect(href).toMatch(/#\/voynich\/o\//);
    await grainCopy(page, "citation").click();
    // Poll: until the second copy lands, the clipboard still holds the link.
    // The object's own requiredStatement: a MUST-display credit has to survive being cited.
    await expect.poll(() => clip(page)).toContain("Beinecke");
    const citation = await clip(page);
    expect(citation).toContain("creativecommons.org/publicdomain/mark/1.0/");
    expect(citation).toContain(href);
  });

  test("the CONTENT STATE grain is absent on an exhibit, and round-trips through decodeContentState on a note", async ({ page }) => {
    // Content State names an ANNOTATION on a canvas, so it appears at the note grain. The exhibit has
    // none: a made-up payload there would decode to a target that does not exist.
    await goOffline(page);
    await page.goto("./#/voynich");
    await expect(page.locator("button.object").first()).toBeVisible();
    const dialog = page.locator('[role="dialog"][aria-label^="Share"]');
    await page.locator("button.cite-trigger").click();
    await expect(dialog).toBeVisible();
    await expect(grainCopy(page, "link")).toBeVisible();
    await expect(grainCopy(page, "iiif content state")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await page.locator("button.object").first().click();
    await page.locator("aside li button").first().click();
    await expect.poll(() => page.evaluate(() => location.hash)).toMatch(/\/a\//);
    await page.locator("button.cite-trigger").click();
    await expect(page.locator('[role="dialog"][aria-label^="Share"]')).toBeVisible();

    await grainCopy(page, "iiif content state").click();
    const encoded = await clip(page);
    expect(encoded.length).toBeGreaterThan(20);

    // The app's own codec: null unless this is a highlighting Annotation with a target.
    const decoded = decodeContentState(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded!.source).toContain("/canvas/");
  });

  test("it is a DIALOG: focus moves in, Tab is trapped, Escape returns focus", async ({ page }) => {
    // Archie-40fe spent a whole ticket getting floating chrome off the canvas; this panel must be a
    // dialog, not a new persistent surface. Same assertions note.spec.ts makes of the other dialogs.
    await openCiteOnObject(page);
    const dialog = page.locator('[role="dialog"][aria-label^="Share"]');
    await expect(dialog).toHaveAttribute("aria-modal", "true");

    // focus moved INTO the dialog
    expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);

    // Tab several times — focus must never leave the dialog
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("Tab");
      expect(
        await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')),
        `Tab ${i + 1} escaped the dialog`,
      ).toBe(true);
    }

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // focus returned to the trigger
    expect(await page.evaluate(() => document.activeElement?.className ?? "")).toContain("cite-trigger");
  });

  test("the button names what it cites at every rung", async ({ page }) => {
    const cite = page.locator("button.cite-trigger");
    await goOffline(page);
    await page.goto("./#/voynich");
    // The accessible name, exactly: what a screen reader says is what the eye reads.
    await expect(cite).toHaveAccessibleName("Share exhibit");
    await page.locator("button.object").first().click();
    await expect(cite).toHaveAccessibleName("Share image");
    await page.locator("aside li button").first().click();
    await expect(page).toHaveURL(/\/a\//);
    await expect(cite).toHaveAccessibleName("Share note");

    await page.goto("./#/sampler/o/ex-sampler.sa1");
    await expect(cite).toHaveAccessibleName("Share recording");
    await page.goto("./#/voynich-reading");
    await expect(page).toHaveURL(/\/s\//);
    await expect(cite).toHaveAccessibleName("Share section");
  });
});

test("the citation of a note, an item and a section has the author, the credit and the licence of the exhibit", async ({ page }) => {
  const { log } = appendNew([], { target: `${LIBRARY_AT}flood/canvas/mill`, body: { type: "TextualBody", purpose: "commenting", value: "The rope came from [the long shed](archie:flood/#/o/mill), says **she**." }, lastEditor: asClientId("Odile Tarrant"), now: 1 });
  await goOffline(page);
  await serveLibrary(page, { id: asLibraryId("l"), title: "County", exhibits: [{
    id: asExhibitId("flood"), slug: "flood", title: "The Flood of 1911", rights: "http://creativecommons.org/licenses/by/4.0/",
    requiredStatement: { label: "Credit", value: "River Archive" }, metadata: [{ property: "dcterms:creator", value: "Inês Falk" }],
    objects: [{ id: asObjectId("mill"), label: "The mill door", source: "https://img.test/a.jpg", width: 100, height: 100, requiredStatement: { label: "Credit", value: "Bao Trinh" } }, { id: asObjectId("bridge"), label: "The bridge", source: "https://img.test/b.jpg", width: 100, height: 100 }],
    sections: [{ id: "s1", title: "The first night", objectId: "bridge", prose: "Water." }],
  }] }, log);
  const said = async (hash: string) => {
    await page.goto("about:blank");
    await page.goto(`./#/flood/${hash}`);
    await page.locator("button.cite-trigger").click();
    return (await page.getByRole("textbox", { name: /^Citation for/ }).inputValue()).replace(/ http:\/\/localhost.*/, "");
  };
  const whole = "River Archive. http://creativecommons.org/licenses/by/4.0/.";
  expect(await said(`a/${log[0]!.logicalId}`)).toBe(`Odile Tarrant. “The rope came from the long shed, says she.” In The Flood of 1911, by Inês Falk. Item: Bao Trinh. Exhibit: ${whole}`);
  expect(await said("o/mill")).toBe(`“The mill door.” In The Flood of 1911, by Inês Falk. Bao Trinh. Exhibit: ${whole}`);
  expect(await said("s/s1")).toBe(`Inês Falk. “The first night.” The Flood of 1911. ${whole}`);
});
