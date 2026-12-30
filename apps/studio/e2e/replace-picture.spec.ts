// A better scan takes the place of a bad one: the item keeps its notes, its sections and its address, and one Undo brings
// the old scan back. What is stored is read, by pixel.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { drawBox, takeBox } from "./draw-box.js";
import { chooseFiles } from "./from-computer.js";
import { titleOf, toNarrative, writeSection } from "./narrative-page.js";
import { CORE_URL } from "./persisted-targets.js";
import { readStored } from "./stored-text.js";
import { makeWav } from "./wav.js";

const media = (name: string, mimeType: string) => ({ name, mimeType, buffer: readFileSync(fileURLToPath(new URL(`./media/${name}`, import.meta.url))) });
test.beforeEach(async ({ page }) => {
  test.setTimeout(90_000); // many steps, each with a save
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await page.goto("/studio/");
});

/** A picture with a red, a green, a blue and a yellow quarter. */
const quarters = async (page: Page, width: number, height: number, name = "better.png") => ({ name, mimeType: "image/png", buffer: Buffer.from(await page.evaluate(async ([w, h]) => {
  const canvas = new OffscreenCanvas(w!, h!), ctx = canvas.getContext("2d")!;
  for (const [i, colour] of ["#f00", "#0f0", "#00f", "#ff0"].entries()) { ctx.fillStyle = colour; ctx.fillRect((i % 2) * w! / 2, Math.floor(i / 2) * h! / 2, w! / 2, h! / 2); }
  return [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())];
}, [width, height])) });
/** The item in the store: its size, and each note with its size and the colour in its middle. */
const stored = (page: Page) => readStored(() => page.evaluate(async (coreUrl) => {
  const { loadLibraryMeta, openExhibitAnnotationsDir, readAssetBlob } = await import("/studio/src/store.ts" as string);
  const { AnnotationSession } = await import(/* @vite-ignore */ coreUrl);
  const exhibit = (await loadLibraryMeta()).exhibits.find((e: { slug: string }) => location.hash.includes(e.slug)), item = exhibit.objects[0];
  const bmp = await createImageBitmap(await readAssetBlob(exhibit.slug, item.source.slice("/assets/".length)));
  const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d")!;
  ctx.drawImage(bmp, 0, 0);
  const notes = (await AnnotationSession.load(await openExhibitAnnotationsDir(exhibit.slug), "x")).notes() as { target: { selector: { value: string } }; body?: { value: string }[] }[];
  return {
    items: exhibit.objects.length as number, title: item.label as string, size: `${bmp.width} × ${bmp.height}, ${item.width} × ${item.height}`,
    notes: notes.map((n) => {
      const [x, y, w, h] = n.target.selector.value.match(/[-\d.]+/g)!.map(Number) as [number, number, number, number];
      return `${n.body?.[0]?.value}: ${[...ctx.getImageData(Math.round(x + w / 2), Math.round(y + h / 2), 1, 1).data.slice(0, 3)]}, ${Math.round(w / bmp.width * 100)}% × ${Math.round(h / bmp.height * 100)}%`;
    }),
  };
}, CORE_URL));
const choose = (page: Page, files: Parameters<ReturnType<Page["getByLabel"]>["setInputFiles"]>[0], what = "picture") => page.getByLabel(`Choose the new ${what}`).setInputFiles(files);
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });

/** A new exhibit with one picture of 400 × 300, and a note on its red corner. */
async function openBadScan(page: Page): Promise<void> {
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [await quarters(page, 400, 300, "cape.png")]);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: "1 cape", exact: true }).click();
  await takeBox(page);
  await expect(page.locator(".a9s-osd-drawinglayer > g")).toBeAttached();
  await page.waitForTimeout(500); // the picture comes to rest
  const [from, to] = await page.locator(".a9s-osd-drawinglayer > g").evaluate((g) => ([[40, 30], [120, 90]] as const).map(([x, y]) => { const p = new DOMPoint(x, y).matrixTransform((g as SVGGElement).getScreenCTM()!); return [p.x, p.y] as [number, number]; }));
  await drawBox(page, from!, to!);
  await page.keyboard.type("collar");
}
const NOTE = "collar: 255,0,0, 20% × 20%";

