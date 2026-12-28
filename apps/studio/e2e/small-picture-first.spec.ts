import http from "node:http";
import type { AddressInfo } from "node:net";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { drawBox } from "./draw-box.js";
import { chooseFiles } from "./from-computer.js";
import { expectStored } from "./stored-text.js";
import { stage, toNarrative, writeSection } from "./narrative-page.js";

// Until a slow server has sent the picture, Studio shows the small one that its columns have, in the same place.
// As in the Viewer (apps/viewer/e2e/small-picture-first.spec.ts): a server of our own, because `page.route` turns the
// browser's cache off, and a square that is magenta in the small picture and green in the sharp one.

/** `said`: the size in the manifest, when that is not the size of the picture. */
const ITEMS: Record<string, { size: [w: number, h: number]; said?: [w: number, h: number]; square: [x: number, y: number] }> = {
  wide: { size: [2400, 1200], square: [600, 300] },
  other: { size: [2400, 1200], square: [1700, 700] },
  odd: { size: [2400, 1200], said: [1200, 600], square: [600, 300] },
};
const SMALL = "/full/240,/0/";
const INFO = /info\.json/, PARTS = /default\.jpg/;
let server: http.Server, at = "", asked: string[] = [];
/** What to answer for a request that is not for a small picture. */
let sharp: (url: string) => Promise<number>;

