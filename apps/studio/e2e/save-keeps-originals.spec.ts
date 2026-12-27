// A phone photo that Archie turns upright keeps the file it was made from. Only a browser turns one, and only
// a drive through App shows that the choice in Share, and the removal of an item, reach the writer.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Download, type Page, type TestInfo } from "@playwright/test";

const FOLDER = "picked-folder";
test.setTimeout(90_000);

/** EXIF, low byte first, that says "turn me 90° clockwise", and its GPS part: a latitude of 52° 30' 58". */
const TURN = "120103000100000006000000";
const GPS_ENTRY = "258804000100000026000000", GPS = "01000200050003000000380000000000000034000000010000001e000000010000003a00000001000000";
/** A JPEG that says it, and where it was taken, as phones write them. */
async function phonePhoto(page: Page, info: TestInfo): Promise<{ dir: string; bytes: Buffer }> {
  const base64 = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(300, 200);
    const ctx = canvas.getContext("2d")!;
    for (let x = 0; x < 300; x += 10) { ctx.fillStyle = `hsl(${x} 80% 50%)`; ctx.fillRect(x, 0, 10, 200); }
    return btoa(String.fromCharCode(...new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg" })).arrayBuffer())));
  });
  const jpeg = Buffer.from(base64, "base64");
  const exif = Buffer.from(`45786966000049492a00080000000200${TURN}${GPS_ENTRY}00000000${GPS}`, "hex");
  const bytes = Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif, jpeg.subarray(2)]);
  const dir = info.outputPath("photos");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "turned.jpg"), bytes);
  return { dir, bytes };
}
async function importPhoto(page: Page, info: TestInfo): Promise<Buffer> {
  await page.goto("/studio/");
  const { dir, bytes } = await phonePhoto(page, info);
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From a media folder", { exact: true }).click();
  await page.getByLabel("Choose a folder of media").setInputFiles(dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(page.getByRole("button", { name: "Details — turned", exact: true })).toBeVisible({ timeout: 30_000 });
  return bytes;
}
/** The files under `assets-original/`, in the store or in the folder, as base64. */
const originals = (page: Page, top: string) => page.evaluate(async (top) => {
  const found: string[] = [];
  const walk = async (dir: any, inside: boolean): Promise<void> => {
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === "directory") await walk(handle, inside || name === "assets-original").catch((e) => { if (e.name !== "NotFoundError") throw e; });
      else if (inside) found.push(btoa(String.fromCharCode(...new Uint8Array(await (await handle.getFile()).arrayBuffer()))));
    }
  };
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(top, { create: true }), false);
  return found;
}, top);
const read = async (download: Download) => readFileSync(await download.path());

test("a saved file brings the photo back in another browser, and a shared copy has it only when asked, without its place", async ({ page, browser }, info) => {
  const noPickers = () => {
    localStorage.setItem("archie.displayName.v1", "Tester");
    delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker;
  };
  await page.addInitScript(noPickers);
  const photo = await importPhoto(page, info);
  await page.keyboard.press("Control+s");
  const [saved] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click()]);
  const zip = await read(saved);
  expect(zip.includes(photo)).toBe(true);

  const other = await (await browser.newContext()).newPage();
  await other.addInitScript(noPickers);
  other.on("dialog", (d) => void d.accept());
  await other.goto(page.url().split("#")[0]!);
  await expect(other.getByRole("button", { name: "Open a library…" })).toBeVisible({ timeout: 30_000 });
  await other.locator('input[type="file"][accept=".zip,application/zip"]').setInputFiles({ name: "saved.archie.zip", mimeType: "application/zip", buffer: zip });
  await expect(other.getByText(/Living in .*saved\.archie\.zip/)).toBeVisible({ timeout: 30_000 });
  expect(await originals(other, "archie-demo-project")).toEqual([photo.toString("base64")]);

  // From here on in the second browser: the link to the photo came back too, or no copy would have it.
  await other.locator("button.card").filter({ hasText: "photos" }).first().click();
  await other.getByRole("button", { name: /^1 turned$/ }).click();
  await other.locator('[data-action="export-a-copy"]').click();
  const dialog = other.getByRole("dialog", { name: "Publish" });
  const share = async (withOriginals: boolean) => {
    await dialog.locator('[data-export="zip"]').click();
    const box = dialog.getByRole("checkbox", { name: /Include your original photos/ });
    await expect(box).not.toBeChecked();
    if (withOriginals) await box.check();
    const [copy] = await Promise.all([other.waitForEvent("download"), dialog.getByRole("button", { name: "Save copy" }).click()]);
    await expect(dialog.getByText(/and the places where they were taken, which this copy/)).toHaveCount(withOriginals ? 0 : 1);
    return read(copy);
  };
  /** The original in a shared copy: no place, and otherwise the photo as it was. */
  const place = Buffer.from(GPS.slice(-48), "hex");
  const picture = photo.subarray(photo.indexOf(Buffer.from([0xff, 0xda])));
  expect(photo.includes(place)).toBe(true);
  expect((await share(false)).includes(picture)).toBe(false);
  await dialog.getByRole("button", { name: "Done" }).click();
  await other.locator('[data-action="export-a-copy"]').click();
  const copy = await share(true);
  expect(copy.includes(picture)).toBe(true);
  expect(copy.includes(Buffer.from(TURN, "hex"))).toBe(true);
  expect(copy.includes(place)).toBe(false);
  await other.context().close();
});

test("a linked folder holds the photo until its item is removed", async ({ page }, info) => {
  await page.addInitScript((folder) => {
    localStorage.setItem("archie.displayName.v1", "Tester");
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true });
  }, FOLDER);
  const photo = await importPhoto(page, info);
  await page.keyboard.press("Control+s");
  await expect.poll(() => originals(page, FOLDER), { timeout: 20_000 }).toEqual([photo.toString("base64")]);

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: /^1 turned$/ }).click();
  await page.getByRole("button", { name: "Remove 1" }).click();
  await page.getByRole("button", { name: /Confirm — remove 1 item/ }).click();
  await expect.poll(() => originals(page, FOLDER), { timeout: 20_000 }).toEqual([]);
});
