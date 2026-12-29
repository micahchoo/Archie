import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { openExport } from "./exhibit-pages.js";
import { storedExhibits } from "./stored-text.js";
import { chooseFiles } from "./from-computer.js";

// The one file that goes on a website: found from the export screen, without the hidden item, and with the link and
// the code in its window. That each file in it is clean, and that a reader opens it: hidden-item-copies.test.ts and
// packages/reader/src/published.test.ts. Only a drive through App shows that the buttons reach the writer.
test.setTimeout(90_000);

test("the file for visitors leaves the hidden item out, and gives a link and the code for a page", async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("archie.displayName.v1", "E2E Tester"); delete (window as any).showSaveFilePicker; });
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, ["public/voynich/article.png", "public/voynich/script.jpg"]);
  await page.getByRole("dialog").getByLabel(/title|name/i).first().fill("Family Letters");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect.poll(async () => (await storedExhibits(page)).find((e) => e.title === "Family Letters")?.objects).toEqual(["article", "script"]);
  // As the button "Hide from visitors" stores it.
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle("archie-demo-project");
    const file = await dir.getFileHandle("library.json"), list = JSON.parse(await (await file.getFile()).text());
    list.exhibits.find((e: { slug: string }) => e.slug === "family-letters").objects.find((o: { label: string }) => o.label === "script").hidden = true;
    const w = await file.createWritable();
    await w.write(JSON.stringify(list));
    await w.close();
  });
  await page.reload();
  await openExport(page);
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("[data-to-know]")).toHaveText("1 hidden item is not in the copies for visitors.");
  await dialog.locator('[data-export="visitors"]').click();
  await expect(dialog.getByRole("textbox", { name: /^File name/ })).toHaveValue("family-letters-for-visitors");
  const [saved] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Save file" }).click()]);
  const files = execFileSync("unzip", ["-Z1", (await saved.path())!], { encoding: "utf8" });
  expect(files).toMatch(/family-letters\/assets\/\w{26}\.png\n/);
  expect(files.match(/\/assets\//g)).toHaveLength(1);
  expect(files).not.toMatch(/article|script/); // nor the name that a file had on the disk (ADR-0034)

  await expect(dialog.getByRole("heading", { name: "Your file for visitors is saved." })).toBeVisible();
  await expect(dialog.locator("pre")).toHaveCount(0);
  await dialog.getByLabel("Address of the file").fill("https://museum.example/letters.archie.zip");
  await expect(dialog.locator("pre").first()).toContainText("#/?src=https%3A%2F%2Fmuseum.example%2Fletters.archie.zip");
  await expect(dialog.locator("pre").nth(1)).toContainText('<archie-viewer src="https://museum.example/letters.archie.zip"></archie-viewer>');

  // The help says what the reader says, and gives the lines for a page with a policy.
  await dialog.getByText("The library or its pictures do not come?").click();
  await expect(dialog.getByText("“Couldn’t reach the library”")).toBeVisible();
  await expect(dialog.locator("pre").last()).toContainText("connect-src https://museum.example; img-src blob:");

  // The copy to work on is for other people, and says so.
  await page.keyboard.press("Escape");
  await openExport(page);
  await dialog.locator('[data-export="zip"]').click();
  await expect(dialog.locator("[data-still-has-hidden]")).toContainText("This copy has your 1 hidden item too.");
});
