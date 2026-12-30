import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { canvasInk, goOffline } from "./offline.js";

// The Viewer shows the library that Studio keeps in this browser, and shows its full-size files from the disk.
// When the author opens another library in Studio, the files of the old one are removed. An exhibit that is
// open in the Viewer at that moment must not stay there with images that cannot load.
//
// The library is written straight into the browser's storage, in Studio's layout (publish/working.ts and
// publish/library-dir.ts), because this suite has no Studio. `replace` does what Studio does, in its order:
// write the new library, point to it, tell the other tabs, remove the old one.

/** Write a library of one exhibit with three images, and make it the stored one. */
async function store(page: Page, lib: { dir: string; slug: string; tag: string; replaces?: string }): Promise<void> {
  await page.evaluate(async ({ dir, slug, tag, replaces }) => {
    const root = await navigator.storage.getDirectory();
    const project = await root.getDirectoryHandle("archie-demo-project", { create: true });
    const write = async (path: string, body: string | Blob) => {
      const parts = path.split("/");
      let at = project;
      for (const p of parts.slice(0, -1)) at = await at.getDirectoryHandle(p, { create: true });
      const w = await (await at.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
      await w.write(body);
      await w.close();
    };
    const canvas = new OffscreenCanvas(300, 200);
    const g = canvas.getContext("2d")!;
    for (let x = 0; x < 300; x += 10) { g.fillStyle = `hsl(${x} 80% 50%)`; g.fillRect(x, 0, 10, 200); }
    const image = await canvas.convertToBlob({ type: "image/png" });
    const names = [1, 2, 3];
    for (const n of names) for (const sub of ["assets", "assets-thumb"]) await write(`${dir}/exhibits/${slug}/${sub}/${n}.png`, image);
    await write(`${dir}/library.json`, JSON.stringify({
      title: `${tag} library`,
      exhibits: [{
        id: `ex-${slug}`, slug, title: `${tag} exhibit`,
        objects: names.map((n) => ({ id: `o${n}`, source: `/assets/${n}.png`, label: `${tag} image ${n}`, width: 300, height: 200, thumbnail: `/assets-thumb/${n}.png` })),
      }],
    }));
    await write("id-scheme.json", JSON.stringify({ idScheme: 3, store: dir }));
    if (!replaces) return;
    const channel = new BroadcastChannel("archie:live");
    channel.postMessage({ type: "library-changed" });
    channel.close();
    await project.removeEntry(replaces, { recursive: true });
  }, lib);
}

test.beforeEach(async ({ page }) => {
  await goOffline(page);
  await page.goto("./");
  await store(page, { dir: "lib-old", slug: "mine", tag: "Old" });
  await page.goto("./#/mine/o/o1");
  await page.reload(); // the address alone does not start the page again
  await expect(page.getByText("Old image 1").first()).toBeVisible();
});

test("All items shows the pictures of the library in this browser", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "All items" }).click();
  const mine = page.locator("a.tile", { hasText: "Old exhibit" });
  await expect(mine).toHaveCount(3);
  for (let i = 0; i < 3; i++) await expect(mine.nth(i).locator("img")).toHaveJSProperty("naturalWidth", 300);
});

test("a picture in All items that did not load gets another try when the library is read again", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "All items" }).click();
  const first = page.locator("a.tile", { hasText: "Old image 1" });
  // A scroll while the library is read again asks for a picture whose address has just ended.
  await first.locator("img").evaluate((img) => img.dispatchEvent(new Event("error")));
  await expect(first).toContainText("Couldn’t load this image");
  await page.evaluate(() => new BroadcastChannel("archie:live").postMessage({ type: "library-changed" }));
  await expect(first.locator("img")).toHaveJSProperty("naturalWidth", 300);
});

