import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chooseFolder } from "./from-computer.js";
import { readStored } from "./stored-text.js";

// An imported image is decoded once: the thumbnail comes from the same decode as the display master.
// Vitest has no image decoder, so only a real browser can count decodes and compare the stored bytes.

const MASTER_CAP = 6000;
const THUMB_DIM = 640;

interface Photo { name: string; w: number; h: number; type: "image/jpeg" | "image/png"; alpha?: true; exif?: true }
// One per route through the bake. The long thin ones pass the master cap without costing a huge decode.
const PHOTOS: Photo[] = [
  { name: "plain.jpg", w: 1600, h: 1200, type: "image/jpeg" },
  { name: "turned.jpg", w: 1600, h: 1200, type: "image/jpeg", exif: true },
  { name: "phone.jpeg", w: 1500, h: 1100, type: "image/jpeg", exif: true },
  { name: "misnamed.png", w: 1400, h: 1000, type: "image/jpeg", exif: true }, // so the browser calls it image/png
  { name: "clear.png", w: 1201, h: 900, type: "image/png", alpha: true },
  { name: "wide.jpg", w: 6400, h: 700, type: "image/jpeg" },
  { name: "wide-clear.png", w: 6400, h: 700, type: "image/png", alpha: true },
  { name: "small.jpg", w: 500, h: 400, type: "image/jpeg" },
];
/** One photo per import route: the turned photo, and the shrunk JPEG. Both are big enough to need a thumbnail. */
const ONE_PER_ROUTE = PHOTOS.filter((p) => p.name === "turned.jpg" || p.name === "wide.jpg");
const stem = (name: string) => name.replace(/\.[^.]+$/, "");

/** An EXIF block that holds only Orientation = 6 (turn 90° clockwise), put directly after the JPEG SOI. */
function withOrientation6(jpeg: Buffer): Buffer {
  const app1 = Buffer.from("ffe1002245786966000049492a00080000000100120103000100000006000000" + "00000000", "hex");
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

async function makePhotos(page: Page, dir: string, photos: Photo[]): Promise<Map<string, Buffer>> {
  mkdirSync(dir, { recursive: true });
  const files = new Map<string, Buffer>();
  for (const p of photos) {
    const base64 = await page.evaluate(async ({ w, h, type, alpha }) => {
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext("2d")!;
      // Fine diagonal detail: a different resampling path gives different thumbnail bytes.
      for (let y = 0; y < h; y += 7) for (let x = 0; x < w; x += 7) {
        ctx.fillStyle = `rgba(${(x * 13 + y * 5) % 256},${(x * 3 + y * 29) % 256},${(x * y) % 256},${alpha ? 0.25 + ((x >> 5) % 4) / 4 : 1})`;
        ctx.fillRect(x, y, 7, 7);
      }
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type, quality: 0.9 })).arrayBuffer());
      let s = "";
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    }, p);
    const raw = Buffer.from(base64, "base64");
    const bytes = p.exif ? withOrientation6(raw) : raw;
    files.set(p.name, bytes);
    writeFileSync(join(dir, p.name), bytes);
  }
  return files;
}

type Hooks = {
  /** Take Worker away, so every bake runs through bake.ts on the page. */
  noWorker?: boolean;
  /** Make a thumbnail-sized encode fail in the worker only, or in the worker and on the page. */
  failThumbs?: "worker" | "everywhere";
};

