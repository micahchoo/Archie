// A picture that Archie draws again still says who made it, in every full picture of a website. Only a real browser
// shows it: a canvas is what loses the text, and vitest has none.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { openPlaces, toCopies } from "./exhibit-pages.js";
import { chooseFolder } from "./from-computer.js";
import { outputFolder } from "./output-folder.js";
import { readStored } from "./stored-text.js";

test.setTimeout(120_000);
const FIXTURES = "src/location/fixtures";
const LINES = ["KEEP creator", "KEEP rights", "KEEP credit", "KEEP description", "https://KEEP.example/licence", "KEEP artist", "KEEP copyright"];

/** A photo of this size with everything that `owner.jpg` says in front of its picture. `turn` = its EXIF orientation. */
async function photo(page: Page, w: number, h: number, turn: number): Promise<Buffer> {
  const base64 = await page.evaluate(async ([w, h]) => {
    const canvas = new OffscreenCanvas(w!, h!);
    const ctx = canvas.getContext("2d")!;
    for (let x = 0; x < w!; x += 40) { ctx.fillStyle = `hsl(${x % 360} 70% ${30 + (x % 50)}%)`; ctx.fillRect(x, 0, 40, h!); }
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg" })).arrayBuffer());
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }, [w, h]);
  const owner = readFileSync(`${FIXTURES}/owner.jpg`);
  const segments: Buffer[] = [];
  for (let at = 2; owner[at + 1] !== 0xda; at += 2 + owner.readUInt16BE(at + 2)) {
    if (owner[at + 1] === 0xe1 || owner[at + 1] === 0xed) segments.push(owner.subarray(at, at + 2 + owner.readUInt16BE(at + 2)));
  }
  const text = Buffer.concat(segments);
  const tag = text.indexOf(Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6]));
  expect(tag).toBeGreaterThan(0);
  text[tag + 9] = turn;
  const jpeg = Buffer.from(base64, "base64");
  return Buffer.concat([jpeg.subarray(0, 2), text, jpeg.subarray(2)]);
}

/** The files under `top` in the browser's own disk whose path ends so, by their name. */
async function files(page: Page, top: string, folder: string): Promise<Map<string, Buffer>> {
  const found = await readStored(() => page.evaluate(async ([top, folder]) => {
    const out: [string, string][] = [];
    const walk = async (dir: any, at: string): Promise<void> => {
      for await (const [name, h] of dir.entries()) {
        if (h.kind === "directory") { await walk(h, `${at}${name}/`); continue; }
        if (!at.endsWith(`/${folder}/`)) continue;
        const bytes = new Uint8Array(await (await h.getFile()).arrayBuffer());
        let s = "";
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        out.push([name, btoa(s)]);
      }
    };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(top!, { create: true }), "/");
    return out;
  }, [top, folder]));
  return new Map(found.map(([name, base64]) => [name, Buffer.from(base64, "base64")]));
}
const missing = (bytes: Buffer) => LINES.filter((line) => !bytes.includes(line));

test("a turned photo, a very large one and a TIFF keep their credits in a website, at both qualities", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "Tester");
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle((window as any).__to, { create: true });
  });
  await page.goto("/studio/");
  const dir = outputFolder("photos");
  const turned = await photo(page, 3000, 2000, 6);
  writeFileSync(`${dir}/turned.jpg`, turned);
  writeFileSync(`${dir}/wide.jpg`, await photo(page, 6400, 700, 1));
  copyFileSync(`${FIXTURES}/owner.tif`, `${dir}/scan.tif`);
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  for (const name of ["turned", "wide", "scan"]) await expect(page.getByRole("button", { name: `Details — ${name}`, exact: true })).toBeVisible({ timeout: 60_000 });

  // The author's own store: the photo from before the turn, byte for byte.
  const own = [...await files(page, "archie-demo-project", "assets-original")].find(([name]) => name.endsWith("-turned.jpg"))!;
  expect(own[1].equals(turned)).toBe(true);
  /** A copy for others has only the id of an item in the name of its file (ADR-0034). */
  const nameOf = new Map([...(await files(page, "archie-demo-project", "assets")).keys()].map((name) => [name.split("-")[0]!, /-(\w+)\./.exec(name)![1]!]));

  for (const quality of ["Full quality", "Web quality"] as const) {
    await page.evaluate((to) => { (window as any).__to = to; }, quality);
    const dialog = await openPlaces(page);
    const choice = dialog.locator("details.quality");
    await choice.locator("summary").click();
    await choice.getByRole("radio", { name: new RegExp(`^${quality}`) }).check();
    await toCopies(dialog);
    await dialog.getByRole("button", { name: /a folder with the reader built in/i }).click();
    await expect(dialog.getByRole("heading", { name: /Your site is in/ })).toBeVisible({ timeout: 60_000 });
    const full = quality === "Full quality";
    const sent = new Map([...await files(page, quality, "assets")].map(([name, bytes]) => { const [id, ending] = name.split("."); return [`${nameOf.get(id!)}.${ending}`, bytes]; }));
    const out = outputFolder(full ? "full" : "web");
    for (const [name, bytes] of sent) writeFileSync(`${out}/${name}`, bytes);
    expect([...sent.keys()].sort()).toEqual(full ? ["scan.webp", "turned.jpg", "wide.jpg"] : ["scan.webp", "turned.webp", "wide.webp"]);
    for (const [name, bytes] of sent) {
      // `owner.tif` is the same picture with the same words.
      expect([quality, name, missing(bytes)]).toEqual([quality, name, []]);
      expect([quality, name, bytes.includes("SECRET")]).toEqual([quality, name, false]);
    }
    // The picture stands upright, once: a tag that turns it again would lay it on its side.
    const shape = await page.evaluate(async (base64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/*;base64,${base64}`)).blob(), { imageOrientation: "from-image" });
      return bmp.width < bmp.height;
    }, sent.get(full ? "turned.jpg" : "turned.webp")!.toString("base64"));
    expect(shape).toBe(true);
    // The small pictures stay small.
    for (const [name, bytes] of await files(page, quality, "assets-thumb")) expect([name, bytes.includes("KEEP")]).toEqual([name, false]);
    await page.reload();
    await expect(page.locator(".publish-signal")).toBeVisible({ timeout: 30_000 });
  }
});
