// A place in percent (Media Fragments URI 1.0, 4.2.2). The canvas engine reads only pixels, and one such note hid all others.
import { expect, test, type Page } from "@playwright/test";
import { chooseFiles } from "./from-computer.js";
import { CORE_URL } from "./persisted-targets.js";

const places = (page: Page) => page.evaluate(async (coreUrl) => {
  const { loadLibraryMeta, openExhibitAnnotationsDir } = await import("/studio/src/store.ts" as string);
  const { AnnotationSession } = await import(/* @vite-ignore */ coreUrl);
  const exhibit = (await loadLibraryMeta()).exhibits.find((e: { slug: string }) => location.hash.includes(e.slug));
  const notes = (await AnnotationSession.load(await openExhibitAnnotationsDir(exhibit.slug), "x")).notes() as { target: { selector: { value: string } }; body: { value: string }[] }[];
  return Object.fromEntries(notes.map((n) => [n.body[0]!.value, n.target.selector.value]));
}, CORE_URL);

test("notes in percent come in at their place, and one that is stored already hides no other", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await page.goto("/studio/");
  const picture = Buffer.from(await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(400, 300), ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#dde";
    ctx.fillRect(0, 0, 400, 300);
    return [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())];
  }));
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [{ name: "plate.png", mimeType: "image/png", buffer: picture }]);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: "1 plate", exact: true }).click();
  const canvas = await page.evaluate(() => { const [, slug, , id] = location.hash.slice(1).split("/"); return `https://other.example/${slug}/canvas/${decodeURIComponent(id!)}`; });
  const note = (value: string, place: string) => ({ type: "Annotation", body: [{ type: "TextualBody", value }], target: `${canvas}#xywh=${place}` });
  await page.getByLabel("Add notes from a file", { exact: true }).setInputFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify([note("in pixels", "40,40,80,60"), note("in percent", "percent:50,50,25,20")])) });
  await expect(page.getByText("Added 2 notes.")).toBeVisible();
  await expect.poll(() => places(page)).toEqual({ "in pixels": "xywh=40,40,80,60", "in percent": "xywh=pixel:200,150,100,60" });

  // As an earlier Archie stored it.
  await page.evaluate(async (coreUrl) => {
    const { loadLibraryMeta, openExhibitAnnotationsDir } = await import("/studio/src/store.ts" as string);
    const { AnnotationSession } = await import(/* @vite-ignore */ coreUrl);
    const exhibit = (await loadLibraryMeta()).exhibits.find((e: { slug: string }) => location.hash.includes(e.slug));
    const dir = await openExhibitAnnotationsDir(exhibit.slug), session = await AnnotationSession.load(dir, () => "x");
    const like = session.notes()[0];
    session.createNote({ target: { ...like.target, selector: { ...like.target.selector, value: "xywh=percent:10,60,20,20" } }, body: [{ type: "TextualBody", value: "stored before", purpose: "commenting" }] });
    await session.save(dir);
  }, CORE_URL);
  await page.reload();
  const list = page.getByRole("list", { name: "Notes on this item" });
  await expect(list.getByRole("listitem")).toHaveCount(3);
  const press = async (x: number, y: number) => {
    const at = await page.locator(".a9s-osd-drawinglayer > g").evaluate((g, [x, y]) => { const p = new DOMPoint(x, y).matrixTransform((g as SVGGElement).getScreenCTM()!); return [p.x, p.y] as [number, number]; }, [x, y]);
    await page.mouse.click(...at);
  };
  const words = page.getByRole("textbox", { name: /^(Note|Comment)/ }).first();
  const opens = async (x: number, y: number, name: string) => { await page.waitForTimeout(500); await press(x, y); await expect(words).toHaveValue(name); await page.keyboard.press("Escape"); };
  await expect(page.locator(".a9s-osd-drawinglayer > g")).toBeAttached();
  await opens(80, 85, "in pixels");
  await opens(250, 190, "in percent");
  await list.getByText("stored before").click();
  await expect(words).toHaveValue("stored before");
  await page.keyboard.press("Escape");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/percent.png` });

  await page.getByRole("button", { name: "Turn right" }).click();
  await expect(page.getByText("Turned “plate” to the right.")).toBeVisible();
  await expect.poll(() => places(page)).toEqual({ "in pixels": "xywh=200,40,60,80", "in percent": "xywh=pixel:90,200,60,100", "stored before": "xywh=percent:20,10,20,20" });
  await opens(230, 100, "in pixels");

  // The reader, which is the embed too.
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.locator("[id^=archie-region-]")).toHaveCount(2);
  const read = page.getByRole("dialog", { name: "Preview" }).getByRole("list", { name: "Notes on this item" });
  await read.getByText("stored before").click();
  await expect(page.locator("archie-viewer .open-note")).toContainText("stored before");
});