/** Count createImageBitmap calls in the page and in each worker. Install before the app loads. */
async function watchBakes(page: Page, hooks: Hooks = {}): Promise<string[]> {
  const decodes: string[] = [];
  page.on("console", (m) => { if (m.text().startsWith("DECODE ")) decodes.push(m.text()); });
  await page.addInitScript(({ noWorker, failThumbs, thumbDim }) => {
    const count = `{ const decode = self.createImageBitmap.bind(self);
      self.createImageBitmap = (...a) => { console.log("DECODE " + (self.document ? "page" : "worker") + " " + (a[0].name || a[0].type)); return decode(...a); }; }`;
    const fail = `{ const encode = OffscreenCanvas.prototype.convertToBlob;
      OffscreenCanvas.prototype.convertToBlob = function (o) {
        return Math.max(this.width, this.height) <= ${thumbDim} ? Promise.reject(new Error("no thumbnail")) : encode.call(this, o); }; }`;
    (0, eval)(count);
    if (failThumbs === "everywhere") {
      const toBlob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (cb, ...rest) {
        if (Math.max(this.width, this.height) <= thumbDim) cb(null);
        else toBlob.call(this, cb, ...rest);
      };
    }
    if (noWorker) { delete (window as { Worker?: unknown }).Worker; return; }
    const Real = window.Worker;
    const prelude = `data:text/javascript,${encodeURIComponent(failThumbs ? count + fail : count)}`;
    window.Worker = class extends Real {
      constructor(url: string | URL, opts?: WorkerOptions) {
        const src = `import ${JSON.stringify(prelude)}; import ${JSON.stringify(new URL(url, location.href).href)};`;
        super(URL.createObjectURL(new Blob([src], { type: "text/javascript" })), opts);
      }
    };
  }, { ...hooks, thumbDim: THUMB_DIM });
  return decodes;
}

/** Import the folder through the dialog; resolves when every photo is in the exhibit. */
async function importPhotos(page: Page, dir: string, photos: Photo[]): Promise<void> {
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  for (const p of photos) {
    await expect(page.getByRole("button", { name: `Details — ${stem(p.name)}`, exact: true })).toBeVisible({ timeout: 60_000 });
  }
}

/** What the store holds for each photo, beside what it must hold, as byte digests. The expected bytes
 *  are made here from the source photo and the browser's own canvas, not with Archie's bake code. */
