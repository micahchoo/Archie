// The browser is killed between the change in its own store and the write to the linked folder. Only a real kill shows
// this: a closed tab or a crashed page leaves localStorage whole, and a killed Chromium loses its last seconds.
// Every other moment of a death is in folder-after-crash.test.ts.
import { execFileSync } from "node:child_process";
import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { goTo } from "./exhibit-pages.js";
import { openLocalArticle } from "./local-article.js";
import { readStored } from "./stored-text.js";
import { outputFolder } from "./output-folder.js";

test.setTimeout(120_000);
test.skip(process.platform === "win32", "`ps` finds the browser");

let context: BrowserContext | null = null;
test.afterEach(async () => { await context?.close().catch(() => {}); context = null; });

async function start(profile: string, baseURL: string): Promise<Page> {
  context = await chromium.launchPersistentContext(profile, { baseURL });
  await context.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "Tester");
    const w = window as any, dirs = FileSystemDirectoryHandle.prototype as any;
    dirs.queryPermission = dirs.requestPermission = async () => "granted";
    w.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("picked-folder", { create: true });
    const createWritable = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (options) {
      // While `holdFolder` is set, a file whose path in the folder has it is never made.
      const path = w.holdFolder === undefined ? null : await (await navigator.storage.getDirectory()).resolve(this);
      if (path?.[0] === "picked-folder" && path.join("/").includes(w.holdFolder)) { w.held = true; await new Promise(() => {}); }
      return createWritable.call(this, options);
    };
  });
  return context.pages()[0] ?? context.newPage();
}
/** Kill the browser of this profile, and no other. Playwright does not give its process. */
async function kill(profile: string): Promise<void> {
  const gone = new Promise((done) => context!.once("close", done));
  const all = execFileSync("ps", ["-axww", "-o", "pid=,args="], { encoding: "utf8", maxBuffer: 1 << 26 }).split("\n");
  const [browser, ...more] = all.filter((line) => line.includes(`--user-data-dir=${profile}`) && !line.includes("--type="));
  expect([browser !== undefined, more]).toEqual([true, []]);
  process.kill(parseInt(browser!), "SIGKILL");
  await gone;
}
const state = (page: Page) => page.locator(".safety-state").first();
const inFolder = (page: Page, path: string): Promise<string> => readStored(() => page.evaluate(async (path) => {
  let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("picked-folder");
  const names = path.split("/"), file = names.pop()!;
  for (const name of names) dir = await dir.getDirectoryHandle(name);
  return (await (await dir.getFileHandle(file)).getFile()).text();
}, path));

// "": before the first file. The stamp: all of the edit is there, and only this browser does not know it yet.
for (const [when, file] of [["before the folder is written", ""], ["just before the folder's stamp", ".archie-mirror"]] as const) {
  test(`a browser killed ${when}: the next start completes the folder, and does not call it saved before that`, async ({ baseURL }) => {
    const profile = outputFolder("profile");
    let page = await start(profile, baseURL!);
    await openLocalArticle(page);
    const slug = new URL(page.url()).hash.split("/")[1]!;
    await page.keyboard.press("Control+s");
    await expect(state(page)).toHaveText(/Saved · folder/, { timeout: 60_000 });
    await context!.close(); // an earlier day
    page = await start(profile, baseURL!);
    await page.goto(`/studio/#/${slug}/about`);
    await expect(state(page)).toHaveText(/Saved · folder/);

    await page.evaluate((file) => { (window as any).holdFolder = file; }, file);
    await page.getByRole("textbox", { name: "Title", exact: true }).fill("Typed before the kill");
    await expect.poll(() => page.evaluate(() => (window as any).held), { timeout: 30_000 }).toBe(true);
    await kill(profile);

    page = await start(profile, baseURL!);
    await page.addInitScript(() => { (window as any).holdFolder = ""; });
    await page.goto("/studio/");
    await expect(page.locator(".card").filter({ hasText: "Typed before the kill" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as any).held)).toBe(true); // it writes the folder, and says so
    await expect(state(page)).not.toHaveText(/^Saved · folder/);
    expect((await inFolder(page, `${slug}/manifest.json`)).includes("Typed before the kill")).toBe(file !== "");

    const next = await context!.newPage(); // without the hold
    await page.close();
    await next.goto("/studio/");
    await expect(state(next)).toHaveText(/^Saved · folder/, { timeout: 60_000 });
    expect(await inFolder(next, `${slug}/manifest.json`)).toContain("Typed before the kill");
    await expect(next.getByText("changed outside Archie")).toHaveCount(0);
    await goTo(next, `${slug}/about`);
    await next.getByRole("textbox", { name: "Title", exact: true }).fill("One more edit"); // its own token is still known
    await expect.poll(() => inFolder(next, `${slug}/manifest.json`), { timeout: 30_000 }).toContain("One more edit");
  });
}
