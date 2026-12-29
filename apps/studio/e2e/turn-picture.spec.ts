// A turned picture, its notes and its sections still belong together after a reload. What is stored is read, by pixel.
import { expect, test, type Page } from "@playwright/test";
import { drawBox, takeBox } from "./draw-box.js";
import { chooseFiles } from "./from-computer.js";
import { CORE_URL } from "./persisted-targets.js";

/** The size of the stored picture that the item shows, the box of each note, and the colour in the middle of it. */
const stored = (page: Page) => page.evaluate(async (coreUrl) => {
  const { loadLibraryMeta, openExhibitAnnotationsDir, readAssetBlob } = await import("/studio/src/store.ts" as string);
  const { AnnotationSession } = await import(/* @vite-ignore */ coreUrl);
  const exhibit = (await loadLibraryMeta()).exhibits.find((e: { slug: string }) => location.hash.includes(e.slug)), item = exhibit.objects[0];
  const bmp = await createImageBitmap(await readAssetBlob(exhibit.slug, item.source.slice("/assets/".length)));
  const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d")!;
  ctx.drawImage(bmp, 0, 0);
  const notes = (await AnnotationSession.load(await openExhibitAnnotationsDir(exhibit.slug), "x")).notes() as { deleted?: boolean; target: { selector: { value: string } }; body?: { value: string }[] }[];
  return {
    size: `${bmp.width} × ${bmp.height}`, says: `${item.width} × ${item.height}`,
    notes: notes.filter((n) => !n.deleted).map((n) => {
      const [x, y, w, h] = n.target.selector.value.match(/[-\d.]+/g)!.map(Number) as [number, number, number, number];
      return `${n.body?.[0]?.value}: ${[...ctx.getImageData(Math.round(x + w / 2), Math.round(y + h / 2), 1, 1).data.slice(0, 3)]} ${Math.round(w)} × ${Math.round(h)}`;
    }),
  };
}, CORE_URL);
/** Places in the picture, as places on the screen. */
const onScreen = (page: Page, points: [number, number][]) => page.locator(".a9s-osd-drawinglayer > g").evaluate((g, points) => {
  const m = (g as SVGGElement).getScreenCTM()!;
  return points.map(([x, y]) => { const p = new DOMPoint(x, y).matrixTransform(m); return [p.x, p.y] as [number, number]; });
}, points);

/** A new exhibit with one picture of 400 × 300: red, green, blue and yellow. */
async function openCorners(page: Page): Promise<void> {
  const corners = Buffer.from(await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(400, 300), ctx = canvas.getContext("2d")!;
    for (const [i, colour] of ["#f00", "#0f0", "#00f", "#ff0"].entries()) { ctx.fillStyle = colour; ctx.fillRect((i % 2) * 200, Math.floor(i / 2) * 150, 200, 150); }
    return [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())];
  }));
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [{ name: "corners.png", mimeType: "image/png", buffer: corners }]);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: "1 corners", exact: true }).click();
}

