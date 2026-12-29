// Another tab takes over editing in the middle of an import. It is told before that an import runs, and after how much
// of it came. The tab that ran the import says that it has ended.
import { copyFileSync, mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { chooseFolder } from "./from-computer.js";

test.setTimeout(90_000);

test("a take-over during an import says what it stops, and both tabs say how it ended", async ({ context }, info) => {
  const folder = info.outputPath("Box");
  mkdirSync(folder, { recursive: true });
  for (let i = 0; i < 40; i++) copyFileSync("public/voynich/herbal.jpg", `${folder}/scan-${i}.jpg`);
  const a = await context.newPage(), b = await context.newPage();
  await a.goto("/studio/");
  await expect(a.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
  await b.goto("/studio/");
  await expect(b.getByRole("button", { name: "Take over editing" })).toBeVisible();
  await a.evaluate(() => { // each picture takes 0.6 s
    const open = FileSystemFileHandle.prototype.createWritable, seen = new Set<string>();
    FileSystemFileHandle.prototype.createWritable = async function (this: FileSystemFileHandle, ...args) {
      if (/-scan-\d+\.jpg$/.test(this.name) && !seen.has(this.name)) { seen.add(this.name); (window as any).stored = seen.size; await new Promise((go) => setTimeout(go, 600)); }
      return open.apply(this, args);
    };
  });
  await a.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(a, folder);
  await a.getByRole("button", { name: /^Create/ }).click();
  await a.waitForFunction(() => (window as any).stored >= 6);

  await b.getByRole("button", { name: "Take over editing" }).click();
  await expect(b.getByText("An import of 40 items is running in the other tab. If you take over editing, it stops, and only what has come by then stays.")).toBeVisible();
  await b.getByRole("button", { name: "Stop the import and take over" }).click();

  await expect(a.getByText(/^Another tab took over editing, so this import has ended\./).first()).toBeVisible({ timeout: 10_000 });
  const told = b.getByText(/The import into “Box” stopped when you took over editing\. \d+ of 40 items are here\./);
  await expect(told).toBeVisible({ timeout: 20_000 });
  const count = Number(/(\d+) of 40/.exec(await told.innerText())![1]);
  expect(count).toBeGreaterThan(0);
  expect(count).toBeLessThan(40);
  await expect(b.locator("main > ul .card").filter({ hasText: "Box" })).toContainText(`${count} item`);
  await a.screenshot({ path: info.outputPath("a.png") });
  await b.screenshot({ path: info.outputPath("b.png") });
});
