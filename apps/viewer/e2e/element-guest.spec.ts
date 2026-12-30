// <archie-viewer> in pages and with libraries that its author did not think of.
import { expect, test, type Page } from "@playwright/test";
import { card, go, goToNote, openContracts, openPage, publishedZip, PUBLISHED } from "./element.js";

// A test can end while a stand-in still asks the server, as in missing-part.spec.ts.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

const viewer = (page: Page) => page.locator("archie-viewer");
const cards = (page: Page) => viewer(page).locator("a.card");
const set = (page: Page, name: string, value: string) => viewer(page).evaluate((el, [name, value]) => el.setAttribute(name!, value!), [name, value]);
const CANNOT = "Couldn’t reach the library. Check your connection and reload.";

test.describe("it has a width in every layout of the page", () => {
  const X = `<archie-viewer ${PUBLISHED}></archie-viewer>`;
  const layouts: Record<string, string> = {
    "a flex row": `<div style="display:flex">${X}</div>`,
    "a centred column": `<div style="display:flex;flex-direction:column;align-items:center">${X}</div>`,
    "a centred grid": `<div style="display:grid;place-items:center">${X}</div>`,
    "an inline block": `<style>archie-viewer{display:inline-block}</style>${X}`,
    "a float": `<style>archie-viewer{float:left}</style>${X}`,
    "a dialog": `<dialog open>${X}</dialog>`,
    "a table cell": `<table><tr><td>${X}</td></tr></table>`,
  };
  for (const [name, html] of Object.entries(layouts)) {
    test(name, async ({ page }) => {
      await openPage(page, html);
      await expect(cards(page)).toHaveCount(6);
      const [width, window, needed] = await viewer(page).evaluate((el) => [el.getBoundingClientRect().width, innerWidth, document.documentElement.scrollWidth]);
      expect(width).toBeGreaterThan(window! * 0.9);
      expect(needed, "and does not push the page wider").toBe(window);
    });
  }
  test("beside something else it takes the rest, and a width from the page wins", async ({ page }) => {
    await openPage(page, `<style>body{margin:0}</style><div style="display:flex"><aside style="width:300px">Beside</aside>${X}</div>`);
    await expect(cards(page)).toHaveCount(6);
    const widths = () => page.evaluate(() => [document.querySelector("aside")!.offsetWidth, document.querySelector<HTMLElement>("archie-viewer")!.offsetWidth, innerWidth]);
    const [side, reader, window] = await widths();
    expect([side, reader]).toEqual([300, window! - 300]);
    await page.addStyleTag({ content: "archie-viewer{width:420px}" });
    expect((await widths())[1]).toBe(420);
  });
});

test.describe("an address of any kind", () => {
  for (const kind of ["blob", "data"]) {
    test(`${kind}: opens`, async ({ page }) => {
      const bytes = [...await publishedZip((path) => /^[^/]*$/.test(path))];
      const log = await openPage(page, "<archie-viewer></archie-viewer>");
      await page.evaluate(async ([bytes, kind]) => {
        const file = new Blob([new Uint8Array(bytes as number[])], { type: "application/zip" });
        const url = kind === "blob" ? URL.createObjectURL(file) : await new Promise<string>((done) => {
          const reader = new FileReader();
          reader.onload = () => done(reader.result as string);
          reader.readAsDataURL(file);
        });
        document.querySelector("archie-viewer")!.src = url;
      }, [bytes, kind] as const);
      await expect(cards(page)).toHaveCount(6);
      expect(log.errors).toEqual([]);
    });
  }
  test("what is no address says so, and does not leave the last library there", async ({ page }) => {
    const log = await openPage(page, `<archie-viewer ${PUBLISHED}></archie-viewer>`);
    await expect(cards(page)).toHaveCount(6);
    await set(page, "src", "http://[");
    await expect(viewer(page).getByText(CANNOT)).toBeVisible();
    await expect(cards(page)).toHaveCount(0);
    await set(page, "src", "/viewer/published/");
    await expect(cards(page)).toHaveCount(6);
    expect(log.errors).toEqual([]);
  });
});

