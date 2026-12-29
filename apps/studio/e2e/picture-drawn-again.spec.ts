// A picture that Archie draws again stands upright and keeps its colours. The stored files are read, by pixel: vitest
// has no canvas.
import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { chooseFolder } from "./from-computer.js";
import { outputFolder } from "./output-folder.js";
import { readStored } from "./stored-text.js";

/** A TIFF whose four quarters are red, green / blue, white when it is shown as its orientation says. */
function tiff(orientation: number, w = 60, h = 40): Buffer {
  const sideways = orientation > 4, [cols, rows] = sideways ? [h, w] : [w, h];
  const pixels = Buffer.alloc(cols * rows * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const right = w - 1 - x, low = h - 1 - y;
    const [col, row] = [[x, y], [right, y], [right, low], [x, low], [y, x], [y, right], [low, right], [low, x]][orientation - 1]!;
    pixels.set(y < h / 2 ? (x < w / 2 ? [255, 0, 0] : [0, 255, 0]) : x < w / 2 ? [0, 0, 255] : [255, 255, 255], (row! * cols! + col!) * 3);
  }
  const tags: [tag: number, type: 3 | 4, count: number, value: number][] = [
    [256, 3, 1, cols!], [257, 3, 1, rows!], [258, 3, 3, 8 + 2 + 11 * 12 + 4], [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, 1, 156], [274, 3, 1, orientation],
    [277, 3, 1, 3], [278, 3, 1, rows!], [279, 4, 1, pixels.length], [284, 3, 1, 1],
  ];
  const head = Buffer.alloc(156);
  head.write("II*\0", "latin1"); head.writeUInt32LE(8, 4); head.writeUInt16LE(tags.length, 8);
  tags.forEach(([tag, type, count, value], i) => { const at = 10 + i * 12; head.writeUInt16LE(tag, at); head.writeUInt16LE(type, at + 2); head.writeUInt32LE(count, at + 4); head.writeUInt32LE(value, at + 8); });
  for (let i = 0; i < 3; i++) head.writeUInt16LE(8, 146 + i * 2);
  return Buffer.concat([head, pixels]);
}

async function importAll(page: Page, files: Record<string, Buffer>): Promise<void> {
  const dir = outputFolder("drawn-again");
  for (const [name, bytes] of Object.entries(files)) writeFileSync(`${dir}/${name}`, bytes);
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  for (const name of Object.keys(files)) await expect(page.getByRole("button", { name: `Details — ${name.replace(/\.[^.]+$/, "")}`, exact: true })).toBeVisible({ timeout: 60_000 });
}

/** The size of each stored picture in `folder`, and its colour at these parts of it, in a space that holds strong colours. */
const stored = (page: Page, folder: "assets" | "assets-thumb", at: [number, number][]) => readStored(() => page.evaluate(async ({ folder, at }) => {
  const out: Record<string, { size: string; colours: number[][] }> = {};
  const walk = async (dir: any, inside: boolean): Promise<void> => {
    for await (const [name, h] of dir.entries()) {
      if (h.kind === "directory") { await walk(h, name === folder); continue; }
      if (!inside) continue;
      const bmp = await createImageBitmap(await h.getFile()), ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d", { colorSpace: "display-p3" })!;
      ctx.drawImage(bmp, 0, 0);
      out[name.replace(/^[^-]+-/, "").replace(/\.[^.]+$/, "")] = { size: `${bmp.width} × ${bmp.height}`, colours: at.map(([x, y]) => [...ctx.getImageData(Math.floor(x * bmp.width), Math.floor(y * bmp.height), 1, 1).data.slice(0, 3)]) };
    }
  };
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project"), false);
  return out;
}, { folder, at }));
const near = (a: number[], b: number[]) => a.every((n, i) => Math.abs(n - b[i]!) <= 12);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await page.goto("/studio/");
});

test("a TIFF stands as its orientation says, for each of the eight", async ({ page }) => {
  await importAll(page, Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((o) => [`scan${o}.tif`, tiff(o)])));
  const found = await stored(page, "assets", [[.25, .25], [.75, .25], [.25, .75], [.75, .75]]);
  const name = ([r, g, b]: number[]) => (r! > 180 ? (g! > 180 ? "white" : "red") : g! > 180 ? "green" : b! > 180 ? "blue" : "?");
  expect(Object.fromEntries(Object.entries(found).map(([k, f]) => [k, `${f.size} ${f.colours.map(name).join()}`]))).toEqual(
    Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((o) => [`scan${o}`, "60 × 40 red,green,blue,white"])));
});

test("a photo with strong colours keeps them when it is turned or made smaller", async ({ page }) => {
  const photo = async (w: number, h: number): Promise<Buffer> => Buffer.from(await page.evaluate(async ([w, h]) => {
    const canvas = new OffscreenCanvas(w!, h!), ctx = canvas.getContext("2d", { colorSpace: "display-p3" })!;
    ctx.fillStyle = "color(display-p3 1 0 0)"; ctx.fillRect(0, 0, w!, h!);
    return [...new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: .95 })).arrayBuffer())];
  }, [w, h]));
  const jpeg = await photo(900, 700), turn = Buffer.from("ffe1002245786966000049492a0008000000010012010300010000000600000000000000", "hex");
  await importAll(page, { "turned.jpg": Buffer.concat([jpeg.subarray(0, 2), turn, jpeg.subarray(2)]), "wide.jpg": await photo(6400, 700) });
  for (const folder of ["assets", "assets-thumb"] as const) for (const [name, { colours }] of Object.entries(await stored(page, folder, [[.5, .5]])))
    expect(near(colours[0]!, [255, 0, 0]), `${folder} ${name}: ${colours[0]}`).toBe(true);
  // The tiles of a website, on the page and in the workers.
  const tiles = await page.evaluate(async (bytes) => {
    const blob = new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }), { sliceToDziAuto } = await import("/studio/src/dzi-slice-pool.ts" as string);
    const colours: number[][] = [];
    for (const workers of [true, false]) {
      if (!workers) delete (window as { Worker?: unknown }).Worker;
      for (const tile of (await sliceToDziAuto(blob, 900, 700, "x")).tiles.values()) {
        const ctx = new OffscreenCanvas(1, 1).getContext("2d", { colorSpace: "display-p3" })!;
        ctx.drawImage(await createImageBitmap(tile), 0, 0);
        colours.push([...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)]);
      }
    }
    return colours;
  }, [...jpeg]);
  expect(tiles.filter((c) => !near(c, [255, 0, 0]))).toEqual([]);
});
