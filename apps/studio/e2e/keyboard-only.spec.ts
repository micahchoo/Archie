// Tasks of Studio for a person who has no mouse. The keyboard does each step that is tested, and what a screen reader
// gets is read by role and name. Only the way to the page can have clicks.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { libraryButton, libraryMenu, openExport, openPlaces, toPage } from "./exhibit-pages.js";
import { forkExample } from "./fork-example.js";
import { chooseFiles, chooseFolder } from "./from-computer.js";
import { listen } from "./listen.js";
import { openLocalArticle } from "./local-article.js";
import { toNarrative, writeSection } from "./narrative-page.js";
import { openOwnedMap } from "./owned-map.js";
import { outputFolder } from "./output-folder.js";
import { persistedTargets } from "./persisted-targets.js";
import { makeWav } from "./wav.js";

/** Press Tab until this has the focus, as a person does who looks for it. */
async function tabTo(page: Page, what: ReturnType<Page["locator"]>, key = "Tab", most = 80): Promise<void> {
  for (let i = 0; i < most; i++) {
    if (await what.evaluateAll((all) => all.some((el) => el === (el.getRootNode() as Document | ShadowRoot).activeElement))) return;
    await page.keyboard.press(key);
  }
  throw new Error(`${most} times ${key}, and it never had the focus`);
}

async function openRecording(page: Page, seconds: number): Promise<void> {
  const dir = outputFolder("recording");
  writeFileSync(`${dir}/clip.wav`, makeWav(8_000 * seconds));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: /^1 clip\b/ }).click();
  await expect(page.getByRole("button", { name: "Play" })).toBeEnabled();
}

test("captions are added from a button that Tab reaches", async ({ page }) => {
  await openRecording(page, 20);
  const chooser = page.waitForEvent("filechooser"); // early: the browser must hear of it before the key
  await tabTo(page, page.getByRole("button", { name: "Add captions" }));
  await page.keyboard.press("Enter");
  await (await chooser).setFiles({ name: "a.vtt", mimeType: "text/vtt", buffer: Buffer.from("WEBVTT\n\n00:01.000 --> 00:02.000\nHello\n") });
  await expect(page.getByText(/Added 1 note from your captions/)).toBeVisible();
});

test("a recording goes to a time with the keys of a slider, and a note is made there", async ({ page }) => {
  await openRecording(page, 180);
  const place = page.getByRole("slider", { name: "Place in the recording" });
  await tabTo(page, place);
  const says = (text: string) => expect(place).toHaveAttribute("aria-valuetext", text);
  await says("0:00 of 3:00");
  for (const [key, text] of [["ArrowRight", "0:05"], ["ArrowUp", "0:10"], ["ArrowLeft", "0:05"], ["ArrowDown", "0:00"], ["ArrowLeft", "0:00"], ["PageUp", "1:00"], ["End", "3:00"], ["PageDown", "2:00"], ["Home", "0:00"], ["PageUp", "1:00"]] as const) {
    await page.keyboard.press(key);
    await says(`${text} of 3:00`);
  }
  await page.keyboard.press("n");
  await expect(page.getByRole("list", { name: "Notes on this item" }).getByRole("textbox").first()).toBeVisible();
  await expect(page.locator("fieldset.time input").first()).toHaveValue("1:00");
});

/** What has the focus, also inside the reader: its name, and where it is. */
const focused = (page: Page) => page.evaluate(() => {
  let at = document.activeElement;
  const reader = !!at?.closest("archie-viewer");
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  return { reader, dialog: !!document.activeElement?.closest("[role=dialog]"), name: `${at?.tagName.toLowerCase()} ${(at?.getAttribute("aria-label") ?? at?.textContent ?? "").replace(/\s+/g, " ").trim()}` };
});
/** One round of the open window with this key, from the button in its head back to it. */
async function round(page: Page, key: string, head = "Close"): Promise<string[]> {
  const start = page.getByRole("dialog").getByRole("button", { name: head, exact: true }).first(), inReader: string[] = [];
  await tabTo(page, start, key);
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press(key);
    const now = await focused(page);
    expect(now.dialog, `${now.name} is behind the window`).toBe(true);
    if (now.reader) inReader.push(now.name);
    if (now.name === `button ${head}` && !now.reader) return inReader;
  }
  throw new Error(`never came round: ${inReader.join(", ")}`);
}

