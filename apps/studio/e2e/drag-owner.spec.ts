// With Box in the hand, one finger or the mouse draws, and never moves the picture; two fingers, the wheel and Space move
// it, and never draw. What is stored is compared with where the hand was, in the coordinates of the picture.
import { expect, test, type Page } from "@playwright/test";
import { drawBox, takeBox } from "./draw-box.js";
import { openLocalArticle } from "./local-article.js";
import { persistedTargets } from "./persisted-targets.js";
import { openOwnedMap } from "./owned-map.js";

type Point = [number, number];
const comment = (page: Page) => page.locator(".note-editor-region textarea").first();
const cards = (page: Page) => page.getByRole("list", { name: "Notes on this item" }).locator("[data-note-id]");

/** Places on the screen, as places in the picture. */
const inPicture = (page: Page, points: Point[]): Promise<Point[]> => page.locator(".a9s-osd-drawinglayer > g").evaluate((g, points) => {
  const m = (g as SVGGElement).getScreenCTM()!.inverse();
  return points.map(([x, y]) => { const p = new DOMPoint(x, y).matrixTransform(m); return [p.x, p.y] as [number, number]; });
}, points);
/** Where the picture is on the screen, when it stands still. */
async function view(page: Page): Promise<string> {
  const now = () => page.locator(".a9s-osd-drawinglayer > g").evaluate((g) => { const m = (g as SVGGElement).getScreenCTM()!; return [m.a, m.e, m.f].map((n) => n.toFixed(3)).join(" "); });
  let last = "";
  await expect.poll(async () => { const was = last; last = await now(); return was === last; }, { intervals: [150] }).toBe(true);
  return last;
}
/** Ten boxes that do not touch, two in a row, on the middle of the picture (`article` is narrow and tall). */
async function tenPlaces(page: Page): Promise<[Point, Point][]> {
  const plate = (await page.locator(".canvas-plate").boundingBox())!, [dx, dy] = [plate.height * 0.16, plate.height * 0.16];
  return Array.from({ length: 10 }, (_, i) => {
    const x = plate.x + plate.width / 2 + ((i % 2) - 0.95) * dx, y = plate.y + plate.height * 0.12 + Math.floor(i / 2) * dy;
    return [[x, y], [x + dx * 0.55, y + dy * 0.5]];
  });
}
type Drag = (from: Point, to: Point) => Promise<void>;
/** Draw and write ten times, without Done, and look at each box that is stored. `at` is the first number. */
async function drawTen(page: Page, drag: Drag, first = 1) {
  const expected: { words: string; box: number[] }[] = [];
  for (const [i, [from, to]] of (await tenPlaces(page)).entries()) {
    const before = await view(page), words = `Number ${first + i}.`, [a, b] = await inPicture(page, [from, to]) as [Point, Point];
    await drag(from, to);
    await expect(cards(page)).toHaveCount(first + i);
    expect(await view(page), `the picture, after box ${i + 1}`).toBe(before);
    await expect(comment(page)).toHaveValue("");
    if (await page.evaluate(() => matchMedia("(pointer: fine)").matches)) await page.keyboard.type(words);
    else await comment(page).fill(words);
    expected.push({ words, box: [a[0], a[1], b[0] - a[0], b[1] - a[1]] });
  }
  await page.keyboard.press("Escape");
  const [[px]] = await inPicture(page, [[0, 0]]) as [Point], [[qx]] = await inPicture(page, [[2, 0]]) as [Point], near = Math.abs(qx - px); // two px on the screen
  await expect.poll(async () => {
    const stored = await persistedTargets(page);
    return expected.filter(({ words, box }) => {
      const note = stored.find((n) => [n.body].flat()[0]?.value === words), at = note?.target.selector;
      const is = String((Array.isArray(at) ? at[0] : at)?.value).match(/[\d.]+/g)?.map(Number) ?? [];
      return is.length !== 4 || is.some((n, i) => Math.abs(n - box[i]!) > near);
    }).map((e) => e.words);
  }, { message: "the notes that are not where they were drawn" }).toEqual([]);
  await expect(cards(page)).toHaveCount(first + 9);
}
const mouse = (page: Page): Drag => (from, to) => drawBox(page, from, to);