async function storedAndExpected(page: Page, sources: Map<string, Buffer>, photos: Photo[]) {
  return readStored(() => page.evaluate(async ({ photos, cap, thumbDim }) => {
    const digest = async (b: Blob) => `${b.size} ${[...new Uint8Array(await crypto.subtle.digest("SHA-256", await b.arrayBuffer()))].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
    const fit = (w: number, h: number, max: number) => {
      const s = Math.min(1, max / Math.max(w, h));
      return [Math.round(w * s), Math.round(h * s)] as const;
    };
    const draw = (src: CanvasImageSource, w: number, h: number) => {
      const c = new OffscreenCanvas(w, h);
      c.getContext("2d")!.drawImage(src, 0, 0, w, h);
      return c;
    };
    const stored: Record<string, Record<string, Blob>> = { assets: {}, "assets-thumb": {}, "assets-original": {} };
    const walk = async (dir: FileSystemDirectoryHandle, at: string): Promise<void> => {
      for await (const [name, h] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (h.kind === "directory") await walk(h as FileSystemDirectoryHandle, name);
        else if (at in stored) stored[at]![name.replace(/^[^-]+-/, "")] = await (h as FileSystemFileHandle).getFile();
      }
    };
    await walk(await navigator.storage.getDirectory(), "");

    const out: Record<string, { master: string; size: string; thumb: string; twoStepThumb: string; wantMaster: string; wantThumb: string; original: string; source: string }> = {};
    for (const p of photos) {
      const source = await (await fetch(`data:${p.type};base64,${p.base64}`)).blob();
      const bmp = await createImageBitmap(source);
      const type = p.type;
      const [w, h] = fit(bmp.width, bmp.height, cap);
      const reencoded = p.exif || w !== bmp.width;
      const surface = reencoded ? draw(bmp, w, h) : bmp;
      const wantMaster = reencoded ? await (surface as OffscreenCanvas).convertToBlob({ type, quality: p.exif ? 0.95 : 0.92 }) : source;
      const [tw, th] = fit(w, h, thumbDim);
      const thumbOf = async (src: CanvasImageSource) => tw === w ? "none" : digest(await draw(src, tw, th).convertToBlob({ type, quality: 0.8 }));
      const name = p.exif ? p.name.replace(/\.[^.]+$/, ".jpg") : p.name;
      const master = stored.assets![name];
      if (!master) throw new Error(`${p.name} is not stored as ${name}, but there is ${Object.keys(stored.assets!).join(", ")}`);
      const thumb = stored["assets-thumb"]![name];
      const original = stored["assets-original"]![p.name];
      const shown = await createImageBitmap(master, { imageOrientation: "none" }); // the pixels as they are stored
      out[p.name] = {
        size: `${shown.width} x ${shown.height}`, source: await digest(source), original: original ? await digest(original) : "none",
        master: await digest(master), wantMaster: await digest(wantMaster),
        thumb: thumb ? await digest(thumb) : "none", wantThumb: await thumbOf(surface),
        // The former route: decode the stored master again and shrink that.
        twoStepThumb: await thumbOf(await createImageBitmap(master)),
      };
    }
    return out;
  }, { photos: photos.map((p) => ({ ...p, base64: sources.get(p.name)!.toString("base64") })), cap: MASTER_CAP, thumbDim: THUMB_DIM }));
}

async function setUp(page: Page, info: TestInfo, hooks: Hooks, photos = PHOTOS) {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Import Tester"));
  const decodes = await watchBakes(page, hooks);
  await page.goto("/studio/");
  const dir = info.outputPath("photos");
  const sources = await makePhotos(page, dir, photos);
  await importPhotos(page, dir, photos);
  return { decodes: [...decodes], results: await storedAndExpected(page, sources, photos) };
}

test.describe("importing images", () => {
  test.setTimeout(120_000);

  for (const [where, hooks] of [["worker", {}], ["page", { noWorker: true }]] as const) {
    test(`decodes each image once in the ${where} and stores the same bytes`, async ({ page }, info) => {
      const { decodes, results } = await setUp(page, info, hooks);
      for (const [name, r] of Object.entries(results)) {
        expect.soft(r.master, `${name} master`).toBe(r.wantMaster);
        expect.soft(r.thumb, `${name} thumbnail`).toBe(r.wantThumb);
        const photo = PHOTOS.find((p) => p.name === name)!;
        if (photo.exif) {
          expect.soft(r.size, `${name} stands upright`).toBe(`${photo.h} x ${photo.w}`);
          expect.soft(r.original, `${name} original`).toBe(r.source);
        }
        // A JPEG that is encoded again is the exception: its thumbnail comes from the pixels before that loss.
        if (name !== "wide.jpg" && !photo.exif) expect.soft(r.thumb, `${name} thumbnail, two-step`).toBe(r.twoStepThumb);
      }
      expect(decodes.every((d) => d.startsWith(`DECODE ${where} `)), decodes.join("\n")).toBe(true);
      expect(decodes, decodes.join("\n")).toHaveLength(PHOTOS.length);
    });
  }

  test("bakes the thumbnail again when only that step failed", async ({ page }, info) => {
    const { results } = await setUp(page, info, { failThumbs: "worker" }, ONE_PER_ROUTE);
    expect(Object.keys(results)).toHaveLength(2);
    for (const [name, r] of Object.entries(results)) {
      expect.soft(r.master, `${name} master`).toBe(r.wantMaster);
      expect.soft(r.thumb, `${name} thumbnail`).toBe(r.twoStepThumb);
    }
  });

  test("still adds every image when no thumbnail can be made", async ({ page }, info) => {
    const { results } = await setUp(page, info, { failThumbs: "everywhere" }, ONE_PER_ROUTE);
    expect(Object.keys(results)).toHaveLength(2);
    for (const [name, r] of Object.entries(results)) {
      expect.soft(r.master, `${name} master`).toBe(r.wantMaster);
      expect.soft(r.thumb, `${name} thumbnail`).toBe("none");
    }
  });
});
