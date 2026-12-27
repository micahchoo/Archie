import { expect, test } from "@playwright/test";

// The startup screen is static HTML, so only the app's own code can remove it. When a startup file is
// lost, that code never runs: something outside it has to tell the author.
test("a startup file that keeps failing to load says so and offers a reload", async ({ page }) => {
  let blocked = 0;
  await page.route(/\/(src\/App\.svelte|assets\/index-[^/]+\.js)(\?.*)?$/, (route) => { blocked += 1; return route.abort(); });
  await page.goto("/studio/");
  const message = page.getByRole("alert");
  await expect(message).toContainText("Archie couldn’t load.");
  expect(blocked, "the startup file was never requested").toBeGreaterThan(0);
  await expect(page.getByText("Opening the library…")).toHaveCount(0);

  await page.unrouteAll();
  await message.getByRole("button", { name: "Reload" }).click();
  await expect(page.locator("[data-archie-boot-shell]")).toHaveCount(0, { timeout: 30_000 });
});

test("a startup file lost once, as when the network changes, does not stop the start", async ({ page }) => {
  let lost = 0;
  await page.route(/\/(src\/App\.svelte|assets\/index-[^/]+\.js)(\?.*)?$/, (route) => (lost++ === 0 ? route.abort() : route.continue()));
  await page.goto("/studio/");
  await expect(page.getByRole("button", { name: /New exhibit/ })).toBeVisible({ timeout: 30_000 });
  expect(lost).toBeGreaterThan(1);
  // A later loss gets its own second start: the mark that stops a loop is gone.
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});

test("a library saved by a newer Archie is not opened or changed, and the author is told why", async ({ page }) => {
  const NEWER = { "library.json": '{"title":"Mine","exhibits":[]}', "id-scheme.json": '{"idScheme":3}' };
  // A static file has Studio's origin and storage, but runs none of its code.
  await page.goto("/studio/boot-error.js");
  await page.evaluate(async (files) => {
    const project = await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project", { create: true });
    for (const [name, text] of Object.entries(files)) {
      const w = await (await project.getFileHandle(name, { create: true })).createWritable();
      await w.write(text);
      await w.close();
    }
  }, NEWER);

  await page.goto("/studio/");
  const message = page.getByRole("alert");
  await expect(message).toContainText("newer version of Archie", { timeout: 30_000 });
  await expect(message.getByRole("button", { name: "Reload" })).toBeVisible();
  // The app itself must go: a "New exhibit" made there would store the built-in library over this one.
  await expect(page.getByRole("button", { name: /New exhibit/ })).toHaveCount(0);
  const stored = await page.evaluate(async () => {
    const project: any = await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project");
    const out: Record<string, string> = {};
    for await (const [name, handle] of project.entries()) out[name] = handle.kind === "file" ? await (await handle.getFile()).text() : "directory";
    return out;
  });
  expect(stored).toEqual(NEWER);
});

test("a library that cannot be read is not replaced by the built-in one, and opens after a reload", async ({ page }) => {
  const MINE = '{"title":"My own library","exhibits":[]}';
  await page.goto("/studio/boot-error.js"); // Studio's origin and storage, none of its code
  await page.evaluate(async (text) => {
    const project = await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project", { create: true });
    const w = await (await project.getFileHandle("library.json", { create: true })).createWritable();
    await w.write(text);
    await w.close();
    sessionStorage.setItem("diskFails", "yes");
  }, MINE);
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("diskFails")) return;
    const getFile = FileSystemFileHandle.prototype.getFile;
    FileSystemFileHandle.prototype.getFile = async function () {
      if (this.name === "library.json") throw new DOMException("the disk did not answer", "NotReadableError");
      return getFile.call(this);
    };
  });

  await page.goto("/studio/");
  const message = page.getByRole("alert");
  await expect(message).toContainText("Couldn't read your library", { timeout: 30_000 });
  // The app itself must go: a "New exhibit" made there would store the built-in library over this one.
  await expect(page.getByRole("button", { name: /New exhibit/ })).toHaveCount(0);

  await page.evaluate(() => sessionStorage.removeItem("diskFails"));
  await message.getByRole("button", { name: "Reload" }).click();
  await expect(page.getByRole("heading", { name: "My own library" })).toBeVisible({ timeout: 30_000 });
});
