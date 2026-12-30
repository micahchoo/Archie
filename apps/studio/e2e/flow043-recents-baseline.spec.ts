import { test, expect } from "@playwright/test";
import { answerReplace } from "./replace-answer.js";
import { libraryMenu } from "./exhibit-pages.js";

test.setTimeout(120_000);

test("FLOW-043 saves a folder binding and manages its recent entry", async ({ page }) => {
  await page.addInitScript(() => {
    const g = globalThis as typeof globalThis & { FileSystemDirectoryHandle?: { prototype: object } };
    const proto = g.FileSystemDirectoryHandle?.prototype as (object & { queryPermission?: unknown; requestPermission?: unknown }) | undefined;
    if (proto) {
      Object.defineProperty(proto, "queryPermission", { configurable: true, value: async () => "granted" });
      Object.defineProperty(proto, "requestPermission", { configurable: true, value: async () => "granted" });
    }
    (window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker = async () =>
      await (await navigator.storage.getDirectory()).getDirectoryHandle("flow043-fixture", { create: true });
  });
  await page.goto("/studio/#/");
  await expect(page.getByRole("heading", { name: /Library/ })).toBeVisible();
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("Start empty", { exact: true }).click();
  await page.getByRole("textbox", { name: /title/i }).fill("FLOW043 empty");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(page.getByRole("heading", { name: /FLOW043 empty/ })).toBeVisible();
  await page.goto("/studio/#/");
  await expect(page.getByRole("heading", { name: /Library/ })).toBeVisible();
  const save = page.getByRole("button", { name: /Save to disk/ });
  await expect(save).toBeVisible({ timeout: 20_000 });
  await save.click();
  await expect(page.getByText(/Saved · folder/)).toBeVisible({ timeout: 60_000 });
  await page.reload();
  await expect(page.getByRole("heading", { name: /Library/ })).toBeVisible();
  await libraryMenu(page, "Recent libraries…");
  const recent = page.locator("button.recent").filter({ hasText: "flow043-fixture" }).first();
  await expect(recent).toBeVisible({ timeout: 20_000 });
  const recentName = await recent.locator(".r-name").innerText();
  await recent.click();
  await answerReplace(page);
  await expect(page.getByText(/Saved · folder/)).toBeVisible({ timeout: 60_000 });
  const forget = page.getByRole("button", { name: `Forget ${recentName}` });
  await expect(recent).toBeVisible();
  await expect(forget).toHaveCount(0); // the folder in use: its binding needs the stored handle
  await libraryMenu(page, "Stop saving to this folder");
  await expect(page.locator(".safety-state")).toHaveText("Only in this browser, not in a file");
  await forget.click();
  await expect(recent).toHaveCount(0);
});