test.beforeEach(async ({ page }) => {
  asked = [];
  sharp = async () => 200;
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester")); // or the first note asks for a name
  server = http.createServer(async (req, res) => {
    const url = req.url!, cors = { "access-control-allow-origin": "*", "cache-control": "no-store" };
    if (url === "/manifest") {
      return void res.writeHead(200, { ...cors, "content-type": "application/json" }).end(JSON.stringify({
        "@context": "http://iiif.io/api/presentation/3/context.json", id: `${at}/manifest`, type: "Manifest", label: { none: ["Pictures"] },
        items: Object.entries(ITEMS).map(([id, { size, said }]) => {
          const [width, height] = said ?? size;
          const body = { type: "Image", id: `${at}/${id}/full/max/0/default.jpg`, width, height, service: [{ id: `${at}/${id}`, type: "ImageService2", profile: "level2" }] };
          return { id: `${at}/${id}/canvas`, type: "Canvas", label: { none: [id] }, width, height, items: [{ type: "AnnotationPage", items: [{ type: "Annotation", motivation: "painting", body }] }] };
        }),
      }));
    }
    const id = /^\/(\w+)/.exec(url)?.[1] ?? "", item = ITEMS[id];
    if (!item) return void res.writeHead(404).end();
    asked.push(url);
    const small = url.includes(SMALL);
    if (!small) {
      const status = await sharp(url);
      if (status !== 200) return void res.writeHead(status, cors).end();
    }
    const [w, h] = item.size, [sx, sy] = item.square;
    if (INFO.test(url)) {
      return void res.writeHead(200, { ...cors, "content-type": "application/json" }).end(JSON.stringify({
        "@context": "http://iiif.io/api/image/2/context.json", "@id": `${at}/${id}`, protocol: "http://iiif.io/api/image",
        profile: ["http://iiif.io/api/image/2/level2.json"], tiles: [{ width: 512, scaleFactors: [1, 2, 4, 8] }], width: w, height: h,
      }));
    }
    const part = /\/(\d+),(\d+),(\d+),(\d+)\/(\d+),/.exec(url)?.slice(1).map(Number) ?? [0, 0, w, h, small ? 240 : w];
    const [x, y, pw, ph, out] = part as [number, number, number, number, number];
    // A small picture comes from a server that has not heard of CORS: an <img> does not need it.
    res.writeHead(200, { ...(small ? { "cache-control": "max-age=600" } : cors), "content-type": "image/svg+xml" })
      .end(`<svg xmlns="http://www.w3.org/2000/svg" width="${out}" height="${(out * ph) / pw}" viewBox="${x} ${y} ${pw} ${ph}"><rect width="${w}" height="${h}" fill="#999"/><rect x="${sx}" y="${sy}" width="240" height="240" fill="${small ? "#f0f" : "#0f0"}"/></svg>`);
  });
  await new Promise<void>((ready) => { server.listen(0, "127.0.0.1", ready); });
  at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterEach(() => { server.closeAllConnections(); server.close(); });

/** Hold every sharp answer until the function that comes back is called with its status. */
function holdSharp(which = /./): (status?: number) => void {
  let answer!: (status: number) => void;
  const held = new Promise<number>((r) => { answer = r; });
  sharp = (url) => (which.test(url) ? held : Promise.resolve(200));
  return (status = 200) => { sharp = async () => status; answer(status); };
}

const plate = (page: Page) => page.locator(".canvas-plate");
const plates = (page: Page) => page.getByRole("group", { name: "Media items — reading order" });
const waiting = (where: Locator) => where.getByText("Loading the image…");
const halo = (where: Locator) => where.locator("[id^=archie-selection-halo]");

async function importPictures(page: Page): Promise<void> {
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From a IIIF link", { exact: true }).click();
  await page.getByLabel("IIIF link").fill(`${at}/manifest`);
  await expect(page.getByText("Pictures", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Create exhibit", exact: true }).click();
  await expect(plates(page)).toContainText("odd", { timeout: 20_000 });
  // The titles come before the pictures. A test that counts requests must not count the grid's own.
  await expect.poll(() => plates(page).locator("img").evaluateAll((all) => all.length > 0 && all.every((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0))).toBe(true);
}
const openItem = (page: Page, name: string) => plates(page).getByRole("button", { name: new RegExp(`^\\d+ ${name}\\b`) }).click();
const toItem = (page: Page, name: string) => page.getByRole("navigation", { name: "All items" }).getByRole("button", { name: new RegExp(`^${name} `) }).click();

type Box = { left: number; top: number; right: number; bottom: number };
/** Where the magenta (small) and the green (sharp) square are. Null: not on the screen. */
async function squares(where: Locator): Promise<{ small: Box | null; sharp: Box | null }> {
  const shot = (await where.screenshot({ style: ".navigator, .marker-dot, .view-frame, [id^=archie-selection-halo] { visibility: hidden !important }" })).toString("base64");
  return where.page().evaluate(async (shot) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${shot}`)).blob());
    const c = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    c.drawImage(bitmap, 0, 0);
    const { data } = c.getImageData(0, 0, bitmap.width, bitmap.height);
    const find = (is: (r: number, g: number, b: number) => boolean) => {
      const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
      for (let i = 0; i < data.length; i += 4) {
        if (!is(data[i]!, data[i + 1]!, data[i + 2]!)) continue;
        const x = (i / 4) % bitmap.width, y = Math.floor(i / 4 / bitmap.width);
        box.left = Math.min(box.left, x); box.right = Math.max(box.right, x);
        box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y);
      }
      return box.right < 0 ? null : box;
    };
    return { small: find((r, g, b) => r > 200 && b > 200 && g < 90), sharp: find((r, g, b) => g > 200 && r < 90 && b < 90) };
  }, shot);
}
/** The square of the picture that is there now, when the camera has come to rest. */
async function squareOf(where: Locator, which: "small" | "sharp"): Promise<Box> {
  let last = "", now: Box | null = null;
  await expect.poll(async () => {
    const before = last;
    now = (await squares(where))[which];
    last = JSON.stringify(now);
    return now !== null && last === before;
  }, { message: `the ${which} picture is there`, intervals: [200] }).toBe(true);
  return now!;
}
const onlySharp = (where: Locator) => expect.poll(async () => { const now = await squares(where); return now.sharp !== null && now.small === null; }, { message: "the sharp picture is alone" }).toBe(true);
function same(a: Box, b: Box, slack: number): void {
  for (const side of ["left", "top", "right", "bottom"] as const) expect(Math.abs(a[side] - b[side]), side).toBeLessThanOrEqual(slack);
}
/** The ring of the open note, on the same scale as `squares`. */
async function ring(where: Locator): Promise<Box> {
  const [r, w] = [(await halo(where).boundingBox())!, (await where.boundingBox())!];
  return { left: r.x - w.x, top: r.y - w.y, right: r.x + r.width - w.x, bottom: r.y + r.height - w.y };
}
/** Draw a note round the green square, and leave it open. */
async function noteOnSquare(page: Page): Promise<void> {
  const square = await squareOf(plate(page), "sharp"), box = (await plate(page).boundingBox())!;
  await page.getByRole("button", { name: /^Box/ }).click();
  await drawBox(page, [box.x + square.left, box.y + square.top], [box.x + square.right + 1, box.y + square.bottom + 1]);
  await page.locator(".note-editor-region").getByRole("textbox").first().fill("The square");
  await page.keyboard.press("Tab"); // text is stored when the author leaves it
  await expect(halo(plate(page))).toHaveCount(1);
  await expectStored(page, "The square");
}
const openNote = (page: Page) => page.getByRole("list", { name: "Notes on this item" }).locator(".note-opt").first().click();

test("a tool in the hand waits for the image: a drag moves nothing, and then the tool draws without another press", async ({ page }) => {
  await importPictures(page);
  const answer = holdSharp(INFO);
  await openItem(page, "wide");
  const before = await squareOf(plate(page), "small"), box = (await plate(page).boundingBox())!;
  await page.getByRole("button", { name: /^Box/ }).click();
  const tools = page.locator(".mark-tools"), notes = page.getByRole("list", { name: "Notes on this item" }).locator(".note-opt");
  await expect(tools).toContainText("Wait for the image…");
  const drag = () => drawBox(page, [box.x + before.left, box.y + before.top], [box.x + before.right + 40, box.y + before.bottom + 40]);
  await drag();
  same(await squareOf(plate(page), "small"), before, 1);
  await expect(notes).toHaveCount(0);
  expect(await page.evaluate(() => { const at = document.querySelector(".canvas-plate")!.getBoundingClientRect(); return getComputedStyle(document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2)!).cursor; })).toBe("wait");

  answer();
  await expect(tools).toContainText("Draw a box on the image");
  await drag();
  await expect(page.locator(".note-editor-region")).toBeVisible();
  await expect(notes).toHaveCount(1);
});

test("a tool in the hand does not wait for an image that failed", async ({ page }) => {
  await importPictures(page);
  const answer = holdSharp();
  await openItem(page, "wide");
  await page.getByRole("button", { name: /^Outline/ }).click();
  await expect(page.locator(".mark-tools")).toContainText("Wait for the image…");
  answer(503);
  await page.getByRole("button", { name: "Try again" }).click({ trial: true });
  await expect(page.locator(".mark-tools")).not.toContainText("Wait for");
});

test("the item page shows the small picture at once, and the sharp one in its place", async ({ page }) => {
  await importPictures(page);
  const answer = holdSharp();
  asked = [];
  await openItem(page, "wide");
  const small = await squareOf(plate(page), "small");
  await expect(waiting(plate(page))).toHaveCount(1); // a screen reader still hears that the picture is on its way
  const words = (await plate(page).locator(".overlay").boundingBox())!;
  expect(words.width * words.height, "and nothing covers the picture").toBeLessThanOrEqual(1);
  expect(asked.filter((url) => url.includes(SMALL))).toEqual([]); // the grid has it
  answer();
  await onlySharp(plate(page));
  same((await squares(plate(page))).sharp!, small, 3);
  await expect(waiting(plate(page))).toHaveCount(0);
});

test("a first visit to an item asks for its small picture once", async ({ page }) => {
  await importPictures(page);
  await openItem(page, "wide");
  await onlySharp(plate(page));
  const address = page.url();
  await page.goto("about:blank");
  await page.context().newCDPSession(page).then((cdp) => cdp.send("Network.clearBrowserCache"));
  asked = [];
  const answer = holdSharp();
  await page.goto(address);
  await squareOf(plate(page), "small");
  expect(asked.filter((url) => url.startsWith(`/wide${SMALL}`))).toHaveLength(1);
  answer();
  await onlySharp(plate(page));
});

test("a note is on its place while the small picture is there, and stays there", async ({ page }) => {
  await importPictures(page);
  await openItem(page, "wide");
  await noteOnSquare(page);
  const answer = holdSharp(PARTS);
  await page.reload();
  await openNote(page);
  const small = await squareOf(plate(page), "small");
  same(await ring(plate(page)), small, 8); // the ring lies round the mark, and the small picture has soft edges
  answer();
  await onlySharp(plate(page));
  same((await squares(plate(page))).sharp!, small, 6);
});

test("going on to another item never shows the picture of the one before", async ({ page }) => {
  await importPictures(page);
  const answer = holdSharp();
  await openItem(page, "wide");
  const wide = await squareOf(plate(page), "small");
  await toItem(page, "other");
  await expect(async () => {
    const now = await squareOf(plate(page), "small");
    expect(now.left).toBeGreaterThan(wide.right);
  }).toPass();
  answer();
  await onlySharp(plate(page));
});

test("a box is drawn only when the size of the picture is known, and then it is exact", async ({ page }) => {
  await importPictures(page);
  const answer = holdSharp();
  await openItem(page, "wide");
  const small = await squareOf(plate(page), "small"), box = (await plate(page).boundingBox())!;
  await page.getByRole("button", { name: /^Box/ }).click();
  await drawBox(page, [box.x + small.left, box.y + small.top], [box.x + small.left + 2, box.y + small.top + 2]);
  await page.waitForTimeout(300); // nothing may come, so there is nothing to wait for
  await expect(page.locator(".note-editor-region")).toHaveCount(0);
  answer();
  await onlySharp(plate(page));
  const now = await squareOf(plate(page), "sharp");
  await drawBox(page, [box.x + now.left, box.y + now.top], [box.x + now.right + 1, box.y + now.bottom + 1]);
  await expect(halo(plate(page))).toHaveCount(1);
  same(await ring(plate(page)), await squareOf(plate(page), "sharp"), 8);
});

test("a picture of another size than its manifest says: the small one goes, and the note is right", async ({ page }) => {
  await importPictures(page);
  await openItem(page, "odd");
  await noteOnSquare(page);
  const size = holdSharp(INFO);
  await page.reload();
  await squareOf(plate(page), "small");
  await openNote(page);
  await expect(page.locator(".note-editor-region")).toBeVisible();
  await expect(halo(plate(page))).toHaveCount(0); // its place is not known yet
  let parts!: (status: number) => void;
  const later = new Promise<number>((r) => { parts = r; });
  size();
  sharp = () => later;
  await expect(halo(plate(page))).toHaveCount(1);
  await expect.poll(async () => (await squares(plate(page))).small).toBeNull();
  sharp = async () => 200;
  parts(200);
  await onlySharp(plate(page));
  same(await ring(plate(page)), await squareOf(plate(page), "sharp"), 8);
});

for (const [what, which] of [["description", INFO], ["parts", PARTS]] as const) {
  test(`when the picture's ${what} fail, the small one goes, and Try again brings the picture`, async ({ page }) => {
    await importPictures(page);
    const answer = holdSharp(which);
    await openItem(page, "wide");
    await squareOf(plate(page), "small");
    answer(503);
    await expect(plate(page).getByRole("alert")).toContainText("couldn’t be loaded");
    await expect.poll(async () => (await squares(plate(page))).small).toBeNull();
    sharp = async () => 200;
    await plate(page).getByRole("button", { name: "Try again" }).click();
    await onlySharp(plate(page));
    await expect(plate(page).getByRole("alert")).toHaveCount(0);
  });
}

test("the narrative page shows the small picture at the section's view, and waits to set another", async ({ page }) => {
  await importPictures(page);
  await toNarrative(page);
  await writeSection(page, "Opening");
  const media = stage(page).locator(".media");
  await onlySharp(media);
  await stage(page).getByRole("button", { name: "Set the view" }).click();
  const all = await squareOf(media, "sharp"), box = (await media.boundingBox())!;
  await drawBox(page, [box.x + all.left - 40, box.y + all.top - 20], [box.x + all.right + 40, box.y + all.bottom + 20]);
  await expect(stage(page)).toContainText("Part of the image, in the frame");
  const answer = holdSharp();
  await page.reload();
  const small = await squareOf(media, "small");
  expect(small.right - small.left).toBeGreaterThan((all.right - all.left) * 1.5);
  await stage(page).getByRole("button", { name: "Set the view" }).click();
  const use = stage(page).getByRole("button", { name: "Use what is on screen" });
  await expect(use).toBeDisabled();
  answer();
  await expect(use).toBeEnabled();
  await onlySharp(media);
});

test("a picture of the author's own shows its thumbnail while the file is read", async ({ page }) => {
  // The file comes from the browser's own store, so there is no server to hold: hold what draws it.
  await page.addInitScript(() => {
    const sizes = new Map<string, number>(), make = URL.createObjectURL.bind(URL);
    const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
    const held: (() => void)[] = [];
    Object.assign(window, { hold: false, release: () => { for (const go of held.splice(0)) go(); } });
    URL.createObjectURL = (o: Blob | MediaSource) => { const url = make(o); if (o instanceof Blob) sizes.set(url, o.size); return url; };
    Object.defineProperty(HTMLImageElement.prototype, "src", { ...src, set(this: HTMLImageElement, url: string) {
      const go = () => src.set!.call(this, url);
      if ((window as unknown as { hold: boolean }).hold && (sizes.get(url) ?? 0) > 1_000_000) held.push(go); else go();
    } });
  });
  await page.goto("/studio/");
  const png = await page.evaluate(async () => {
    const c = new OffscreenCanvas(2400, 1200), g = c.getContext("2d")!;
    const noise = g.createImageData(2400, 1200); // so that the file is large, as a photo is
    for (let i = 0; i < noise.data.length; i += 4) { noise.data[i] = noise.data[i + 1] = noise.data[i + 2] = 120 + Math.random() * 60; noise.data[i + 3] = 255; }
    g.putImageData(noise, 0, 0);
    g.fillStyle = "#0f0"; g.fillRect(600, 300, 240, 240);
    const bytes = new Uint8Array(await (await c.convertToBlob()).arrayBuffer());
    let text = ""; for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(text);
  });
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [{ name: "mine.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") }]);
  await page.getByRole("button", { name: "Create exhibit", exact: true }).click();
  await expect(plates(page)).toContainText("mine", { timeout: 20_000 });
  await page.evaluate(() => { (window as unknown as { hold: boolean }).hold = true; });
  await openItem(page, "mine");
  await expect(waiting(plate(page))).toHaveCount(1);
  const small = await squareOf(plate(page), "sharp"); // the thumbnail has the colours of the file
  await page.evaluate(() => (window as unknown as { release(): void }).release());
  await expect(waiting(plate(page))).toHaveCount(0);
  same(await squareOf(plate(page), "sharp"), small, 3);
});
