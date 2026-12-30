// Where a first-time author got stuck: words typed on a recording that went nowhere, an Undo out of sight, and an
// outline that was hard to correct.
import { writeFileSync } from "node:fs";
import { devices, expect, test, type Page } from "@playwright/test";
import { drawBox, reshape, takeBox } from "./draw-box.js";
import { chooseFolder } from "./from-computer.js";
import { openLocalArticle } from "./local-article.js";
import { outputFolder } from "./output-folder.js";
import { expectNoteSaved, persistedTargets } from "./persisted-targets.js";
import { makeWav } from "./wav.js";

const editor = (page: Page) => page.locator(".note-editor-region");
const comment = (page: Page) => editor(page).getByRole("textbox").first();
const cards = (page: Page) => page.getByRole("list", { name: "Notes on this item" }).locator(".note-opt");
const item = (page: Page, at: number) => page.getByRole("navigation", { name: "All items" }).locator("[data-obj-id]").nth(at);
const name = (page: Page) => page.getByRole("textbox", { name: "Item name" });
const press = (page: Page, label: string | RegExp) => page.getByRole("button", { name: label }).click();
const zoomOf = async (page: Page) => Number((await page.locator(".mark-tools .zoom").innerText()).replace(/[^\d.]/g, ""));

async function openRecording(page: Page) {
  const dir = outputFolder("first-author-walk");
  writeFileSync(`${dir}/clip.wav`, makeWav(160_000)); // 20 s
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, dir);
  await press(page, /Create exhibit/);
  await press(page, /^1 clip\b/);
  await expect(page.getByRole("button", { name: "Play" })).toBeEnabled();
}
async function dragOnWaveform(page: Page, from: number, to: number) {
  const wave = page.locator(".wave");
  await expect(wave.locator("canvas").first()).toBeAttached();
  const box = (await wave.boundingBox())!;
  await drawBox(page, [box.x + box.width * from, box.y + box.height / 2], [box.x + box.width * to, box.y + box.height / 2]);
}
/** Draw a box on the picture: the parts of the canvas from the left and from the top. */
async function draw(page: Page, [x0, y0, x1, y1]: readonly [number, number, number, number]) {
  const plate = (await page.locator(".canvas-plate").boundingBox())!;
  await takeBox(page);
  await drawBox(page, [plate.x + plate.width * x0, plate.y + plate.height * y0], [plate.x + plate.width * x1, plate.y + plate.height * y1]);
  await expect(comment(page)).toBeFocused();
}
const place = async (page: Page): Promise<number[]> => (await persistedTargets(page))[0]!.target.selector.value.match(/[\d.]+/g).map(Number);

