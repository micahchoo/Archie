// The tab crashes in the middle of a slow import. What was done is there at the next start, and what Studio says of it,
// and what Undo takes, is the same. The crash is real, as in typed-text-crash.spec.ts.
import { copyFileSync, mkdirSync } from "node:fs";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { chooseFolder } from "./from-computer.js";
import { readStored } from "./stored-text.js";

test.setTimeout(60_000);

/** The items that library.json names, in the exhibits that are not examples, and the names of all stored pictures. */
const stored = (page: Page): Promise<{ sources: string[]; files: string[] }> => readStored(() => page.evaluate(async () => {
  const project = await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project");
  const { exhibits } = JSON.parse(await (await (await project.getFileHandle("library.json")).getFile()).text());
  const files: string[] = [];
  const walk = async (dir: any): Promise<void> => { for await (const e of dir.values()) if (e.kind === "directory") await walk(e); else files.push(e.name); };
  await walk(project);
  const sources = exhibits.flatMap((e: any) => e.objects).map((o: any) => o.source.split("/").pop()).filter((name: string) => /-scan-\d+\.jpg$/.test(name));
  return { sources, files: files.filter((name) => /-scan-\d+\.jpg$/.test(name)) };
}));

/** Import `folder`, where each picture takes 0.7 s to store, and crash 3 s after the first one is begun. */
async function cutShort(page: Page, context: BrowserContext, folder: string): Promise<{ next: Page; sources: string[] }> {
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.evaluate(() => {
    const open = FileSystemFileHandle.prototype.createWritable, seen = new Set<string>();
    FileSystemFileHandle.prototype.createWritable = async function (this: FileSystemFileHandle, ...args) {
      if (/-scan-\d+\.jpg$/.test(this.name) && !seen.has(this.name)) { seen.add(this.name); (window as any).begun = true; await new Promise((go) => setTimeout(go, 700)); }
      return open.apply(this, args);
    };
  });
  await chooseFolder(page, folder);
  await page.getByRole("button", { name: /^Create/ }).click();
  await page.waitForFunction(() => (window as any).begun);
  await page.waitForTimeout(3000);
  const gone = page.waitForEvent("crash");
  void page.goto("chrome://kill").catch(() => {});
  await gone;
  await page.close();
  const next = await context.newPage();
  await next.goto("/studio/favicon.svg");
  await next.evaluate(() => localStorage.clear()); // a browser that is killed writes this to the disk late, or not at all
  await next.goto("/studio/");
  await expect(next.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
  const { sources, files } = await stored(next);
  expect(sources.length).toBeGreaterThanOrEqual(2);
  expect(sources.length).toBeLessThan(10);
  for (const source of sources) expect(files).toContain(source);
  return { next, sources };
}
/** `counts`: how many pictures go in each folder below the one that is chosen. */
function scans(top: string, counts: Record<string, number>): string {
  let n = 0;
  for (const [below, count] of Object.entries(counts)) {
    mkdirSync(`${top}/${below}`, { recursive: true });
    for (let i = 0; i < count; i++) copyFileSync("public/voynich/herbal.jpg", `${top}/${below}/scan-${++n}.jpg`);
  }
  return top;
}

test("the items that were done are in the exhibit, and the message counts them", async ({ page, context }, info) => {
  const { next, sources } = await cutShort(page, context, scans(info.outputPath("Box"), { "": 10 }));
  await next.locator("main > ul .card").filter({ hasText: "Box" }).click();
  await expect(next.locator("main [data-plate-id]")).toHaveCount(sources.length);
  await expect(next.getByText(`The import into “Box” stopped when the page closed. ${sources.length} of 10 items are here.`)).toBeVisible();
});

test("Undo takes the exhibits of a stopped import with all their items", async ({ page, context }, info) => {
  const { next, sources } = await cutShort(page, context, scans(info.outputPath("Archive"), { "box-1": 8, "box-2": 2 }));
  await expect(next.getByText(`The import of “Archive” stopped when the page closed. 1 of 2 exhibits is here, and “box-1” has ${sources.length} of its 8 files.`)).toBeVisible();
  await next.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(next.locator("main > ul .card").filter({ hasText: "box-1" })).toHaveCount(0);
  await expect.poll(async () => { const now = await stored(next); return [now.sources.length, now.files.filter((name) => sources.includes(name)).length]; }).toEqual([0, 0]);
});