test("Tab goes through the reader in Preview, and round again", async ({ page }) => {
  test.setTimeout(60_000); // the first preview loads the reader
  await openLocalArticle(page);
  await tabTo(page, page.getByRole("button", { name: "Preview", exact: true }), "Shift+Tab");
  await page.keyboard.press("Enter");
  const reader = page.locator("archie-viewer");
  await expect(reader.getByRole("link", { name: /^script/ })).toBeVisible({ timeout: 40_000 });
  const there = await round(page, "Tab"), back = await round(page, "Shift+Tab");
  expect(there).toEqual(expect.arrayContaining(["article", "balneological", "cosmological", "herbal", "script"].map((n) => `a ${n}`)));
  expect(back.toReversed()).toEqual(there);
  await tabTo(page, reader.getByRole("link", { name: /^script/ }));
  await page.keyboard.press("Enter");
  await expect(reader.locator(".openseadragon-canvas").first()).toBeVisible();
});

test("Tab goes through the reader in the preview of Publish", async ({ page }) => {
  test.setTimeout(60_000);
  await forkExample(page);
  await openPlaces(page);
  await tabTo(page, page.getByRole("button", { name: /preview as reader/i }));
  await page.keyboard.press("Enter");
  const share = page.locator("archie-viewer .cite-trigger");
  await expect(share).toBeVisible({ timeout: 40_000 });
  await expect(page.locator(".stage.busy")).toHaveCount(0);
  await tabTo(page, share);
  await round(page, "Tab", "Back");
  await round(page, "Shift+Tab", "Back");
});

const picture = (page: Page) => page.locator(".openseadragon-canvas").first();

test("the arrows, + and - move the picture with Box in the hand, and while a section's view is set", async ({ page }) => {
  await openLocalArticle(page);
  await expect(page.locator(".canvas-plate canvas").first()).toBeVisible();
  await tabTo(page, page.getByRole("button", { name: "Box", exact: true }));
  await page.keyboard.press("Enter");
  await tabTo(page, picture(page));
  const zoom = page.locator(".mark-tools .zoom");
  const before = await zoom.textContent();
  await page.keyboard.press("+");
  await page.keyboard.press("+");
  await expect(zoom).not.toHaveText(before!);
  await page.keyboard.press("0");
  await expect(zoom).toHaveText(before!);

  await toNarrative(page);
  await writeSection(page, "One", "The first.");
  await tabTo(page, page.getByRole("button", { name: "Set the view" }));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Use the whole image" })).toBeEnabled();
  await tabTo(page, picture(page));
  for (let i = 0; i < 6; i++) await page.keyboard.press("+");
  await tabTo(page, page.getByRole("button", { name: "Use what is on screen" }), "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Part of the image, in the frame")).toBeVisible();
});

const corner = (page: Page) => page.getByRole("button", { name: "Corner 1 of 4 of the outline. Move it with the arrow keys." });
const words = (page: Page) => page.locator(".note-editor-region textarea");
/** The stored notes of this visit: the map lies in a copy of an example, which has its own. */
const made = async (page: Page, own = 0) => (await persistedTargets(page)).slice(own);
const places = async (page: Page, own = 0) => (await made(page, own)).map((n) => n.target.selector?.value as string | undefined);
/** Press Enter on this, as soon as Tab has come to it. */
async function enterOn(page: Page, what: ReturnType<Page["locator"]>, key = "Tab") {
  await tabTo(page, what, key);
  await page.keyboard.press("Enter");
}

