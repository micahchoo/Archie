// A turn on a device that gets full in the middle of it. The browser itself limits the store here, because how much room
// a file needs while it is written is a matter of the browser. move-and-turn.test.ts has every amount of free space.
import { expect, test, type Page } from "@playwright/test";
import { chooseFiles } from "./from-computer.js";
import { CORE_URL } from "./persisted-targets.js";

const NOTES = 60;
/** What the store has: how the picture stands, and how the box of each note stands. Each is higher than wide after a turn. */
const stored = (page: Page) => page.evaluate(async (coreUrl) => {
  const { loadLibraryMeta, openExhibitAnnotationsDir, readAssetBlob } = await import("/studio/src/store.ts" as string);
  const { AnnotationSession } = await import(/* @vite-ignore */ coreUrl);
  const exhibit = (await loadLibraryMeta()).exhibits.find((e: { slug: string }) => location.hash.includes(e.slug)), item = exhibit.objects[0];
  const bmp = await createImageBitmap(await readAssetBlob(exhibit.slug, item.source.slice("/assets/".length)));
  const notes = (await AnnotationSession.load(await openExhibitAnnotationsDir(exhibit.slug), "x")).notes() as { target: { selector: { value: string } } }[];
  const how = (w: number, h: number) => (h > w ? "stands" : "lies");
  return {
    picture: how(bmp.width, bmp.height), item: how(item.width, item.height), count: notes.length,
    notes: [...new Set(notes.map((n) => { const [, , w, h] = n.target.selector.value.match(/[-\d.]+/g)!.map(Number); return how(w!, h!); }))].join(),
  };
}, CORE_URL);
const all = (how: string) => ({ picture: how, item: how, count: NOTES, notes: how });

test("a full device: the picture and its notes are of one turn, at once and after each reload", async ({ page, context }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await page.goto("/studio/");
  const noise = Buffer.from(await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(120, 90), ctx = canvas.getContext("2d")!, dots = ctx.createImageData(120, 90);
    dots.data.forEach((_, i) => { dots.data[i] = i % 4 === 3 ? 255 : (i * 7919) % 251; });
    ctx.putImageData(dots, 0, 0);
    return [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())];
  }));
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [{ name: "noise.png", mimeType: "image/png", buffer: noise }]);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: "1 noise", exact: true }).click();
  await page.getByLabel("Add notes from a CSV file").setInputFiles({ name: "notes.csv", mimeType: "text/csv", buffer: Buffer.from(`object,comment,x,y,w,h\n${Array.from({ length: NOTES }, (_, i) => `noise,note ${i},${i},10,20,10`).join("\n")}\n`) });
  await expect.poll(() => stored(page)).toEqual(all("lies"));

  const cdp = await context.newCDPSession(page), origin = new URL(page.url()).origin;
  const usage = () => page.evaluate(async () => (await navigator.storage.estimate()).usage!);
  const turnButton = (side: string) => page.getByRole("button", { name: `Turn ${side}`, exact: true });
  const ends = new Set<string>();
  for (const room of [20_000, 50_000, 65_000, 80_000, 100_000, 140_000]) {
    await cdp.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: (await usage()) + room });
    await turnButton("right").click();
    const refused = page.getByText("The picture was not turned", { exact: false }), did = page.getByText("Turned “noise” to the right.");
    await expect(refused.or(did).first()).toBeVisible({ timeout: 20_000 });
    const end = await did.isVisible() ? "stands" : "lies";
    ends.add(end);
    if (end === "lies") await expect(page.getByText("Notes couldn't be stored")).toHaveCount(0); // the store has them as they were
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/full-${room}.png` });
    await test.step(`${room} bytes: it ${end}`, async () => {
      for (let i = 0; i < 2; i++) {
        await page.reload();
        await expect(turnButton("left")).toBeVisible();
        expect(await stored(page)).toEqual(all(end));
      }
      await cdp.send("Storage.overrideQuotaForOrigin", { origin });
      await page.reload();
      await expect(turnButton("left")).toBeVisible();
      expect(await stored(page)).toEqual(all(end));
      if (end === "stands") {
        await turnButton("left").click();
        await expect(page.getByText("Turned “noise” to the left.")).toBeVisible();
        await expect.poll(() => stored(page)).toEqual(all("lies"));
        await page.reload();
        await expect(turnButton("left")).toBeVisible();
      }
    });
  }
  expect([...ends].sort()).toEqual(["lies", "stands"]);
});