const WORDS = "In 1931, no boat or bin"; // with the letters that are shortcuts of the player
for (const [how, make] of [
  ["a drag on the waveform", (page: Page) => dragOnWaveform(page, 0.2, 0.5)],
  ["Add note", (page: Page) => press(page, /^Add note/)],
  ["Whole recording", (page: Page) => press(page, /Whole recording/)],
  ["Mark start, then Add note", async (page: Page) => {
    await press(page, "Mark start");
    await press(page, "Play");
    await expect(page.getByRole("button", { name: /Add note \(0:00 → 0:0[1-9]\)/ })).toBeVisible();
    await press(page, "Pause");
    await press(page, /^Add note/);
  }],
] as const) test(`on a recording, the words typed after ${how} are in the note`, async ({ page }) => {
  await openRecording(page);
  await make(page);
  await expect(editor(page)).toBeVisible();
  await page.keyboard.type(WORDS);
  await expect(comment(page)).toHaveValue(WORDS);
  await expect(cards(page)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible(); // it did not start
  await page.keyboard.press("Tab");
  await expectNoteSaved(page, WORDS);
});

test("a note that is opened, or gets another place, has the cursor in its text", async ({ page }) => {
  await openRecording(page);
  await dragOnWaveform(page, 0.2, 0.5);
  await page.keyboard.type("One");
  await page.keyboard.press("Escape");
  for (const open of [() => cards(page).click(), () => page.locator(".av button.bar").click()]) {
    await open();
    await page.keyboard.type(" nib");
    await page.keyboard.press("Escape");
    await expect(cards(page)).toHaveCount(1);
  }
  await expect(cards(page)).toContainText("One nib nib");
  await cards(page).click();
  await press(page, "Use the whole recording");
  await page.keyboard.type(" bin");
  await expect(comment(page)).toHaveValue("One nib nib bin");

  await openLocalArticle(page);
  await draw(page, [0.45, 0.3, 0.55, 0.4]);
  await page.keyboard.type("Leaf");
  await press(page, "Draw it again");
  const plate = (await page.locator(".canvas-plate").boundingBox())!;
  await drawBox(page, [plate.x + plate.width * 0.45, plate.y + plate.height * 0.5], [plate.x + plate.width * 0.55, plate.y + plate.height * 0.6]);
  await expect(comment(page)).toBeFocused(); // the drawing engine tells of a new outline 60 ms after the hand lets go
  await page.keyboard.type("s");
  await expect(comment(page)).toHaveValue("Leafs");
  await page.keyboard.press("Escape");
  await page.locator(".marker-pin").click();
  await page.keyboard.type("x");
  await page.keyboard.press("Backspace"); // it deletes the letter, not the note
  await expect(comment(page)).toHaveValue("Leafs");
  await expect(cards(page)).toHaveCount(1);
});

test("on a phone too, a note on a recording has the cursor in its text", async ({ browser, baseURL }) => {
  const { viewport, userAgent, hasTouch, isMobile } = devices["Pixel 7"];
  const context = await browser.newContext({ viewport, userAgent, hasTouch, isMobile, baseURL: baseURL! });
  const page = await context.newPage();
  await openRecording(page);
  await page.getByRole("button", { name: /^Add note/ }).tap();
  await expect(comment(page)).toBeFocused();
  await context.close();
});

test("Undo and Redo of a note on another item go there, and the button names the item first", async ({ page }) => {
  await openLocalArticle(page);
  await press(page, /Whole image/);
  await page.keyboard.type("On the first");
  await page.keyboard.press("Tab");
  const first = await name(page).inputValue();
  await item(page, 1).click();
  await expect(name(page)).not.toHaveValue(first);
  const second = await name(page).inputValue();
  await press(page, `Undo note change on “${first}”`);
  await expect(name(page)).toHaveValue(first);
  await expect(comment(page)).toHaveValue("");

  // A note that goes away again cannot be opened: then a line says it.
  await item(page, 1).click();
  await press(page, `Undo note change on “${first}”`);
  await expect(name(page)).toHaveValue(first);
  await expect(cards(page)).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: `Undo removed a note from “${first}”.` })).toBeVisible();

  await item(page, 1).click();
  await press(page, `Redo note change on “${first}”`);
  await expect(name(page)).toHaveValue(first);
  await expect(editor(page)).toBeVisible();
  await item(page, 1).click();
  await expect(name(page)).toHaveValue(second);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(comment(page)).toHaveValue("On the first");
  await expect(page.getByRole("button", { name: "Undo note change", exact: true })).toBeEnabled(); // it is here now
});

test("a note that is deleted on a recording comes back with the Undo button there", async ({ page }) => {
  await openRecording(page);
  await dragOnWaveform(page, 0.2, 0.5);
  await page.keyboard.type("The bell");
  await page.keyboard.press("Tab");
  await press(page, "Delete note");
  await expect(cards(page)).toHaveCount(0);
  await press(page, "Undo note change");
  await expect(cards(page)).toContainText("The bell");
  await press(page, "Redo note change");
  await expect(cards(page)).toHaveCount(0);
});