for (const [name, open, medium] of [["an image", openLocalArticle, "image"], ["a map", openOwnedMap, "map"]] as const) {
  test(`a note gets a place on ${name}, is moved, is written, and Undo takes it away`, async ({ page }) => {
    await open(page);
    await expect(page.locator(".canvas-plate canvas").first()).toBeVisible();
    const own = (await persistedTargets(page)).length;
    await enterOn(page, page.getByRole("button", { name: "Box", exact: true }));
    await expect(page.getByRole("status").filter({ hasText: `Draw a box on the ${medium}. Esc to stop.` })).toHaveCount(1);
    await expect(page.locator(".mark-tools .say")).toHaveText(`Draw a box on the ${medium}, or press Enter on it. Esc to stop.`);
    await tabTo(page, picture(page));
    await expect(picture(page)).toHaveAccessibleName(/Enter puts a box in the middle$/);
    await page.keyboard.press("Enter");
    await expect(corner(page)).toBeFocused();
    await expect(page.getByRole("status").filter({ hasText: `The place is in the middle of the ${medium}. The arrow keys move its corners.` })).toHaveCount(1);
    await expect.poll(() => places(page, own)).toHaveLength(1);
    const [at] = await places(page, own) as [string];
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => places(page, own)).not.toEqual([at]);
    await expect(corner(page)).toBeFocused();
    if (medium === "map") expect((await made(page, own))[0].geo).toBeTruthy();
    await tabTo(page, words(page));
    await page.keyboard.type("By hand");
    await page.keyboard.press("Escape");
    await expect.poll(async () => JSON.stringify(await persistedTargets(page))).toContain("By hand");
    await page.keyboard.press("Control+z"); // the words
    await page.keyboard.press("Control+z"); // the move
    await expect.poll(() => places(page, own)).toEqual([at]);
    await page.keyboard.press("Control+z");
    await expect.poll(() => places(page, own)).toEqual([]);
  });
}

test("Outline gives four corners, and a place that nobody moved or wrote about leaves with its note", async ({ page }) => {
  await openLocalArticle(page);
  await enterOn(page, page.getByRole("button", { name: "Outline", exact: true }));
  await enterOn(page, picture(page));
  await expect(corner(page)).toBeFocused();
  await expect.poll(() => places(page)).toEqual([expect.stringContaining("<polygon")]);
  await page.keyboard.press("Escape");
  await expect.poll(() => places(page)).toEqual([]);
});

test("Draw a place, and Place on image, put the place in the view", async ({ page }) => {
  await openLocalArticle(page);
  await enterOn(page, page.getByRole("button", { name: /Whole image/ }));
  await expect(words(page)).toBeFocused();
  await page.keyboard.type("Somewhere");
  await enterOn(page, page.getByRole("button", { name: "Draw a place" }));
  await expect(corner(page)).toBeFocused();
  await expect(words(page)).toHaveValue("Somewhere");
  await expect.poll(() => places(page)).toEqual([expect.stringMatching(/^xywh=/)]);
  await page.keyboard.press("Control+z");
  await expect.poll(() => places(page)).toEqual([undefined]);

  await page.getByLabel("Add notes from a CSV file").setInputFiles({ name: "n.csv", mimeType: "text/csv", buffer: Buffer.from("object,comment,x,y,w,h,tags\narticle,Waits here,,,,,\n") });
  await enterOn(page, page.getByRole("button", { name: "Place on image" }));
  await expect(corner(page)).toBeFocused();
  await expect.poll(() => places(page)).toHaveLength(2);
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("button", { name: "Place on image" })).toBeVisible();
});