async function fingers(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", ...at: Point[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })) });
  const drag: Drag = async (from, to) => {
    await send("touchStart", from);
    for (let n = 1; n <= 8; n++) await send("touchMove", [from[0] + (to[0] - from[0]) * n / 8, from[1] + (to[1] - from[1]) * n / 8]);
    await send("touchEnd");
    await page.waitForTimeout(400); // a browser takes a touch right after a drag as part of it
  };
  /** Two fingers go apart round `at`: the first one is down a moment before. */
  const spread = async ([x, y]: Point) => {
    await send("touchStart", [x - 25, y]);
    await page.waitForTimeout(30);
    await send("touchStart", [x - 25, y], [x + 25, y]);
    for (let n = 1; n <= 8; n++) { await send("touchMove", [x - 25 - n * 4, y], [x + 25 + n * 4, y]); await page.waitForTimeout(16); }
    await send("touchEnd", [x - 57, y]);
    await page.waitForTimeout(20);
    await send("touchEnd");
    await page.waitForTimeout(400);
  };
  return { drag, spread };
}
const middle = async (page: Page): Promise<Point> => { const b = (await page.locator(".canvas-plate").boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2]; };

for (const zoomed of [false, true]) test(`ten boxes in a row without Done are where they were drawn${zoomed ? ", also near" : ""}`, async ({ page }) => {
  test.setTimeout(60_000);
  await openLocalArticle(page);
  await takeBox(page);
  if (zoomed) { await page.mouse.move(...await middle(page)); for (let n = 0; n < 3; n++) { await page.mouse.wheel(0, -200); await page.waitForTimeout(100); } }
  await drawTen(page, mouse(page));
});

test("ten boxes in a row on a map are where they were drawn, and so are their coordinates", async ({ page }) => {
  test.setTimeout(60_000);
  await openOwnedMap(page);
  await takeBox(page);
  await drawTen(page, mouse(page));
  // On this map a degree of longitude is as wide everywhere, so the two places of each note tell the same.
  const notes = (await persistedTargets(page)).filter((n) => JSON.stringify(n.body).includes('Number')).map((n) => ({ x: Number(String(n.target.selector.value).match(/[\d.]+/)![0]), west: n.geo.west as number })).sort((a, b) => a.x - b.x);
  const [first, last] = [notes[0]!, notes.at(-1)!];
  for (const { x, west } of notes) expect((west - first.west) / (last.west - first.west)).toBeCloseTo((x - first.x) / (last.x - first.x), 2);
});

