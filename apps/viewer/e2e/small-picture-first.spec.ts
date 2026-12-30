import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test, expect, type Page } from "@playwright/test";
import type { ArchieViewerElement } from "@render/reader/element";
import { fixtureCode, go, marks, PACKAGE } from "./element.js";

// Until a slow server has sent the picture, the canvas shows the small one that the grid has, in the same place.
// A server of our own and no `page.route`: a route turns the browser's cache off, and the cache is half of the story.
// The square in each picture is magenta in the small one and green in the sharp one, so a screenshot says which of
// the two is on the screen, and where.

const SIZE: Record<string, [w: number, h: number, square: string]> = {
  wide: [2400, 1200, "600 300"], own: [2400, 1200, "600 300"], odd: [2400, 1200, "600 300"], tall: [800, 2400, "200 600"],
};
const SMALL = /\/full\/(?:240|480),\/0\/|assets-thumb/;
let server: Server, at = "", asked: string[] = [];
/** What to do with a request that is not for a small picture. */
let sharp: (url: string) => Promise<number>;

test.beforeEach(async () => {
  asked = [];
  sharp = async () => 200;
  server = createServer(async (req, res) => {
    const url = req.url!;
    if (req.headers.host!.startsWith("localhost")) { // the page itself; the pictures are on another origin
      if (url === "/host.html") return void res.writeHead(200, { "content-type": "text/html" }).end('<!doctype html><html lang="en"><body><script type="module" src="/element/archie-viewer.js"></script></body></html>');
      const code = !url.startsWith("/element/") ? null : url.endsWith("/fixture.js") ? await fixtureCode() : await readFile(`${PACKAGE}dist/${url.slice(9)}`);
      return void res.writeHead(code ? 200 : 404, { "content-type": "text/javascript" }).end(code);
    }
    const id = /^\/(?:assets-thumb\/)?(\w+)/.exec(url)?.[1];
    if (!id) return void res.writeHead(404).end(); // another program on this computer that looks at every open port
    asked.push(url);
    const small = SMALL.test(url);
    if (!small) {
      const status = await sharp(url);
      if (status !== 200) return void res.writeHead(status, { "access-control-allow-origin": "*" }).end();
    }
    if (!SIZE[id]) return void res.writeHead(404).end();
    const [w, h, square] = SIZE[id];
    const cors = { "access-control-allow-origin": "*", "cache-control": "max-age=600" };
    if (url.endsWith("/info.json")) {
      return void res.writeHead(200, { ...cors, "content-type": "application/json" }).end(JSON.stringify({
        "@context": "http://iiif.io/api/image/2/context.json", "@id": `${at}/${id}`, protocol: "http://iiif.io/api/image",
        profile: ["http://iiif.io/api/image/2/level2.json"], tiles: [{ width: 512, scaleFactors: [1, 2, 4, 8] }], width: w, height: h,
      }));
    }
    const part = /\/(\d+),(\d+),(\d+),(\d+)\/(\d+),/.exec(url)?.slice(1).map(Number) ?? [0, 0, w, h, small ? 240 : w];
    const [x, y, pw, ph, out] = part as [number, number, number, number, number];
    const [sx, sy] = square.split(" ");
    // A small picture comes from a server that has not heard of CORS: the grid's <img> does not need it.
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
  return (status = 200) => answer(status);
}

async function openPictures(page: Page, address: string, { offline = false } = {}): Promise<void> {
  await page.goto(`${at.replace("127.0.0.1", "localhost")}/host.html`);
  await page.evaluate(async ([at, address, offline]) => {
    const code = "/element/fixture.js";
    window.fixture = await (await import(code)).picturesFixture(at);
    window.el = document.createElement("archie-viewer") as ArchieViewerElement;
    window.el.offline = offline as boolean;
    window.el.style.cssText = "height:700px";
    window.el.target = address as string;
    document.body.append(window.el);
    await window.el.openLibraryFs(window.fixture.fs);
  }, [at, address, offline] as const);
}

type Box = { left: number; top: number; right: number; bottom: number };
/** Where the magenta (small) and the green (sharp) square are on the canvas. Null: not on the screen. */
async function squares(page: Page): Promise<{ small: Box | null; sharp: Box | null }> {
  const stage = page.locator(".archie-canvas-wrap");
  const shot = (await stage.screenshot({ style: ".navigator { display: none !important }" })).toString("base64");
  return page.evaluate(async (shot) => {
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
async function smallSquare(page: Page): Promise<Box> {
  await expect.poll(async () => (await squares(page)).small, { message: "the small picture is there" }).not.toBeNull();
  let last = "", now: Box | null = null;
  await expect.poll(async () => { // the camera comes to rest
    const before = last;
    now = (await squares(page)).small;
    last = JSON.stringify(now);
    return now !== null && last === before;
  }, { intervals: [200] }).toBe(true);
  return now!;
}
/** The sharp picture is alone, and its square is where the small one's was. The small one has soft edges when enlarged. */
async function sharpIsAt(page: Page, was: Box, slack: number): Promise<void> {
  await expect.poll(async () => { const now = await squares(page); return now.sharp !== null && now.small === null; }, { message: "the sharp picture is alone" }).toBe(true);
  const now = (await squares(page)).sharp!;
  for (const side of ["left", "top", "right", "bottom"] as const) expect(Math.abs(now[side] - was[side]), side).toBeLessThanOrEqual(slack);
}
const waiting = (page: Page) => page.locator("main").getByText("Loading the image…");

for (const item of ["wide", "tall", "own"]) {
  test(`${item}: the small picture is at once in the place of the sharp one, with the mark on it`, async ({ page }) => {
    const answer = holdSharp();
    await openPictures(page, `#/pictures/o/${item}`);
    const small = await smallSquare(page);
    const [mark, stage, sign] = await Promise.all([marks(page).boundingBox(), page.locator(".archie-canvas-wrap").boundingBox(), waiting(page).boundingBox()]);
    // The middle, because the edge of an enlarged square is soft.
    expect(Math.abs(mark!.x + mark!.width / 2 - stage!.x - (small.left + small.right) / 2)).toBeLessThan(3);
    expect(Math.abs(mark!.y + mark!.height / 2 - stage!.y - (small.top + small.bottom) / 2)).toBeLessThan(3);
    expect(Math.abs(mark!.width / (small.right - small.left) - 1)).toBeLessThan(0.2);
    expect(sign!.x - stage!.x).toBeLessThan(60); // in the corner, off the picture's middle
    expect(sign!.y).toBeGreaterThan(stage!.y + stage!.height - 60);
    answer();
    await sharpIsAt(page, small, 3);
    await expect(waiting(page)).toHaveCount(0);
  });
}

test("zoomed, moved and turned before the sharp picture comes: it comes in that same place", async ({ page }) => {
  const answer = holdSharp();
  await openPictures(page, "#/pictures/o/wide");
  const before = await smallSquare(page);
  const canvas = page.locator(".openseadragon-canvas").first();
  await canvas.focus();
  for (const key of ["r", "+", "ArrowLeft"]) await page.keyboard.press(key);
  const small = await smallSquare(page);
  expect(small).not.toEqual(before);
  answer();
  await sharpIsAt(page, small, 5);
});

test("a link to a part of the picture opens on that part of the small one", async ({ page }) => {
  const answer = holdSharp();
  await openPictures(page, "");
  await page.evaluate(() => { window.el.target = `#/pictures/a/${window.fixture["wide"]}?xywh=560,260,320,320`; });
  const small = await smallSquare(page);
  expect(small.right - small.left).toBeGreaterThan(200);
  answer();
  await sharpIsAt(page, small, 12); // one pixel of the small picture is 10 px here
});

test("a picture that is not as large as its manifest says ends where it always did", async ({ page }) => {
  const link = () => page.evaluate(() => { window.el.target = `#/pictures/a/${window.fixture["odd"]}`; });
  const answer = holdSharp();
  await openPictures(page, "");
  await link();
  await expect(page.locator(".quiet")).toBeVisible(); // the small picture is there
  answer();
  await expect.poll(async () => {
    const [{ sharp, small }, mark, stage] = await Promise.all([squares(page), marks(page).boundingBox(), page.locator(".archie-canvas-wrap").boundingBox()]);
    if (!sharp || small || !mark || !stage) return false;
    // The middle and the share, as above: the mark's line lies around the square, and it grows with the picture. A
    // limit in pixels held only while the camera was on its way, so a slow computer never saw it.
    const width = sharp.right - sharp.left;
    return width > 400 && Math.abs(mark.x + mark.width / 2 - stage.x - (sharp.left + sharp.right) / 2) < 3
      && Math.abs(mark.y + mark.height / 2 - stage.y - (sharp.top + sharp.bottom) / 2) < 3 && Math.abs(mark.width / width - 1) < 0.05;
  }, { message: "the mark is on the square, and the camera on the mark" }).toBe(true);
});

test("after the grid the small picture is not asked for again, and a map or an item of its own size asks for none", async ({ page }) => {
  await openPictures(page, "#/pictures");
  await expect.poll(() => page.locator("button.object img").evaluateAll((all) => all.filter((n) => (n as HTMLImageElement).naturalWidth > 0).length)).toBe(4);
  const answer = holdSharp();
  asked = [];
  await page.locator("button.object", { hasText: "wide" }).click();
  await smallSquare(page);
  answer();
  await expect(waiting(page)).toHaveCount(0);
  expect(asked.filter((url) => SMALL.test(url))).toEqual([]);
  await go(page, "#/pictures/o/map");
  await expect.poll(() => asked.some((url) => url.startsWith("/map/"))).toBe(true);
  expect(asked.filter((url) => SMALL.test(url))).toEqual([]);
});

for (const [what, which] of [["description", /info\.json|own\.svg/], ["parts", /default\.jpg/]] as const) {
  test(`when the picture's ${what} fail, the small one stays, with the message and a way to try again`, async ({ page }) => {
    const answer = holdSharp(which);
    await openPictures(page, "#/pictures/o/wide");
    await smallSquare(page);
    answer(503);
    await expect(page.locator("main").getByRole("alert")).toContainText("couldn’t be loaded");
    expect((await squares(page)).small).not.toBeNull();
    await expect(waiting(page)).toHaveCount(0);
    sharp = async () => 200;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect.poll(async () => { const now = await squares(page); return now.sharp !== null && now.small === null; }).toBe(true);
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
  });
}

test("offline asks the server for nothing", async ({ page }) => {
  await openPictures(page, "#/pictures/o/wide", { offline: true });
  await expect(page.locator("main")).toContainText("This image is not in this file.");
  expect(asked).toEqual([]);
});

test("a screen reader hears one message, and nothing when the small picture comes", async ({ page }) => {
  const answer = holdSharp();
  await openPictures(page, "#/pictures/o/wide");
  await expect(waiting(page)).toBeVisible();
  await page.evaluate(() => {
    const live = window.el.shadowRoot!.querySelector("main")!;
    Object.assign(window, { heard: [] });
    new MutationObserver((all) => { for (const m of all) for (const n of m.addedNodes) if ((n as Element).matches?.("[role=status],[role=alert]") || (n as Element).querySelector?.("[role=status],[role=alert]")) (window as never as { heard: string[] }).heard.push(n.textContent!); })
      .observe(live, { childList: true, subtree: true });
  });
  await smallSquare(page);
  answer();
  await expect(waiting(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as never as { heard: string[] }).heard)).toEqual([]);
  await expect(page.locator("main img")).toHaveCount(0);
});