/** The spacing that a reader may ask for (WCAG 2.2, 1.4.12). */
const WIDE_TEXT = "* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }";
test("the words for the tool in the hand are never cut", async ({ page }) => {
  await openLocalArticle(page);
  const say = page.locator(".mark-tools .say"), row = page.locator(".mark-tools");
  const cut = () => say.evaluate((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 4 // the height of the font, and not of the line, in Firefox
    || el.getBoundingClientRect().bottom > el.parentElement!.getBoundingClientRect().bottom);
  const free = (await row.boundingBox())!.height;
  for (const text of ["as it comes", "wide"]) {
    if (text === "wide") await page.addStyleTag({ content: WIDE_TEXT });
    for (const [tool, words] of [["Box", "Esc to stop."], ["Outline", "press the first one or Enter."]] as const) {
      await enterOn(page, page.getByRole("button", { name: tool, exact: true }), tool === "Box" && text === "wide" ? "Shift+Tab" : "Tab"); // back only from a tool: at the start of the page Firefox leaves it, and Chromium goes round
      await expect(say).toContainText(words);
      expect(await cut(), `${tool}, text ${text}`).toBe(false);
      if (text !== "wide") expect((await row.boundingBox())!.height, "the picture stays where it is").toBe(free);
    }
  }
});

for (const [name, open] of [["one group of notes", openLocalArticle], ["readings", forkExample]] as const) {
  test(`at 200 % and 400 % each tool that has the focus is seen, on an item with ${name}`, async ({ page }) => {
    await open(page);
    const row = page.locator(".mark-tools");
    await expect(row).toBeVisible();
    for (const [width, height] of [[640, 400], [320, 640]] as const) { // of a window that is 1280 wide
      await page.setViewportSize({ width, height });
      // The page arranges itself in the first frame of a new size. So both are measured in one moment after it.
      await page.evaluate(() => new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(painted))));
      const [box, plate] = await page.evaluate(() => [".mark-tools", ".canvas-plate"].map((s) => document.querySelector(s)!.getBoundingClientRect().toJSON() as DOMRect)) as [DOMRect, DOMRect];
      expect(plate.y, "the row lies over the picture").toBeGreaterThanOrEqual(box.y + box.height - 1);
      for (const button of await row.locator("button:visible, select").all()) {
        if (await button.isDisabled()) continue; // "Fit", when the new size shows all of it already
        await tabTo(page, button, "Shift+Tab");
        const at = (await button.boundingBox())!, said = `${await button.innerText()} at ${width}`;
        expect(at.x, said).toBeGreaterThanOrEqual(box.x);
        expect(at.x + at.width, said).toBeLessThanOrEqual(box.x + box.width);
        expect(at.y + at.height, said).toBeLessThanOrEqual(box.y + box.height);
      }
    }
  });
}

test("what a tool needs is told once", async ({ page }) => {
  await openLocalArticle(page);
  await expect(page.locator(".canvas-plate canvas").first()).toBeVisible();
  const news = await listen(page), told: string[] = [];
  const hints = async () => { told.push(...(await news()).filter((t) => /middle|Enter|Esc/.test(t))); return told; };
  const outline = "Press each corner. To finish, press the first one or Enter.", box = "Draw a box on the image. Esc to stop."; // Enter is in the name of the picture, which comes next
  await enterOn(page, page.getByRole("button", { name: "Outline", exact: true }));
  await expect.poll(hints).toEqual([outline]);
  await enterOn(page, page.getByRole("button", { name: "Box", exact: true }), "Shift+Tab");
  await expect.poll(hints).toEqual([outline, box]);
  await enterOn(page, picture(page));
  await expect(corner(page)).toBeFocused();
  await page.waitForTimeout(1500); // a second message would come late
  expect(await hints()).toEqual([outline, box, "The place is in the middle of the image. The arrow keys move its corners."]);
});

test("how far in the picture is, is told once, when it has come to rest", async ({ page }) => {
  await openLocalArticle(page);
  await expect(page.locator(".canvas-plate canvas").first()).toBeVisible();
  const news = await listen(page), told: string[] = [];
  const zooms = async () => { told.push(...(await news()).filter((t) => t.startsWith("Zoom"))); return told; };
  await tabTo(page, picture(page));
  await page.waitForTimeout(1500);
  expect(await zooms(), "how it opens is no news").toEqual([]);
  for (let i = 0; i < 4; i++) await page.keyboard.press("+");
  await page.waitForTimeout(2500);
  expect(await zooms()).toEqual([expect.stringMatching(/^Zoom [\d.]+×$/)]);
  await page.keyboard.press("0");
  await page.waitForTimeout(2500);
  expect((await zooms()).slice(1)).toEqual(["Zoom 1×"]);
});