test("a box on the red corner is on the red corner after a turn, a reload and Undo", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await page.goto("/studio/");
  await openCorners(page);
  await takeBox(page);
  await expect(page.locator(".a9s-osd-drawinglayer > g")).toBeAttached();
  await page.waitForTimeout(500); // the picture comes to rest
  const [from, to] = await onScreen(page, [[40, 40], [120, 90]]);
  await drawBox(page, from!, to!);
  await page.keyboard.type("red one");
  await page.getByRole("button", { name: "Turn right" }).click(); // while its words are still in the field
  await expect(page.getByText("Turned “corners” to the right.")).toBeVisible();
  await expect.poll(async () => (await stored(page)).notes).toEqual([expect.stringMatching(/^red one: 255,0,0 \d+ × \d+$/)]);
  await page.reload();
  await expect(page.getByRole("button", { name: "Turn left" })).toBeVisible();
  const turned = await stored(page);
  expect(turned).toMatchObject({ size: "300 × 400", says: "300 × 400" });
  expect(turned.notes[0]).toMatch(/^red one: 255,0,0 50 × 80$/); // it stands now

  // A list of notes does not say how the picture stood, so the import asks.
  const list = () => page.getByLabel("Add notes from a CSV file").setInputFiles({ name: "notes.csv", mimeType: "text/csv", buffer: Buffer.from("object,comment,x,y,w,h\ncorners,from a list,10,10,20,20\n") });
  const question = page.getByRole("alertdialog", { name: "Is this note for the turned picture?" });
  await list();
  await expect(question).toContainText("“corners” was turned after it was added. Notes from a file made before that would stand in the wrong place.");
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  if (process.env.SHOT) for (const [width, height] of [[390, 844], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.SHOT}/turned-question-${width}.png` });
  }
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(page.getByText("No notes were added.")).toBeVisible();
  expect((await stored(page)).notes).toEqual(turned.notes);
  await list();
  await question.getByRole("button", { name: "Add the note" }).click();
  await expect.poll(async () => (await stored(page)).notes.length).toBe(2);
  await page.getByRole("button", { name: /^Undo/ }).last().click();
  await expect.poll(async () => (await stored(page)).notes).toEqual(turned.notes);

  await page.getByRole("button", { name: "Turn left" }).click();
  await expect(page.getByText("Turned “corners” to the left.")).toBeVisible();
  await page.getByRole("button", { name: /^Undo/ }).last().click();
  await expect(page.getByText("Turned “corners” to the left.")).toHaveCount(0);
  await expect.poll(async () => (await stored(page)).size).toBe("300 × 400");
  await expect.poll(async () => (await stored(page)).notes).toEqual(turned.notes);
});

test("notes that other programs drew with a path or at an angle turn with the picture", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await page.goto("/studio/");
  await openCorners(page);
  const canvas = await page.evaluate(() => { const [, slug, , id] = location.hash.slice(1).split("/"); return `https://other.example/${slug}/canvas/${decodeURIComponent(id!)}`; });
  const shapes = { // each inside the red corner, 200 × 150
    outline: '<path d="M 40 40 L 120 40 L 120 90 Z" />',
    ellipse: '<path d="M60,80c0,-11 9,-20 20,-20c11,0 20,9 20,20c0,11 -9,20 -20,20c-11,0 -20,-9 -20,-20z" stroke="#00bfff"/>',
    moved: '<g transform="translate(20 100)"><path transform="scale(2)" d="m10,5h20v15h-20z"/></g>',
    angle: '<rect x="110" y="40" width="60" height="30" transform="rotate(30 140 55)" />',
  };
  const items = Object.entries(shapes).map(([value, shape]) => ({ type: "Annotation", body: [{ type: "TextualBody", value }], target: { type: "SpecificResource", source: canvas, selector: { type: "SvgSelector", value: `<svg xmlns="http://www.w3.org/2000/svg">${shape}</svg>` } } }));
  await page.getByLabel("Add notes from a file", { exact: true }).setInputFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ type: "AnnotationPage", items })) });
  await expect(page.getByText("Added 4 notes.")).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/shapes-before.png` });
  // Each shape is where its file says, before the turn too: a press in its middle opens its note.
  const middles: [string, [number, number]][] = [["ellipse", [66, 88]], ["moved", [60, 125]], ["angle", [150, 60]]];
  for (const [name, middle] of middles) {
    const [at] = await onScreen(page, [middle]);
    await page.mouse.click(...at!);
    await expect(page.getByRole("textbox", { name: /^(Note|Comment)/ }).first(), name).toHaveValue(name);
    await page.keyboard.press("Escape");
  }
  // And to look at a note does not write its shape again.
  await expect.poll(() => page.evaluate(async (coreUrl) => {
    const { loadLibraryMeta, openExhibitAnnotationsDir } = await import("/studio/src/store.ts" as string);
    const { AnnotationSession } = await import(/* @vite-ignore */ coreUrl);
    const exhibit = (await loadLibraryMeta()).exhibits.find((e: { slug: string }) => location.hash.includes(e.slug));
    return (await AnnotationSession.load(await openExhibitAnnotationsDir(exhibit.slug), "x")).entries.map((r: { target: { selector: { value: string } } }) => r.target.selector.value);
  }, CORE_URL)).toEqual(items.map((item) => item.target.selector.value)); // the notes are stored a moment after they are added
  // The reader has them in the same places, in the pixels of the picture.
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const marks = page.locator("[id^=archie-region-]");
  await expect(marks).toHaveCount(4);
  if (process.env.SHOT) { await page.waitForTimeout(800); await page.screenshot({ path: `${process.env.SHOT}/shapes-reader.png` }); }
  const places = await marks.evaluateAll((all) => Object.fromEntries(all.map((el) => {
    const b = (el as SVGGraphicsElement).getBBox(), [x, y] = el.getAttribute("transform")!.match(/-?[\d.]+/g)!.map(Number) as [number, number];
    return [el.getAttribute("aria-label"), [x + b.x, y + b.y, b.width, b.height].map(Math.round)];
  })));
  expect(places).toEqual({ outline: [40, 40, 80, 50], ellipse: [60, 60, 40, 40], moved: [40, 110, 40, 30], angle: [107, 27, 67, 56] });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Turn right" }).click();
  await expect(page.getByText("Turned “corners” to the right.")).toBeVisible();
  await page.waitForTimeout(500); // the picture comes to rest
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/shapes-after.png` });
  // The browser itself says where each kept shape is, in the pixels of the turned picture. It is no code of Archie.
  const boxes = () => page.evaluate(async (coreUrl) => {
    const { loadLibraryMeta, openExhibitAnnotationsDir } = await import("/studio/src/store.ts" as string);
    const { AnnotationSession } = await import(/* @vite-ignore */ coreUrl);
    const exhibit = (await loadLibraryMeta()).exhibits.find((e: { slug: string }) => location.hash.includes(e.slug));
    const notes = (await AnnotationSession.load(await openExhibitAnnotationsDir(exhibit.slug), "x")).notes() as { target: { selector: { value: string } }; body: { value: string }[] }[];
    return Object.fromEntries(notes.map((n) => {
      const host = document.createElement("div");
      host.innerHTML = n.target.selector.value;
      const svg = host.firstElementChild as SVGSVGElement;
      svg.style.cssText = "position:fixed;left:0;top:0;width:300px;height:400px";
      document.body.append(host);
      const b = svg.firstElementChild!.getBoundingClientRect();
      host.remove();
      return [n.body[0]!.value, [b.x, b.y, b.width, b.height].map(Math.round)];
    }));
  }, CORE_URL);
  await expect.poll(boxes).toEqual({ outline: [210, 40, 50, 80], ellipse: [200, 60, 40, 40], moved: [160, 40, 30, 40], angle: [217, 107, 56, 67] });
});