test("a note that is open by a press on its mark does not change what the next drag does", async ({ page }) => {
  await openLocalArticle(page);
  await takeBox(page);
  const [[from, to], [from2, to2], [from3, to3]] = await tenPlaces(page) as [[Point, Point], [Point, Point], [Point, Point]];
  await drawBox(page, from, to);
  await expect(comment(page)).toBeFocused();
  await page.keyboard.type("One");
  await page.keyboard.press("Escape");
  await expect(comment(page)).toHaveCount(0);
  await page.mouse.click((from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
  await expect(comment(page)).toHaveValue("One");
  const before = await view(page);
  await drawBox(page, from2, to2);
  await expect(cards(page)).toHaveCount(2);
  expect(await view(page)).toBe(before);

  // Space, with a note open: the picture moves, and nothing is drawn.
  await comment(page).blur();
  await page.keyboard.down("Space");
  await drawBox(page, from3, to3);
  await page.keyboard.up("Space");
  expect(await view(page)).not.toBe(before);
  await expect(cards(page)).toHaveCount(2);

  // A press beside the marks is no new note, and the text can be written on.
  await comment(page).focus();
  await page.keyboard.type("Two");
  await page.mouse.click(...await middle(page));
  await page.keyboard.type(", and more");
  await expect(comment(page)).toHaveValue("Two, and more");
});

for (const what of ["an image", "a map"]) test(`on a phone, ten boxes in a row on ${what} are where they were drawn, and two fingers draw nothing`, async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({ ...(baseURL ? { baseURL } : {}), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await (what === "a map" ? openOwnedMap(page) : openLocalArticle(page));
  const { drag, spread } = await fingers(page);
  await takeBox(page);
  await drawTen(page, drag);
  await cards(page).first().click(); // two fingers, with a note open
  await expect(comment(page)).toHaveValue("Number 1.");
  for (let n = 0; n < 2; n++) {
    const before = await view(page);
    await spread(await middle(page));
    expect(await view(page)).not.toBe(before);
    await expect(cards(page)).toHaveCount(10);
  }
  if (what === "an image") {
    await drawTen(page, drag, 11); // and near
    const [x, y] = await middle(page), plate = (await page.locator(".canvas-plate").boundingBox())!;
    for (const [n, to] of ([[x + 60, plate.y - 20], [x + 60, plate.y + plate.height + 60]] as Point[]).entries()) {
      await drag([x, y], to);
      await expect(cards(page)).toHaveCount(21 + n);
      await comment(page).fill(`Outside ${n}`);
    }
  }
  await page.close();
});

test("a box can begin at a corner of the open note, end outside the picture, and only the first button draws", async ({ page }) => {
  await openLocalArticle(page);
  await takeBox(page);
  const plate = (await page.locator(".canvas-plate").boundingBox())!, [x, y] = await middle(page);
  const boxes: [string, Point, Point][] = [["Mary", [x - 60, y - 60], [x - 10, y - 20]], ["John", [x - 6, y - 16], [x + 40, y + 24]], ["Anna", [x + 40, y + 24], [x + 80, y + 60]],
    ["to the panel", [x, y + 80], [plate.x + plate.width + 120, y + 120]], ["to the items", [x, y + 90], [plate.x - 40, y + 130]],
    ["to the tools", [x + 60, plate.y + 60], [x + 90, plate.y - 20]], ["under the window", [x + 50, y + 100], [x + 90, plate.y + plate.height + 60]]];
  const expected: Record<string, number[]> = {};
  for (const [words, from, to] of boxes) {
    const at = await inPicture(page, [from, to]) as [Point, Point], keep = ([px, py]: Point): Point => [Math.min(1280, Math.max(0, px)), Math.min(3200, Math.max(0, py))];
    const [a, b] = at.map(keep) as [Point, Point];
    expected[words] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])].map(Math.round);
    await drawBox(page, from, to);
    await page.keyboard.type(words);
    await expect(comment(page)).toHaveValue(words);
  }
  for (const button of ["right", "middle"] as const) {
    await page.mouse.move(x - 80, y + 20); await page.mouse.down({ button }); await page.mouse.move(x - 30, y + 70, { steps: 4 }); await page.mouse.up({ button });
  }
  await page.keyboard.press("Escape");
  // One px on the screen is about 5 of this picture, and a browser can round a place on the screen.
  const wrong = async () => {
    const stored = Object.fromEntries((await persistedTargets(page)).map((n) => [[n.body].flat()[0]?.value, n.target.selector.value.match(/[\d.]+/g).map(Number) as number[]]));
    return { notes: Object.keys(stored).sort(), wrong: Object.keys(expected).filter((words) => !stored[words]?.every((n, i) => Math.abs(n - expected[words]![i]!) < 6)) };
  };
  await expect.poll(wrong).toEqual({ notes: Object.keys(expected).sort(), wrong: [] });

  // Space, wherever the focus is after the last act.
  const shown = async (after: string) => {
    const before = await view(page);
    await page.keyboard.down("Space");
    await drawBox(page, [x - 80, y + 20], [x - 40, y + 30]);
    await page.keyboard.up("Space");
    expect(await view(page), after).not.toBe(before);
    await expect(cards(page), after).toHaveCount(boxes.length);
    await expect(tool(page), after).toHaveAttribute("aria-pressed", "true");
  };
  await shown("Esc from a note");
  await cards(page).first().click();
  await page.locator(".note-editor-region").getByRole("button", { name: "Done" }).click();
  await shown("Done");
  await page.getByRole("button", { name: "Zoom in" }).click();
  await shown("+");
  await tool(page).click();
  await tool(page).click();
  await shown("Box");
});