test("Enter on a mark opens its note, also with Box in the hand", async ({ page }) => {
  await forkExample(page);
  const pin = page.locator(".marker-pin").nth(1);
  await expect(pin).toBeVisible();
  const before = (await persistedTargets(page)).length;
  await enterOn(page, page.getByRole("button", { name: "Box", exact: true }));
  await enterOn(page, page.getByRole("button", { name: "View whole object" }));
  await expect(words(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(words(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Box", exact: true })).toHaveAttribute("aria-pressed", "true");
  await pin.focus();
  await page.keyboard.press("Enter");
  await expect(words(page)).toBeVisible();
  expect(await persistedTargets(page)).toHaveLength(before);
});

test("each stop of Tab on an open note has a name", async ({ page }) => {
  await forkExample(page);
  await enterOn(page, page.locator(".note-opt").first());
  const last = page.getByRole("button", { name: "The whole outline. Move it with the arrow keys." });
  await expect(last).toBeVisible();
  await tabTo(page, picture(page), "Shift+Tab");
  const stops: string[] = [];
  for (let i = 0; i < 12 && !(await last.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
    stops.push((await focused(page)).name);
  }
  expect(stops.filter((s) => !/ \S/.test(s))).toEqual([]);
  expect(stops.at(-1)).toContain("The whole outline");
});

test("in forced colours the tool in the hand looks different from the other", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await openLocalArticle(page);
  const look = (name: string) => page.getByRole("button", { name, exact: true }).evaluate((n) => { const c = getComputedStyle(n); return `${c.borderColor} ${c.backgroundColor}`; });
  expect(await look("Box")).toBe(await look("Outline"));
  await enterOn(page, page.getByRole("button", { name: "Outline", exact: true }));
  expect(await look("Outline")).not.toBe(await look("Box"));
});

test("in forced colours a window, a menu and a drawer have an edge", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await openLocalArticle(page);
  const edge = (box: Locator) => box.evaluate((n) => { const c = getComputedStyle(n); return `${c.borderLeftStyle} ${parseFloat(c.borderLeftWidth) > 0} ${c.borderLeftColor !== c.backgroundColor}`; });
  await page.getByRole("button", { name: /New reading/i }).click();
  expect(await edge(page.getByRole("dialog", { name: "Readings" }))).toBe("solid true true");
  await page.keyboard.press("Escape");
  await page.goto("/studio/#/");
  await libraryMenu(page, "Library details…");
  expect(await edge(page.locator(".drawer"))).toBe("solid true true");
  await page.keyboard.press("Escape");
  await libraryButton(page).click();
  expect(await edge(page.getByRole("menu"))).toBe("solid true true");
});

test("each window of Export has the name of its heading, and its end is told", async ({ page }) => {
  await page.addInitScript(() => { delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker; }); // a download, which can be seen here
  await forkExample(page);
  await openExport(page);
  const named = (name: string) => page.getByRole("dialog", { name, exact: true });
  await expect(named("Export a copy")).toBeVisible();
  await enterOn(page, page.locator('[data-export="zip"]'));
  await expect(named("Share a working copy")).toBeVisible();
  const saved = page.waitForEvent("download");
  await enterOn(page, page.getByRole("button", { name: "Save copy" }));
  await saved;
  await expect(named("Your working copy is saved.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your working copy is saved." })).toBeFocused();
  // The heading is before the first button: the way back from there does not leave the window either.
  await page.keyboard.press("Shift+Tab");
  expect((await focused(page)).dialog).toBe(true);
});

test("the windows Save and Move say what they warn of when they open", async ({ page }) => {
  await page.addInitScript(() => { delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker; delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker; });
  await openLocalArticle(page);
  await page.keyboard.press("Control+s");
  await expect(page.getByRole("dialog", { name: "Save your library" })).toHaveAccessibleDescription(/can show where they were made/);
  await page.keyboard.press("Escape");

  await toNarrative(page);
  await writeSection(page, "One", "The first.");
  await toPage(page, "Items");
  await enterOn(page, page.getByRole("button", { name: "Select", exact: true }));
  await enterOn(page, page.locator("[data-plate-id]").first());
  await enterOn(page, page.getByRole("button", { name: "More for the selected items" }));
  await enterOn(page, page.getByRole("menuitem", { name: "Move to another exhibit…" }), "ArrowDown");
  const dialog = page.getByRole("dialog", { name: "Move 1 item" });
  await expect(dialog).toHaveAccessibleDescription(/old web addresses, and links to them stop working/);
  await expect(dialog.getByRole("button", { name: "Move 1 item" })).toHaveAccessibleDescription(/section/);
});

test("Undo is told, and the focus stays on something", async ({ page }) => {
  await openLocalArticle(page);
  const news = await listen(page), undo = page.locator("[data-undo]"), told: string[] = [];
  const undone = async () => { told.push(...(await news()).filter((t) => t.startsWith("Undone"))); return told; };
  await enterOn(page, page.getByRole("button", { name: "Turn right" }));
  await expect(undo).toBeVisible();
  await enterOn(page, undo);
  await expect.poll(undone).toEqual([expect.stringMatching(/^Undone: Turned “article” to the right/)]);
  await expect(page.getByRole("button", { name: "Turn right" })).toBeFocused();
  await tabTo(page, page.getByRole("checkbox", { name: /Hide/ }));
  await page.keyboard.press("Space");
  await expect(undo).toBeVisible();
  await enterOn(page, undo);
  await expect.poll(undone).toHaveLength(2);
  expect((await focused(page)).name).not.toMatch(/^body/);
});

test("after Undo of a hide the focus is at the item, also where the column of items has no room", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openLocalArticle(page);
  const hide = page.getByRole("checkbox", { name: /Hide/ });
  await tabTo(page, hide, "Tab", 200);
  await page.keyboard.press("Space");
  const undo = page.locator("[data-undo]");
  await expect(undo).toBeVisible();
  await tabTo(page, undo, "Tab", 200);
  await page.keyboard.press("Enter");
  await expect(hide).not.toBeChecked();
  await expect(page.getByRole("heading", { name: "About this image" })).toBeFocused();
  await page.keyboard.press("Tab");
  expect((await focused(page)).name).toBe("button Turn left");
});

test("the keys of one character can be turned off, and stay off", async ({ page }) => {
  await openLocalArticle(page);
  const box = page.getByRole("button", { name: "Box", exact: true });
  await expect(box).toBeVisible();
  await page.keyboard.press("?");
  await tabTo(page, page.getByRole("dialog", { name: "Keyboard shortcuts" }).getByRole("checkbox", { name: /one character/ }));
  await page.keyboard.press("Space");
  await page.keyboard.press("Escape");
  const nothing = async () => {
    for (const key of ["b", "]", "?"]) { await page.waitForTimeout(800); await page.keyboard.press(key); } // a pause, or it is a word
    await expect(box).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("textbox", { name: "Item name" })).toHaveValue("article");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };
  await nothing();
  await page.reload();
  await expect(box).toBeVisible();
  await nothing();
});

