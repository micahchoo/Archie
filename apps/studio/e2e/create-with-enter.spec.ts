// Enter in the one line of a "New exhibit" window does what its button does, and nothing while the button is off.
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chooseFolder } from "./from-computer.js";

const start = async (page: Page) => { await page.goto("/studio/#/"); await page.getByRole("button", { name: /New exhibit/ }).first().click(); };
const opened = (page: Page, title: string) => expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible({ timeout: 15_000 });

test("Enter after the title creates the exhibit, once, when it has a title", async ({ page }) => {
  await start(page);
  await page.getByText("Start empty", { exact: true }).click();
  const title = page.getByLabel("Exhibit title");
  await title.press("Enter");
  await expect(title).toBeVisible();
  await title.fill("Harbour letters");
  await title.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await opened(page, "Harbour letters");

  await start(page);
  await chooseFolder(page, resolve(process.cwd(), "public/voynich"));
  await title.fill("Herbal quires");
  await title.press("Enter");
  await opened(page, "Herbal quires");
  await page.goto("/studio/#/");
  await expect(page.getByRole("button", { name: /^(Harbour letters|Herbal quires)/ })).toHaveCount(2);
});

test("a title that Enter sends asks nothing, also after Back asked about it, and Back then leads to the library", async ({ page }) => {
  await start(page);
  await page.getByText("Start empty", { exact: true }).click();
  const title = page.getByLabel("Exhibit title"), asked: string[] = [];
  page.on("dialog", (d) => { asked.push(d.message()); void d.dismiss(); });
  await title.fill("Harbour letters");
  await page.goBack();
  await expect.poll(() => asked.length).toBe(1);
  await expect(title).toHaveValue("Harbour letters");
  await title.press("Enter");
  await opened(page, "Harbour letters");
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
  expect(asked).toHaveLength(1);
});