test("an outline that is not finished is not dropped by a turn, and “About this image” leads to the buttons of a long list", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await page.goto("/studio/");
  const plain = Buffer.from(await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(400, 300);
    canvas.getContext("2d")!.fillRect(0, 0, 400, 300);
    return [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())];
  }));
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [{ name: "plain.png", mimeType: "image/png", buffer: plain }]);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: "1 plain", exact: true }).click();
  await page.getByRole("button", { name: "Outline", exact: true }).click();
  await expect(page.locator(".a9s-osd-drawinglayer > g")).toBeAttached();
  await page.waitForTimeout(500); // the picture comes to rest
  const corners = await onScreen(page, [[100, 100], [200, 100], [200, 200]]);
  for (const [x, y] of corners) { await page.mouse.click(x, y); await page.waitForTimeout(350); } // two quick presses would end it
  await page.getByRole("button", { name: "Turn right" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "You are drawing an outline, and a turn would drop it." })).toBeVisible();
  if (process.env.SHOT) for (const [width, height] of [[390, 844], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.getByRole("button", { name: "Turn right" }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.SHOT}/turn-outline-${width}.png` });
  }
  const [first] = await onScreen(page, [[100, 100]]);
  await page.mouse.move(first![0], first![1]);
  await page.mouse.click(first![0], first![1]);
  await page.keyboard.type("an outline");
  await page.getByRole("button", { name: "Turn right" }).click();
  await expect(page.getByText("Turned “plain” to the right.")).toBeVisible();
  await expect(page.locator(".notes-list li")).toHaveCount(1);

  const lines = Array.from({ length: 60 }, (_, i) => `plain,note ${i},${i},10,20,10`).join("\n");
  await page.getByLabel("Add notes from a CSV file").setInputFiles({ name: "notes.csv", mimeType: "text/csv", buffer: Buffer.from(`object,comment,x,y,w,h\n${lines}\n`) });
  await page.getByRole("button", { name: "Add the notes" }).click();
  const about = page.getByRole("button", { name: "About this image" });
  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.locator(".notes-list li").first().scrollIntoViewIfNeeded();
    await expect(page.getByRole("button", { name: "Turn left" })).not.toBeInViewport();
    await about.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Turn left" })).toBeFocused();
    await expect(page.getByRole("button", { name: "Turn left" })).toBeInViewport();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/turn-long-${width}.png` });
  }
});
