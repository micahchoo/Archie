// At Web quality a photo that the browser cannot convert goes out as it is stored. Only a real reader shows that
// its note is still on the thing it was drawn around: the reader places a note by the image that it loaded.
import { writeFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { drawBox } from "./draw-box.js";
import { chooseFolder } from "./from-computer.js";
import { outputFolder } from "./output-folder.js";

test.setTimeout(90_000);
type Box = [left: number, top: number, right: number, bottom: number];

/** Where the red square of the photo is on the screen. The small map in the lower right corner repeats it, so
 *  that part is left out. */
async function redOnScreen(page: Page, canvas: Locator): Promise<Box> {
  const { x, y, width, height } = (await canvas.boundingBox())!;
  const within = { x, y, width: width * 0.8, height: height * 0.8 };
  const shot = (await page.screenshot({ clip: within })).toString("base64");
  const [l, t, r, b] = await page.evaluate(async (shot) => {
    const image = new Image();
    image.src = `data:image/png;base64,${shot}`;
    await image.decode();
    const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, image.width, image.height);
    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i]! < 150 || data[i + 1]! > data[i]! * 0.45 || data[i + 2]! > data[i]! * 0.45) continue;
      const x = (i / 4) % image.width, y = Math.floor(i / 4 / image.width);
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
    }
    return box;
  }, shot);
  return [l + within.x, t + within.y, r + within.x, b + within.y];
}

for (const converts of [true, false]) {
  test(`the note stays on its subject when the photo ${converts ? "is converted" : "cannot be converted"}`, async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("archie.displayName.v1", "Tester");
      const w = window as any;
      w.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("site-out", { create: true });
      // Both ways to convert a photo fail while `__fail` is set: the worker gets a broken file, the page cannot decode.
      const post = Worker.prototype.postMessage, decode = window.createImageBitmap;
      Worker.prototype.postMessage = function (this: Worker, m: any, ...rest: any[]) { return (post as any).call(this, w.__fail && m?.kind === "master" ? { ...m, file: new Blob(["x"]) } : m, ...rest); };
      w.createImageBitmap = (...a: any[]) => (w.__fail ? Promise.reject(new DOMException("forced", "InvalidStateError")) : (decode as any)(...a));
    });
    await page.goto("/studio/");
    const jpeg = await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(4000, 3000), ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#5c5c5c"; ctx.fillRect(0, 0, 4000, 3000);
      ctx.fillStyle = "#f00"; ctx.fillRect(1600, 1200, 600, 500);
      return btoa(Array.from(new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg" })).arrayBuffer()), (b) => String.fromCharCode(b)).join(""));
    });
    const dir = outputFolder("photos");
    writeFileSync(`${dir}/plate.jpg`, Buffer.from(jpeg, "base64"));
    await page.getByRole("button", { name: /New exhibit/ }).first().click();
    await chooseFolder(page, dir);
    await page.getByRole("button", { name: /Create exhibit/ }).click();
    await page.getByRole("button", { name: /^1 plate/ }).click();

    const canvas = page.locator(".openseadragon-canvas").first();
    /** The red square, when the picture has stopped moving. */
    const redAtRest = async (): Promise<Box> => {
      let red: Box = [0, 0, 0, 0];
      await expect.poll(async () => {
        const last = red;
        red = await redOnScreen(page, canvas);
        return Number.isFinite(red[0]) && String(last) === String(red);
      }, { intervals: [300] }).toBe(true);
      return red;
    };
    await expect(canvas).toBeVisible();
    await redAtRest();
    await page.getByRole("button", { name: "Box", exact: true }).click();
    const red = await redAtRest(); // the note's bar makes the picture move
    await drawBox(page, [red[0], red[1]], [red[2], red[3]]);
    await expect(page.locator(".note-editor-region")).toBeVisible();

    // Files that report 150 MB make Archie move the publish to Web quality.
    await page.evaluate(() => { Object.defineProperty(File.prototype, "size", { configurable: true, get: () => 150e6 }); });
    await page.locator(".publish-signal").click();
    const dialog = page.getByRole("dialog", { name: "Publish" });
    await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(1);
    await page.evaluate((fail) => { delete (File.prototype as any).size; (window as any).__fail = fail; }, !converts);

    await dialog.getByRole("button", { name: "Preview as reader" }).click();
    const reader = dialog.locator("archie-viewer");
    await reader.getByText("photos", { exact: true }).last().click();
    await reader.getByText("plate").first().click();
    const shown = reader.locator(".openseadragon-canvas").first();
    await expect(shown).toBeVisible();
    const mark = () => reader.evaluate((e) => {
      const shape = e.shadowRoot!.querySelector('[id^="archie-region-"] :is(rect, polygon, path), [id^="archie-region-"]:is(rect, polygon, path)');
      const b = shape?.getBoundingClientRect();
      return b ? [b.left, b.top, b.right, b.bottom] : null;
    });
    await expect.poll(async () => {
      const red = await redOnScreen(page, shown), at = await mark();
      return at && Number.isFinite(red[0]) ? Math.max(...at.map((v, i) => Math.abs(v - red[i]!))) : 999;
    }, { message: "how far, in screen pixels, the mark is from the red square" }).toBeLessThan(4);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/note-${converts ? "converted" : "stored"}.png` });

    await dialog.getByRole("button", { name: "← Back" }).click();
    await dialog.getByRole("button", { name: /Export a copy|file instead|export/i }).last().click();
    await dialog.getByRole("button", { name: /A folder with the reader built in/ }).click();
    await expect(dialog.getByRole("heading", { name: /Your site is in/ })).toBeVisible({ timeout: 30_000 });
    const kept = dialog.getByRole("status").filter({ hasText: "full size" });
    if (converts) await expect(kept).toHaveCount(0);
    else await expect(kept.getByRole("listitem")).toHaveText("1 image, because it couldn't be converted.");

    const site = await page.evaluate(async () => {
      (window as any).__fail = false;
      const files: string[] = [], bytes: number[][] = [];
      let canvas: any;
      const walk = async (dir: any, at: string): Promise<void> => {
        for await (const [name, h] of dir.entries()) {
          if (h.kind === "directory") { await walk(h, `${at}${name}/`); continue; }
          if (name === "manifest.json") canvas = JSON.parse(await (await h.getFile()).text()).items[0];
          if (!/\/assets(-thumb)?\/$/.test(at)) continue;
          files.push(`${at.split("/").at(-2)}/*.${name.split(".").at(-1)}`);
          if (!at.endsWith("/assets/")) continue;
          const image = await createImageBitmap(await h.getFile());
          bytes.push([image.width, image.height]);
        }
      };
      await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle("site-out"), "");
      return { files: files.sort(), size: bytes, says: [canvas.width, canvas.height, canvas.items[0].items[0].body.format ?? "no type"] };
    });
    expect(site).toEqual(converts
      ? { files: ["assets-thumb/*.webp", "assets/*.webp"], size: [[2400, 1800]], says: [2400, 1800, "image/webp"] }
      : { files: ["assets-thumb/*.jpg", "assets/*.jpg"], size: [[4000, 3000]], says: [4000, 3000, "no type"] }); // as at Archival: an import records no type
  });
}