test("the outline moves by its line and by its button; a drag inside it moves the picture, also when it fills the window", async ({ page }) => {
  await openLocalArticle(page);
  await draw(page, [0.45, 0.3, 0.55, 0.5]);
  await page.keyboard.type("Here");
  await page.keyboard.press("Tab");
  await expectNoteSaved(page, "Here");
  const was = await place(page) as [number, number, number, number];
  const corner = (n: number) => page.getByRole("button", { name: new RegExp(`^Corner ${n} of 4`) });
  const middle = async (n: number) => { await corner(n).hover(); const b = (await corner(n).boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  await reshape(page); // with Box in the hand, a drag draws a new note
  const [a, c] = [await middle(1), await middle(3)];

  await drawBox(page, [a.x, (a.y + c.y) / 2], [a.x + 50, (a.y + c.y) / 2 + 20]);
  await expect.poll(async () => (await place(page))[0]! > was[0] + 1).toBe(true);
  const moved = await place(page) as [number, number, number, number];
  expect(moved[1]).toBeGreaterThan(was[1]);
  expect(moved[2]).toBeCloseTo(was[2], 1);
  expect(moved[3]).toBeCloseTo(was[3], 1);
  await expect(comment(page)).toHaveValue("Here");

  const grip = page.getByRole("button", { name: /^The whole outline/ });
  await grip.focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await place(page))[1]! < moved[1]).toBe(true);
  await press(page, "Undo note change");
  await expect.poll(() => place(page)).toEqual(moved);

  // Inside: near, and then with the outline all round the window.
  for (const notches of [0, 8]) {
    const [p, q] = [await middle(1), await middle(3)], at = [(p.x + q.x) / 2, (p.y + q.y) / 2] as const;
    await page.mouse.move(...at);
    for (let n = 0; n < notches; n++) { await page.mouse.wheel(0, -200); await page.waitForTimeout(80); }
    await page.waitForTimeout(1300);
    const before = (await corner(1).evaluate((b) => b.getBoundingClientRect().x));
    await drawBox(page, at, [at[0] + 60, at[1] + 40]);
    await expect.poll(async () => (await corner(1).evaluate((b) => b.getBoundingClientRect().x)) - before).toBeGreaterThan(40);
    expect(await place(page)).toEqual(moved);
  }
});

test("the corners of the open note are free, also when another note has the same place", async ({ page }) => {
  await openLocalArticle(page);
  for (const text of ["one", "two", "three"]) {
    await draw(page, [0.45, 0.3, 0.55, 0.5]);
    await page.keyboard.type(text);
    await page.keyboard.press("Escape");
  }
  await press(page, "Box"); // put it away: in the hand, there are no corners, and a drag can begin on a number
  await cards(page).last().click();
  for (const n of [1, 2, 3, 4]) await page.getByRole("button", { name: new RegExp(`^Corner ${n} of 4`) }).hover({ timeout: 4000 }); // fails when something else takes the pointer
  const pins = await page.locator(".marker-pin").all();
  expect(pins).toHaveLength(3);
  for (const pin of pins) await pin.hover({ timeout: 4000 }); // and the numbers can still be pressed
});

test("a note opened from the list keeps its surroundings in view, and Fit shows the whole picture again", async ({ page }) => {
  await openLocalArticle(page);
  const plate = (await page.locator(".canvas-plate").boundingBox())!;
  await draw(page, [0.47, 0.4, 0.53, 0.46]);
  await page.keyboard.press("Escape");
  await expect.poll(() => zoomOf(page)).toBe(1);
  await cards(page).click();
  await expect.poll(() => zoomOf(page)).toBeGreaterThan(1.5);
  await reshape(page);
  const corner = (n: number) => page.getByRole("button", { name: new RegExp(`^Corner ${n} of 4`) });
  await corner(1).hover();
  const [a, c] = [(await corner(1).boundingBox())!, (await corner(3).boundingBox())!];
  expect((c.x - a.x) / plate.width).toBeLessThan(0.5);
  expect((c.y - a.y) / plate.height).toBeLessThan(0.5);
  await press(page, "Fit");
  await expect.poll(() => zoomOf(page)).toBe(1);
  await expect(comment(page)).toBeVisible(); // the note stays open
});