test("an open exhibit opens again at the same image when another library takes its place", async ({ page }) => {
  await store(page, { dir: "lib-new", slug: "mine", tag: "New", replaces: "lib-old" });
  await expect(page.getByText("Another library was opened in Studio")).toBeVisible();
  await expect(page.getByText("New image 1").first()).toBeVisible();
  await page.getByRole("link", { name: "Next item: New image 2" }).click();
  await expect(page.getByText("Item 2 of 3", { exact: true })).toBeVisible();
  await expect.poll(() => canvasInk(page), { message: "the next image is painted" }).toBeGreaterThan(10);
});

test("an open exhibit that the new library does not have gives way to the gallery, which says so", async ({ page }) => {
  await store(page, { dir: "lib-new", slug: "other", tag: "New", replaces: "lib-old" });
  await expect(page.getByText("That exhibit isn’t in this library")).toBeVisible();
  await expect(page.getByText("New exhibit").first()).toBeVisible();
});

test("the next visit does not show the site's library before the author's own", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/published\/exhibits\.json/, async (route) => { await held; await route.continue(); });
  await page.goto("about:blank");
  await page.goto("./");
  await expect(page.getByText("Opening the library…").filter({ visible: true })).toBeInViewport();
  await expect(page.getByRole("heading", { name: "Archie Library", exact: true })).toBeHidden();
  release();
  await expect(page.getByRole("heading", { name: "Old library", exact: true })).toBeVisible();
});

/** What a page of Studio leaves that was closed in the middle of a move, or takes away when it ends the move. */
const record = (page: Page, there: boolean) => page.evaluate(async (there) => {
  const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project")).getDirectoryHandle("lib-old");
  if (!there) { await dir.removeEntry("moving.json"); new BroadcastChannel("archie:live").postMessage({ type: "library-changed" }); return; }
  const w = await (await dir.getFileHandle("moving.json", { create: true })).createWritable();
  await w.write("{}"); await w.close();
}, there);

test("while Studio has a move to finish, the page says where the author's own exhibits are, and shows them after it", async ({ page }) => {
  test.setTimeout(60_000);
  await record(page, true);
  await page.goto("./#/mine"); // an exhibit of their own, which the site does not have
  await page.reload();
  const said = page.getByRole("status").filter({ hasText: "Nothing is lost" });
  await expect(said).toBeVisible({ timeout: 20_000 });
  await expect(said.getByRole("link", { name: "Open Studio" })).toHaveAttribute("href", "/studio/");
  await expect(page.getByText("That exhibit isn’t in this library")).toHaveCount(0); // it is, but it can't be shown now
  await expect(page.getByRole("heading", { name: "Archie Library", exact: true })).toBeVisible();
  if (process.env.SHOT) for (const [width, height] of [[390, 844], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `${process.env.SHOT}/reader-waits-${width}.png` });
  }
  await record(page, false);
  await expect(said).toHaveCount(0);
  await expect(page.getByText("Old exhibit").first()).toBeVisible();
});

test("Share of a library in this browser gives no address, and says how somebody else gets the exhibit", async ({ page }) => {
  await page.getByRole("button", { name: /^Share/ }).click();
  const share = page.getByRole("dialog", { name: /^Share/ });
  await expect(share.getByRole("textbox", { name: /^BibTeX/ })).toBeVisible();
  await expect(share.getByRole("textbox", { name: /^(IIIF|Link)/ })).toHaveCount(0);
  await expect(share).toContainText("Only you can see this. To give it to somebody, use Export… or Publish in Studio.");
  await expect(share).not.toContainText("Send it to anyone");
  for (const field of await share.getByRole("textbox").all()) expect(await field.inputValue()).not.toMatch(/https?:/);
  await expect(share).not.toContainText("archie.demo");
});

test("Share of a file that the visitor opened says to send the file", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Open another library" }).first().click();
  await page.locator('input[type="file"]').setInputFiles(fileURLToPath(new URL("../libraries/archie-library.archie.zip", import.meta.url)));
  await page.getByRole("button", { name: /^Share/ }).click(); // it has one exhibit, which is open at once
  const share = page.getByRole("dialog", { name: /^Share/ });
  await expect(share).toContainText("To pass this on, send the file itself.");
  await expect(share.getByRole("textbox", { name: /^Link/ })).toHaveCount(0);
});