test("the button Select says once what it does", async ({ page }) => {
  await forkExample(page);
  await toPage(page, "Items");
  await enterOn(page, page.getByRole("button", { name: "Select", exact: true }));
  await expect(page.getByRole("button", { name: "Done", exact: true })).toBeFocused();
  await expect(page.getByRole("button", { name: "Done", exact: true })).not.toHaveAttribute("aria-pressed");
});

test.describe("at 200 percent", () => {
  test.use({ viewport: { width: 640, height: 400 } });

  test("Play and the time of a recording with captions can be seen, and Tab goes down the screen", async ({ page }) => {
    await openRecording(page, 20);
    await page.getByLabel("Add captions from a file").setInputFiles({ name: "a.vtt", mimeType: "text/vtt", buffer: Buffer.from("WEBVTT\n\n00:01.000 --> 00:02.000\nHello\n") });
    await expect(page.getByRole("group", { name: "Download captions" })).toBeVisible();
    const seen = (what: Locator) => what.evaluate((el) => {
      el.scrollIntoView({ block: "nearest" });
      const b = el.getBoundingClientRect();
      return [0.1, 0.5, 0.9].every((at) => el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height * at)));
    });
    for (const what of [page.getByRole("button", { name: "Play" }), page.locator(".transport .time")]) expect(await seen(what)).toBe(true);
    const tops = await page.locator(".av").evaluate((av) => [...av.querySelectorAll<HTMLElement>(".transport button, .markbar button")].map((b) => { const r = b.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }));
    for (const [i, top] of tops.entries()) if (i > 0) expect(top, JSON.stringify(tops)).toBeGreaterThan(tops[i - 1]! - 8);
  });

  test("the window with the item of a section has the focus when it opens", async ({ page }) => {
    await openLocalArticle(page);
    await toNarrative(page);
    await writeSection(page, "One", "Words");
    await page.getByRole("button", { name: /Show or change$/ }).press("Enter");
    await expect(page.getByRole("dialog", { name: "What section 1 shows" }).getByRole("button", { name: "Back to the text" })).toBeFocused();
  });

  test("the line with Undo does not cover what has the focus at the end of the page", async ({ page }) => {
    await openLocalArticle(page);
    await toPage(page, "Items");
    await page.getByRole("button", { name: /^Details/ }).first().click();
    const drawer = page.getByRole("dialog", { name: "Item details" });
    await drawer.getByPlaceholder("Name this item").fill("Another name");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(page.locator(".undo-card")).toBeVisible();
    const start = page.getByRole("button", { name: "Start the narrative" });
    await tabTo(page, start);
    const [last, card] = [(await start.boundingBox())!, (await page.locator(".undo-card").boundingBox())!];
    expect(last.y + last.height).toBeLessThanOrEqual(card.y);
  });
});