test("a library's colours and words cannot load a file or lie over the page", async ({ page }) => {
  const log = await openPage(page, "");
  await page.route("**/published/voynich/readings.json*", async (route) => {
    const readings = await (await route.fetch()).json();
    readings[0].colour = "red;background:url(https://tracker.test/colour.png);position:fixed;inset:0";
    readings[1].colour = "url(https://tracker.test/plain.png)";
    await route.fulfill({ json: readings });
  });
  await page.route("**/published/voynich/manifest.json*", async (route) => {
    const text = await (await route.fetch()).text();
    await route.fulfill({ contentType: "application/json", body: text.replaceAll("The opening page: a single herbal plant",
      "<b style='position:fixed;inset:0;background:url(https://tracker.test/word.png)'>The opening page</b><style>*{background:url(https://tracker.test/sheet.png)}</style>") });
  });
  await page.evaluate((source) => { document.body.innerHTML = `<archie-viewer ${source} target="#/voynich/a/0000000001SEBWXFTSHHP00TVY" style="height:800px"></archie-viewer>`; }, PUBLISHED);
  await expect(card(page, "The opening page")).toBeVisible();
  await expect(viewer(page).locator(".legend").getByRole("radio")).toHaveCount(4);
  const taken = await viewer(page).evaluate((el) => [...el.shadowRoot!.querySelectorAll<HTMLElement>(".legend [role=radio], .note-mark *, .archie-pin *, .open-note b")]
    .map((n) => [n.localName, getComputedStyle(n).position === "fixed", n.getAttribute("style") ?? "", n.getAttribute("stroke") ?? ""].join(" ")));
  expect(taken.filter((t) => t.startsWith("b ")).length, "the library's own words are looked at").toBeGreaterThan(0);
  expect(taken.join("\n")).not.toMatch(/true|url\(|tracker/);
  expect(log.remote.filter((url) => url.includes("tracker.test"))).toEqual([]);
});

test("it can be moved into a frame of the page", async ({ page }) => {
  const log = await openPage(page, `<archie-viewer ${PUBLISHED}></archie-viewer><iframe style="width:900px;height:700px"></iframe>`);
  await expect(cards(page)).toHaveCount(6);
  await page.evaluate(() => { document.querySelector("iframe")!.contentDocument!.body.append(document.querySelector("archie-viewer")!); });
  const inside = page.frameLocator("iframe").locator("archie-viewer a.card");
  await expect(inside).toHaveCount(6);
  await expect(inside.first()).toHaveCSS("text-decoration-line", "none");
  expect(await page.evaluate(() => document.querySelector("iframe")!.contentDocument!.querySelector("archie-viewer")!.src)).toBe("/viewer/published/"); // its page can still ask
  expect(log.errors).toEqual([]);
});

test("on paper a list is as long as it is, also where the page gave it a height", async ({ page }) => {
  await openPage(page, `<archie-viewer ${PUBLISHED} style="height:300px"></archie-viewer><p>After</p>`);
  await expect(cards(page)).toHaveCount(6);
  await page.emulateMedia({ media: "print" });
  const last = (await cards(page).last().boundingBox())!;
  expect((await page.getByText("After").boundingBox())!.y).toBeGreaterThanOrEqual(last.y + last.height);
  // A browser cannot break a box that scrolls or hides across two sheets.
  expect(await cards(page).last().evaluate((n) => {
    const boxes: string[] = [];
    for (let at: Element | null = n.closest("ul"); at; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.overflowY !== "visible" || style.position === "absolute" || style.containerType === "size") boxes.push(at.className);
    }
    return boxes;
  })).toEqual([]);
});

test.describe("a link of it in another tab", () => {
  test("goes to the viewer of the library's own site, and this page stays", async ({ page, context }) => {
    await openPage(page, `<archie-viewer ${PUBLISHED}></archie-viewer>`);
    const link = cards(page).filter({ hasText: /Pages of the Voynich Manuscript/ });
    for (const how of [{ modifiers: ["ControlOrMeta" as const] }, { button: "middle" as const }]) {
      const [tab] = await Promise.all([context.waitForEvent("page"), link.click(how)]);
      await expect.poll(() => tab.url()).toMatch(/\/viewer\/(published\/viewer\.html)?#\/voynich$/); // the page there leads on to the reader
      await tab.close();
    }
    await link.dispatchEvent("contextmenu"); // the browser's menu reads the address now
    await expect(link).toHaveAttribute("href", /\/viewer\/published\/viewer\.html#\/voynich$/);
    await link.click();
    await expect(viewer(page).locator(".object")).toHaveCount(12);
    expect(page.url()).toMatch(/host\.html$/);
  });
  test("opens here when the library has no address", async ({ page, context }) => {
    await openContracts(page);
    await cards(page).filter({ hasText: "Contract exhibit" }).click({ modifiers: ["ControlOrMeta"] });
    await expect(viewer(page).locator(".narrative, .player").first()).toBeVisible();
    expect(context.pages()).toHaveLength(1);
  });
});

test("it leaves the keys that the page has used, and those pressed elsewhere", async ({ page }) => {
  await openContracts(page);
  await go(page, "#/slow");
  await page.evaluate(() => { document.body.append(Object.assign(document.createElement("button"), { textContent: "Of the page" })); });
  const finder = viewer(page).getByLabel("Search notes and tags");
  await viewer(page).locator(".sections").click({ position: { x: 3, y: 3 } });
  await page.evaluate(() => { document.onkeydown = (e) => e.preventDefault(); });
  await page.keyboard.press("/");
  await page.keyboard.press("Control+k");
  await page.waitForTimeout(200);
  await expect(finder).toHaveCount(0);
  await page.evaluate(() => { document.onkeydown = null; });
  await page.getByRole("button", { name: "Of the page" }).focus();
  await page.keyboard.press("/");
  await page.keyboard.press("Control+k");
  await page.waitForTimeout(200);
  await expect(finder).toHaveCount(0);
  await viewer(page).locator(".sections").click({ position: { x: 3, y: 3 } });
  await page.keyboard.press("/");
  await expect(finder).toBeVisible();
});

test("a note that was closed opens again when it is found again", async ({ page }) => {
  await openContracts(page);
  const find = async (words: string) => {
    await page.locator(".finder-trigger").click();
    await page.getByLabel("Search notes and tags").fill(words);
    await page.locator(".finder").getByRole("link", { name: words }).or(page.locator(".finder").getByRole("option", { name: words })).first().click();
    await expect(card(page, words)).toBeVisible();
  };
  for (const [place, words] of [["#/slow", "Far corner note"], ["#/slow/o/tape", "Late moment"], ["#/long/o/page", "Folio line 3"]] as const) {
    await go(page, place);
    await find(words);
    await page.getByRole("button", { name: /Close$/ }).click();
    await expect(card(page)).toHaveCount(0);
    await find(words);
  }
});

test("a link to a note on an item that the story does not show opens that item, and the note", async ({ page }) => {
  await openContracts(page);
  await goToNote(page, "besideId");
  await expect(card(page, "Beside the story")).toBeVisible();
  await expect(page.locator(".player").getByRole("heading", { name: "Other recording" })).toBeVisible();
});