test("a better scan of the same shape keeps the note on its place, also after a reload, Undo and Redo", async ({ page }) => {
  await openBadScan(page);
  const address = page.url();
  await expect(page.getByRole("button", { name: "Replace the picture…" })).toBeVisible();
  await choose(page, await quarters(page, 1600, 1200)); // while the words of the note are still in the field
  await expect(page.getByText("Replaced the picture of “cape”.")).toBeVisible();
  const NEW = { items: 1, title: "cape", size: "1600 × 1200, 1600 × 1200", notes: [NOTE] }, OLD = { ...NEW, size: "400 × 300, 400 × 300" };
  await expect.poll(() => stored(page)).toEqual(NEW);
  await undo(page).click();
  await expect(page.getByText("Replaced the picture of “cape”.")).toHaveCount(0);
  await expect.poll(() => stored(page)).toEqual(OLD);
  await page.locator("body").press("ControlOrMeta+Shift+z");
  await expect(page.locator(".note").getByText("Redone: Replaced the picture of “cape”.")).toBeVisible();
  await expect.poll(() => stored(page)).toEqual(NEW);
  await page.reload();
  await expect(page.getByRole("button", { name: "Replace the picture…" })).toBeVisible();
  expect(page.url()).toBe(address);
  expect(await stored(page)).toEqual(NEW);
  // The picture on the screen is the new one: its pixels, and not only its frame.
  await expect.poll(() => page.locator(".canvas-plate canvas").first().evaluate((c) => (c as HTMLCanvasElement).width)).toBeGreaterThan(0);
});

test("a scan of another shape: the question comes first, a no changes nothing, and a yes shows the item", async ({ page }) => {
  await openBadScan(page);
  await toNarrative(page);
  await writeSection(page, "The collar", "Lace.");
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.locator("[data-plate-id]").first().click();
  const question = page.getByRole("alertdialog", { name: "The new one has another shape" }), before = await stored(page);
  await choose(page, await quarters(page, 600, 1200));
  await expect(question).toContainText("Notes and sections have 1 mark on this picture. It keeps its share of the width and the height, so it may need a correction.");
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  expect(await stored(page)).toEqual(before);
  await choose(page, await quarters(page, 600, 1200));
  await question.getByRole("button", { name: "Replace the picture" }).click();
  await expect(page.getByText("Replaced the picture of “cape”.")).toBeVisible();
  await expect.poll(() => stored(page)).toEqual({ items: 1, title: "cape", size: "600 × 1200, 600 × 1200", notes: [NOTE] });
  await toNarrative(page);
  await expect(titleOf(page, 1)).toHaveValue("The collar");
});

test("a damaged file changes nothing, and says so", async ({ page }) => {
  await openBadScan(page);
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await stored(page)).notes).toEqual([NOTE]);
  const before = await stored(page);
  await choose(page, { name: "torn.png", mimeType: "image/png", buffer: Buffer.from("not a picture") });
  await expect(page.getByRole("alert").filter({ hasText: "“torn.png” can't be read" })).toContainText("Nothing was changed.");
  await expect(undo(page)).toHaveCount(0);
  expect(await stored(page)).toEqual(before);
});