test("the examples of Format close when the author goes on in the text", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole("button", { name: /Whole image/ }).click();
  const text = page.locator(".note-editor-region").getByRole("textbox").first(), help = page.getByRole("dialog", { name: /^Type these signs/ });
  await page.getByRole("button", { name: "Format", exact: true }).press("Enter");
  await expect(help).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(help.getByRole("button", { name: "Close" })).toBeFocused();
  await text.focus(); // as Tab does, wherever the text stands
  await expect(help).toBeHidden();
  await expect(text).toBeFocused();
});

test("a pause in writing is not told, and a problem with the storage is", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole("button", { name: /Whole image/ }).click();
  const text = page.locator(".note-editor-region").getByRole("textbox").first(), line = page.locator(".safety-state");
  await text.fill("One");
  await expect(line).toHaveText("Only in this browser, not in a file");
  await page.waitForTimeout(700);
  const told = await listen(page);
  for (const more of ["Two", "Three", "Four"]) {
    await text.pressSequentially(` ${more}`);
    await expect(line).toHaveText(/^Saving…/);
    await expect(line).toHaveText("Only in this browser, not in a file");
  }
  expect((await told()).filter((t) => /Sav|Only in/.test(t))).toEqual([]);
  await page.keyboard.press("ControlOrMeta+s"); // who asks gets an answer
  await expect.poll(async () => (await told()).filter((t) => /^Only in this browser/.test(t)).length).toBeGreaterThan(0);
});

test("the last item in Item details, and the end of Select, leave the focus where the author was", async ({ page }) => {
  await page.goto("/studio/");
  await page.getByRole("button", { name: "New exhibit" }).click();
  const picture = readFileSync("public/voynich/script.jpg");
  await chooseFiles(page, ["one", "two", "three"].map((name) => ({ name: `${name}.jpg`, mimeType: "image/jpeg", buffer: picture })));
  await page.getByRole("textbox", { name: "Exhibit title" }).fill("Scans");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: /^Details/ }).first().click();
  const next = page.getByRole("dialog", { name: "Item details" }).getByRole("button", { name: "Next item" });
  await next.focus();
  for (let i = 0; i < 40 && (await next.getAttribute("aria-disabled")) !== "true"; i++) await page.keyboard.press("Enter");
  await expect(next).toHaveAttribute("aria-disabled", "true");
  await expect(next).toBeFocused();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.locator("main [data-plate-id]").first().press("Enter");
  await page.getByRole("spinbutton", { name: /position/i }).focus();
  await page.keyboard.press("Escape"); // nothing is chosen
  await expect(page.getByRole("button", { name: /^Select all/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Select", exact: true })).toBeFocused();
});