test("a middle press on the picture pastes nothing into the open note, and in the text it pastes as usual", async ({ page }) => {
  test.skip(process.platform !== "linux", "only there a middle press pastes the last selection");
  await openLocalArticle(page);
  await takeBox(page);
  const [x, y] = await middle(page);
  await drawBox(page, [x - 60, y - 60], [x - 10, y - 20]);
  await page.keyboard.type("Mary");
  await page.evaluate(() => { const p = document.body.appendChild(document.createElement("p")); p.id = "known"; p.textContent = "KNOWN"; p.style.cssText = "position:fixed;top:0;left:0;z-index:9999"; });
  await page.locator("#known").dblclick(); // now it is what a middle press pastes
  await comment(page).focus();
  await page.mouse.click(x + 40, y, { button: "middle" });
  await page.mouse.move(x, y); await page.mouse.down({ button: "middle" }); await page.mouse.move(x + 50, y + 50, { steps: 4 }); await page.mouse.up({ button: "middle" });
  await comment(page).click({ button: "middle" });
  await expect(comment(page)).toHaveValue(/KNOWN/);
  expect((await comment(page).inputValue()).replace("KNOWN", "")).toBe("Mary"); // once
});
const tool = (page: Page) => page.getByRole("button", { name: "Box", exact: true });

const inTriangle = (n: number, [x, y]: Point): [Point, Point, Point] => { const top = y - 170 + n * 85; return [[x - 40, top], [x + 40, top], [x + 40, top + 60]]; };
/** Each outline is a note with its words, and has three corners. */
async function outlinesAre(page: Page, words: string[]) {
  await page.keyboard.press("Escape"); // the last text is stored when its note closes
  await expect.poll(async () => (await persistedTargets(page)).filter((n) => words.includes([n.body].flat()[0]?.value)).map((n) => JSON.stringify(n.target).match(/points=\\*"([^"\\]*)/)?.[1]?.trim().split(/\s+/).length)).toEqual(words.map(() => 3));
  await expect(cards(page)).toHaveCount(words.length);
}

test("one outline after another, however each is finished", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole("button", { name: "Outline", exact: true }).click();
  const at = await middle(page), words = ["Corner", "Enter", "Double", "Again"];
  for (const [n, word] of words.entries()) {
    const [a, b, c] = inTriangle(n, at);
    await page.mouse.click(...a);
    if (n === 1) { // Space moves the picture in the middle of an outline, and a drag of the viewer sets no corner
      const before = await view(page);
      for (const back of [false, true]) {
        await page.keyboard.down("Space");
        await drawBox(page, back ? [at[0] + 30, at[1]] : at, back ? at : [at[0] + 30, at[1]]);
        await page.keyboard.up("Space");
      }
      expect((await view(page)).split(" ")[0]).toBe(before.split(" ")[0]);
    }
    await page.mouse.click(...b);
    if (word === "Double") await page.mouse.dblclick(...c); else await page.mouse.click(...c);
    if (word === "Enter") await page.keyboard.press("Enter"); else if (word !== "Double") await page.mouse.click(...a);
    await expect(cards(page)).toHaveCount(n + 1);
    await page.keyboard.type(word);
    await expect(comment(page)).toHaveValue(word);
  }
  await outlinesAre(page, words);
});

test("on a phone, one outline after another", async ({ browser, baseURL }) => {
  const page = await browser.newPage({ ...(baseURL ? { baseURL } : {}), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await openLocalArticle(page);
  const { drag } = await fingers(page);
  await page.getByRole("button", { name: "Outline", exact: true }).tap();
  const at = await middle(page), words = ["One", "Two", "Three"];
  for (const [n, word] of words.entries()) {
    const [a, b, c] = inTriangle(n, at);
    await drag(a, b); await drag(b, c); await drag(c, a);
    await expect(cards(page)).toHaveCount(n + 1);
    await comment(page).fill(word);
  }
  await outlinesAre(page, words);
  await page.close();
});

test("with text of the page selected, a box is drawn all the same", async ({ page }) => {
  await openLocalArticle(page);
  await takeBox(page);
  const [x, y] = await middle(page), selected = () => page.evaluate(() => String(getSelection()));
  const bar = (await page.locator("header").first().boundingBox())!;
  await drawBox(page, [bar.x + 5, bar.y + bar.height - 3], [x, y]);
  expect((await selected()).trim()).toBe(""); // the bars are no text to copy
  await page.keyboard.press("Control+a");
  expect(await selected()).not.toBe("");
  await drawBox(page, [x - 60, y - 60], [x - 10, y - 20]);
  await expect(cards(page)).toHaveCount(1);
  expect(await selected()).toBe("");
});