test("Fit brings back a picture that was moved and not enlarged", async ({ page }) => {
  await openLocalArticle(page);
  await draw(page, [0.47, 0.4, 0.53, 0.46]);
  await page.keyboard.press("Escape"); // the note closes
  await page.keyboard.press("Escape"); // and the tool leaves the hand
  const left = async () => (await page.locator(".marker-pin").boundingBox())!.x;
  const plate = (await page.locator(".canvas-plate").boundingBox())!, before = await left(), y = plate.y + plate.height * 0.6;
  await page.mouse.move(plate.x + plate.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(plate.x + plate.width * 0.8, y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(left).toBeGreaterThan(before + 40);
  expect(await zoomOf(page)).toBe(1);
  await press(page, "Fit");
  await expect.poll(async () => Math.abs(await left() - before)).toBeLessThan(3);
});

test("on a phone, a box that was drawn roughly can be corrected without a search in the sheet", async ({ page }) => {
  await openLocalArticle(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  await draw(page, [0.45, 0.4, 0.6, 0.5]);
  await expect(comment(page)).toBeVisible();
  const move = page.getByRole("button", { name: "Move or resize it" }), box = (await move.boundingBox())!, done = (await page.getByRole("button", { name: "Done", exact: true }).boundingBox())!;
  expect(box.y + box.height / 2).toBeLessThan(done.y); // the bar with Done stays over the end of the sheet
  await move.click();
  await expect(page.getByRole("button", { name: /^Corner 1 of 4/ })).toBeVisible();
});

test("the keys have the names of this keyboard", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { value: "Win32" }));
  await openLocalArticle(page);
  await press(page, /Whole image/);
  await expect(page.getByRole("button", { name: "Cite a note, item or exhibit Ctrl+K" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo note change" })).toHaveAttribute("title", /\(Ctrl\+Z\)/);
  await page.keyboard.press("Escape");
  await page.keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(help).toContainText("Ctrl+Shift+Z");
  expect(await page.locator("body").evaluate((b) => b.innerText + [...b.querySelectorAll("[title]")].map((e) => (e as HTMLElement).title).join())).not.toMatch(/[⌘⇧]/);
});

// ── What a second reviewer found: a press or a word that goes to the wrong place. Real pointer moves, and typing at once.

const cornerAt = async (page: Page, n: number) => {
  const c = page.getByRole("button", { name: new RegExp(`^Corner ${n} of 4`) });
  await c.hover(); // waits until the picture stands still
  const b = (await c.boundingBox())!;
  return [b.x + b.width / 2, b.y + b.height / 2] as const;
};
const cornersAt = (page: Page) => page.getByRole("button", { name: /^Corner/ }).evaluateAll((all) => all.map((c) => { const b = c.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y)]; }));

test("after a corner is dragged, the words go on in the text, and the picture is not mirrored or turned", async ({ page }) => {
  await openLocalArticle(page);
  await draw(page, [0.4, 0.35, 0.47, 0.5]);
  await reshape(page);
  await comment(page).focus();
  await page.keyboard.type("Base one");
  const at = await cornerAt(page, 3);
  await drawBox(page, at, [at[0] + 20, at[1] + 15]);
  await page.keyboard.type(" fig, a bird"); // f mirrors, r turns, a and d move
  await expect(comment(page)).toHaveValue("Base one fig, a bird");
  await page.keyboard.press("Backspace");
  await expect(comment(page)).toHaveValue("Base one fig, a bir");
  await expectNoteSaved(page, "Base one");
  const [x, , w] = await place(page) as [number, number, number, number];

  // The same keys on a corner itself, and on the picture: nothing.
  const stood = await cornersAt(page);
  await page.getByRole("button", { name: /^Corner 3/ }).focus();
  for (const key of ["f", "r", "Shift+R", "w", "d", "Backspace", "Delete"]) await page.keyboard.press(key);
  await page.locator(".openseadragon-canvas").first().focus();
  for (const key of ["f", "r", "a", "s"]) await page.keyboard.press(key);
  await page.waitForTimeout(1500); // a turn takes 1.2 s
  expect(await cornersAt(page)).toEqual(stood);
  await expect(cards(page)).toHaveCount(1);
  const to = await cornerAt(page, 3);
  await drawBox(page, to, [to[0] + 30, to[1]]);
  await expect.poll(async () => (await place(page))[2]! > w + 1).toBe(true);
  expect((await place(page))[0]).toBeCloseTo(x, 1); // so it is the right side that went right
});

for (const width of [1920, 1440, 1280, 1024, 640, 390]) test(`nothing in the header moves when the state of the work changes, at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 });
  await openLocalArticle(page);
  await press(page, /Whole image/);
  await expect(comment(page)).toBeVisible();
  const kept = () => page.locator("header").first().evaluate((h) => [...h.querySelectorAll("a, button, h1")].filter((e) => !e.closest(".save-state") && (e as HTMLElement).offsetParent)
    .map((e) => { const b = e.getBoundingClientRect(); return `${e.textContent!.trim().slice(0, 12)} ${Math.round(b.x)},${Math.round(b.y)}`; }).filter((t) => !/^Notes/.test(t)).join(" | ") + ` ${Math.round(h.getBoundingClientRect().height)}`);
  const status = page.locator(".safety-state");
  await expect(status).toHaveText("Only in this browser, not in a file");
  await page.waitForTimeout(700);
  const seen = new Map<string, Set<string>>();
  const look = async () => { const s = await status.textContent(); if (!seen.has(s!)) seen.set(s!, new Set()); seen.get(s!)!.add(await kept()); };
  await look();
  for (let i = 0; i < 3; i++) {
    await comment(page).click();
    await page.keyboard.type(` word ${i}`);
    await look();
    await page.keyboard.press("Tab");
    for (let n = 0; n < 25; n++) { await look(); await page.waitForTimeout(40); }
  }
  expect(seen.size).toBeGreaterThan(1); // it did change
  expect([...new Set([...seen.values()].flatMap((s) => [...s]))]).toHaveLength(1);
  if (width <= 600) return;
  await comment(page).click();
  await page.keyboard.type(" and on");
  const link = (await page.getByRole("link", { name: "About" }).boundingBox())!;
  await page.mouse.move(link.x + link.width / 2, link.y + link.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(90); // as long as a finger is on the button
  await page.mouse.up();
  await expect(page).toHaveURL(/\/about$/);
});

test("the open note keeps its corners and its number when it covers nearly the whole picture", async ({ page }) => {
  await openLocalArticle(page);
  await draw(page, [0.4, 0.05, 0.6, 0.5]);
  await page.keyboard.type("All of it");
  await reshape(page);
  await comment(page).focus();
  for (const [n, dx, dy] of [[1, -700, -500], [3, 700, 700]] as const) {
    const at = await cornerAt(page, n);
    await drawBox(page, at, [at[0] + dx, at[1] + dy]);
  }
  await page.keyboard.press("Tab");
  await expectNoteSaved(page, "All of it");
  // A corner stops at the edge of the picture. The words can be on the disk before the box is.
  await expect.poll(async () => (await persistedTargets(page))[0]!.target.selector.value).toBe("xywh=pixel:0,0,1280,3200");
  await page.waitForTimeout(500);
  await expect(page.getByRole("button", { name: /^Corner/ })).toHaveCount(4);
  await expect(page.locator(".marker-pin")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await cards(page).click(); // and again after it was closed
  await expect(page.getByRole("button", { name: /^Corner/ })).toHaveCount(4);
});

test("a box drawn past the edge of the picture ends at the edge", async ({ page }) => {
  await openLocalArticle(page);
  await draw(page, [0.05, 0.1, 0.5, 0.3]);
  await page.keyboard.type("Edge");
  await page.keyboard.press("Tab");
  await expectNoteSaved(page, "Edge");
  expect((await persistedTargets(page))[0]!.target.selector.value).toMatch(/^xywh=pixel:0,/);
});

test("Close on the open row closes the form", async ({ page }) => {
  await openLocalArticle(page);
  await press(page, /Whole image/);
  await expect(comment(page)).toBeVisible();
  await comment(page).click();
  await page.keyboard.type("one");
  await cards(page).click();
  await expect(editor(page)).toHaveCount(0);
  await expect(cards(page)).toContainText("one");
});

test("after Close, Done, Escape and Delete the keyboard is at a row", async ({ page }) => {
  await openLocalArticle(page);
  for (const text of ["one", "two", "three"]) {
    await press(page, /Whole image/);
    await page.keyboard.type(text);
    await press(page, "Done");
    await expect(cards(page).filter({ hasText: text })).toBeFocused();
  }
  await cards(page).nth(1).click();
  await page.keyboard.type("!");
  await cards(page).nth(1).click();
  await expect(editor(page)).toHaveCount(0);
  await expect(cards(page).nth(1)).toBeFocused();
  await expect(cards(page).nth(1)).toContainText("two!");
  await page.keyboard.press("Enter");
  await expect(comment(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(cards(page).nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await press(page, "Delete note");
  await expect(cards(page)).toHaveCount(2);
  await expect(cards(page).nth(1)).toBeFocused();
  await expect(cards(page).nth(1)).toContainText("three");
  for (const left of [1, 0]) {
    await cards(page).last().click();
    await press(page, "Delete note");
    await expect(cards(page)).toHaveCount(left);
  }
  await expect(page.getByRole("button", { name: "Undo note change" })).toBeFocused();
});

test("a move that an arrow key still holds is stored when another note is pressed", async ({ page }) => {
  await openLocalArticle(page);
  await draw(page, [0.45, 0.6, 0.55, 0.7]);
  await page.keyboard.type("Other");
  await page.keyboard.press("Escape");
  await draw(page, [0.45, 0.3, 0.55, 0.5]);
  await page.keyboard.type("Moved");
  await page.keyboard.press("Tab");
  await expectNoteSaved(page, "Moved");
  // While a save is under way the notes can be missing for a moment: then this is NaN, and the poll reads again.
  const width = async () => Number((await persistedTargets(page)).find((n) => JSON.stringify(n.body).includes("Moved"))?.target.selector.value.split(",")[2]);
  const was = await width();
  await reshape(page);
  await page.getByRole("button", { name: /^Corner 3/ }).focus();
  for (let n = 0; n < 5; n++) await page.keyboard.down("ArrowRight");
  await cards(page).filter({ hasText: "Other" }).click();
  await page.keyboard.up("ArrowRight");
  await expect(comment(page)).toHaveValue("Other");
  expect(was).toBeGreaterThan(0);
  await expect.poll(width).toBeGreaterThan(was + 1);
});

for (const width of [1280, 1024, 1440]) test(`on a recording, one press on Add note after another makes one note each, at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 720 });
  await openRecording(page);
  await page.waitForTimeout(500);
  const add = page.getByRole("button", { name: /^Add note/ });
  const at = (await add.boundingBox())!;
  for (const word of ["First", "Second", "Third"]) {
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(80);
    await page.mouse.up();
    await page.keyboard.type(word);
  }
  await page.keyboard.press("Tab");
  await expect(cards(page)).toHaveCount(3);
  for (const word of ["First", "Second", "Third"]) await expect(cards(page).filter({ hasText: word })).toHaveCount(word === "Third" ? 0 : 1); // the open row has its text in the field
  await expect(comment(page)).toHaveValue("Third");
  expect(await add.boundingBox()).toEqual(at);
});

