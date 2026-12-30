// Studio draws a box and an outline. Other programs also draw an ellipse, a circle, a line and a curve (Annotorious,
// Mirador, Recogito). Such a note is seen, opened, given other words and deleted, and its shape stays as it was written.
import { expect, test, type Page } from "@playwright/test";
import { chooseFiles } from "./from-computer.js";
import { CORE_URL } from "./persisted-targets.js";

/** Each shape, a point on its edge where a mark is painted, and the box round it. */
const SHAPES: Record<string, { svg: string; edge: [number, number]; box: [number, number, number, number]; press: [number, number] }> = {
  ellipse: { svg: '<ellipse cx="80" cy="60" rx="50" ry="25" />', edge: [80, 35], press: [80, 60], box: [30, 35, 100, 50] },
  circle: { svg: '<circle cx="200" cy="60" r="30"></circle>', edge: [200, 30], press: [200, 60], box: [170, 30, 60, 60] },
  line: { svg: '<line x1="260" y1="30" x2="360" y2="90" />', edge: [310, 60], press: [310, 60], box: [260, 30, 100, 60] },
  curve: { svg: '<path d="M 30 160 C 60 110 100 110 130 160" />', edge: [80, 122.5], press: [80, 122.5], box: [30, 123, 100, 38] },
  leaf: { svg: '<path d="M 170 160 C 180 120 220 120 230 160 C 220 200 180 200 170 160 Z" />', edge: [200, 130], press: [200, 160], box: [170, 130, 60, 60] },
  polyline: { svg: '<polyline points="260,130 310,190 360,130" />', edge: [285, 160], press: [285, 160], box: [260, 130, 100, 60] },
  polygon: { svg: '<polygon points="30,220 130,220 80,280" />', edge: [80, 220], press: [80, 240], box: [30, 220, 100, 60] },
};
const names = Object.keys(SHAPES), svgOf = (name: string) => `<svg>${SHAPES[name]!.svg}</svg>`;

const stored = (page: Page) => page.evaluate(async (coreUrl) => {
  const { loadLibraryMeta, openExhibitAnnotationsDir } = await import("/studio/src/store.ts" as string);
  const { AnnotationSession } = await import(/* @vite-ignore */ coreUrl);
  const exhibit = (await loadLibraryMeta()).exhibits.find((e: { slug: string }) => location.hash.includes(e.slug));
  const notes = (await AnnotationSession.load(await openExhibitAnnotationsDir(exhibit.slug), "x")).notes() as { deleted?: boolean; target: { selector: { value: string } }; body: { value: string }[] }[];
  return Object.fromEntries(notes.filter((n) => !n.deleted).map((n) => [n.body[0]!.value, n.target.selector.value]));
}, CORE_URL);

const onScreen = (page: Page, [x, y]: [number, number]) => page.locator(".a9s-osd-drawinglayer > g").evaluate((g, [x, y]) => {
  const p = new DOMPoint(x, y).matrixTransform((g as SVGGElement).getScreenCTM()!);
  return [p.x, p.y] as [number, number];
}, [x, y] as const);

/** Is something painted at this place that is not the plain picture? */
async function painted(page: Page, at: [number, number]): Promise<boolean> {
  const [x, y] = await onScreen(page, at);
  const png = (await page.screenshot({ clip: { x: x - 4, y: y - 4, width: 8, height: 8 } })).toString("base64");
  return page.evaluate(async (png) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob()), ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d")!;
    ctx.drawImage(bmp, 0, 0);
    const { data } = ctx.getImageData(0, 0, bmp.width, bmp.height);
    return data.some((v, i) => i % 4 < 3 && Math.abs(v - 255) > 24);
  }, png);
}

test("a note with a shape of another program is seen, opened, written and deleted, and keeps its shape", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await page.goto("/studio/");
  const picture = Buffer.from(await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(400, 300), ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 400, 300);
    return [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())];
  }));
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [{ name: "plain.png", mimeType: "image/png", buffer: picture }]);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: "1 plain", exact: true }).click();
  const canvas = await page.evaluate(() => { const [, slug, , id] = location.hash.slice(1).split("/"); return `https://other.example/${slug}/canvas/${decodeURIComponent(id!)}`; });
  const items = names.map((value) => ({ type: "Annotation", body: [{ type: "TextualBody", value }], target: { type: "SpecificResource", source: canvas, selector: { type: "SvgSelector", value: svgOf(value) } } }));
  await page.getByLabel("Add notes from a file", { exact: true }).setInputFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ type: "AnnotationPage", items })) });
  await expect(page.getByText(`Added ${names.length} notes.`)).toBeVisible();
  await page.waitForTimeout(800); // the picture comes to rest

  const words = page.getByRole("textbox", { name: /^(Note|Comment)/ }).first(), handles = page.locator(".archie-outline-handle");
  const open = async (name: string, says = name) => {
    await page.mouse.click(...await onScreen(page, SHAPES[name]!.press));
    await expect(words, name).toHaveValue(says);
  };
  for (const name of names) {
    expect(await painted(page, SHAPES[name]!.edge), `${name} is painted`).toBe(true);
    await open(name);
    // Only an outline that Studio can write has handles. The others can get another place, and are not changed by a pull.
    await expect(handles, name).toHaveCount(name === "polygon" ? 4 : 0);
    await words.press("End");
    await words.pressSequentially(" seen");
    await page.keyboard.press("Escape");
    await expect(words).toHaveCount(0);
  }
  await expect.poll(() => stored(page)).toEqual(Object.fromEntries(names.map((name) => [`${name} seen`, svgOf(name)])));

  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const marks = page.locator("[id^=archie-region-]");
  await expect(marks).toHaveCount(names.length);
  expect(await marks.evaluateAll((all) => Object.fromEntries(all.map((el) => {
    const b = (el as SVGGraphicsElement).getBBox(), [x, y] = (el.getAttribute("transform")?.match(/-?[\d.]+/g) ?? [0, 0]).map(Number) as [number, number];
    return [el.getAttribute("aria-label"), [x + b.x, y + b.y, b.width, b.height].map(Math.round)];
  })))).toEqual(Object.fromEntries(names.map((name) => [`${name} seen`, SHAPES[name]!.box])));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500); // the picture comes to rest

  await open("polygon", "polygon seen");
  for (const label of [/whole outline/i, /corner 1/i]) {
    const before = (await stored(page))["polygon seen"];
    await page.getByRole("button", { name: label }).press("ArrowRight");
    await expect.poll(async () => (await stored(page))["polygon seen"], String(label)).not.toBe(before);
  }
  await page.keyboard.press("Escape");
  for (const [i, name] of names.entries()) {
    await open(name, `${name} seen`);
    await page.getByRole("button", { name: "Delete note", exact: true }).click();
    await expect.poll(async () => Object.keys(await stored(page))).toEqual(names.slice(i + 1).map((n) => `${n} seen`));
  }
});