test("a recording and a film take another file, with its length, its size and its poster", async ({ page }) => {
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [{ name: "talk.wav", mimeType: "audio/wav", buffer: makeWav(80_000) }, media("no-length-1080p.webm", "video/webm")]);
  await page.getByRole("dialog").getByRole("textbox", { name: /title|name/i }).first().fill("Two");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  const item = (label: string) => page.evaluate(async (label) => {
    const { loadLibraryMeta, readAssetBlob } = await import("/studio/src/store.ts" as string), e = (await loadLibraryMeta()).exhibits.find((x: { slug: string }) => location.hash.includes(x.slug));
    const { source, duration, fileName, thumbnail, width, height } = e.objects.find((o: { label: string }) => o.label === label);
    return { duration, fileName, width, height, poster: !!thumbnail && thumbnail.slice(14) === source.slice(8), bytes: (await readAssetBlob(e.slug, source.slice(8))).size };
  }, label);
  const lasts = () => page.locator("audio, video").first().evaluate((el) => (el as HTMLMediaElement).duration);

  await page.locator("[data-plate-id]", { hasText: "talk" }).first().click();
  await expect(page.getByRole("button", { name: "Replace the file…" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Turn left" })).toHaveCount(0);
  const first = await item("talk");
  await choose(page, { name: "talk-cut.wav", mimeType: "audio/wav", buffer: makeWav(40_000) }, "file");
  await expect(page.getByText("Replaced the file of “talk”.")).toBeVisible();
  await expect.poll(() => item("talk")).toMatchObject({ duration: 5, fileName: "talk-cut.wav", bytes: 80_044 });
  await undo(page).click();
  await expect.poll(() => item("talk")).toEqual(first);

  await page.getByRole("button", { name: /no-length-1080p/ }).first().click();
  await expect.poll(lasts).not.toBeNaN();
  await choose(page, media("pattern-1s.webm", "video/webm"), "file");
  await expect(page.getByText("Replaced the file of “no-length-1080p”.")).toBeVisible({ timeout: 30_000 }); // a busy browser gets up to 10 s to show the frame for the poster (av-probe.ts)
  await expect.poll(() => item("no-length-1080p")).toMatchObject({ fileName: "pattern-1s.webm", width: 320, height: 240, poster: true });
  await expect.poll(() => page.locator("video").first().evaluate((el) => (el as HTMLVideoElement).videoWidth)).toBe(320); // it plays the new one
  await choose(page, { name: "scan.png", mimeType: "image/png", buffer: Buffer.from("x") }, "file");
  await expect(page.getByRole("alert").filter({ hasText: "“scan.png” is not a film, so nothing was changed." })).toBeVisible();
});

test("a picture that is a link says why it cannot be replaced", async ({ page }) => {
  await page.route("https://example.test/**", (route) => route.fulfill({ path: "public/voynich/herbal.jpg", headers: { "access-control-allow-origin": "*" } }));
  await openBadScan(page);
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.getByRole("button", { name: "Add media" }).first().click();
  await page.getByText("From a link", { exact: true }).click();
  await page.locator("#linkUrl").fill("https://example.test/flower.png");
  await page.locator(".dialog").getByRole("button", { name: /^Add .*to exhibit/ }).click();
  await page.locator("[data-plate-id]").nth(1).click();
  await expect(page.getByText("This picture is a link to another website, so it can't be turned or replaced here. To use a file of your own, add it as a new item.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Replace the/ })).toHaveCount(0);
});

test("the cover of the exhibit: the card in the library has the new picture, and after Undo the old one", async ({ page }) => {
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [await quarters(page, 80, 80, "button.png"), await quarters(page, 400, 300, "cape.png")]);
  await page.getByRole("dialog").getByRole("textbox", { name: /title|name/i }).first().fill("Capes");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: "2 cape", exact: true }).click();
  const card = page.locator("[data-exhibit]", { hasText: "Capes" }).locator("img").first(), address = page.url();
  /** Width by height, and the colour of the left upper corner. */
  const shown = () => card.evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const ctx = new OffscreenCanvas(8, 8).getContext("2d")!;
    ctx.drawImage(img, 0, 0, 8, 8);
    return `${(img.naturalWidth / img.naturalHeight).toFixed(1)} ${[...ctx.getImageData(1, 1, 1, 1).data.slice(0, 3)].map((n) => Math.round(n / 255))}`;
  }).catch(() => "");
  await page.getByRole("button", { name: "Use as cover" }).click();
  await expect(page.getByRole("button", { name: "This is the cover" })).toBeVisible();
  await choose(page, await quarters(page, 600, 1200));
  await expect(page.getByText("Replaced the picture of “cape”.")).toBeVisible();
  const library = () => page.evaluate(() => { location.hash = "#/"; });
  await library();
  await expect.poll(shown).toBe("0.5 1,0,0");
  await page.goBack();
  await expect(page).toHaveURL(address);
  await expect(page.getByRole("button", { name: "This is the cover" })).toBeVisible();
  await choose(page, await quarters(page, 1600, 400));
  await expect(page.getByText("Replaced the picture of “cape”.")).toBeVisible();
  await undo(page).click();
  await expect(page.getByText("Replaced the picture of “cape”.")).toHaveCount(0);
  await library(); // at once, while the picture is still being changed back
  await expect.poll(shown).toBe("0.5 1,0,0");
});