test("the controls of the header never cover each other, with a long title too", async ({ page }) => {
  await openLocalArticle(page);
  await page.locator("header h1").first().evaluate((h) => { h.textContent = "The plants and the stars of a book that nobody can read"; });
  for (const width of [1920, 1361, 1280, 1241, 1240, 1024, 800, 761, 760, 640, 601, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const over = () => page.locator("header").first().evaluate((h) => {
      const all = [...h.querySelectorAll<HTMLElement>("a, button, h1, .safety-state")].filter((e) => e.offsetParent && e.offsetWidth > 1).map((e) => ({ name: e.textContent!.trim(), box: e.getBoundingClientRect() }));
      return [...all.flatMap((a, i) => all.slice(i + 1).filter((b) => a.box.left < b.box.right - 1 && b.box.left < a.box.right - 1 && a.box.top < b.box.bottom - 1 && b.box.top < a.box.bottom - 1).map((b) => `${a.name} / ${b.name}`)),
        ...all.filter((a) => a.box.right > innerWidth + 1 || a.box.left < -1).map((a) => `${a.name} is outside`)];
    });
    await expect.poll(over, { message: `at ${width} px` }).toEqual([]); // the script folds the controls a moment after the window changes
  }
});

for (const rate of [2, 3, 5]) test(`on a computer that is ${rate} times slower, a new note keeps its corners`, async ({ page }) => {
  await openLocalArticle(page);
  await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate });
  await draw(page, [0.45, 0.3, 0.55, 0.5]);
  await page.keyboard.type("Slow");
  await page.keyboard.press("Tab");
  await expectNoteSaved(page, "Slow");
  await reshape(page);
  await expect(page.getByRole("button", { name: /^Corner/ })).toHaveCount(4);
});
