// A start with no byte free. The browser itself limits the store: which calls need room is a matter of the browser.
import { expect, test } from "@playwright/test";
import { chooseFiles } from "./from-computer.js";

test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester")));
const room = async (page: import("@playwright/test").Page, bytes: number | null) => {
  const cdp = await page.context().newCDPSession(page), origin = new URL(page.url()).origin;
  const usage = await page.evaluate(async () => (await navigator.storage.estimate()).usage!);
  await cdp.send("Storage.overrideQuotaForOrigin", bytes === null ? { origin } : { origin, quotaSize: usage + bytes });
};

test("a library that was made here opens on a full device, and says so at the first edit", async ({ page }) => {
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [{ name: "plate.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") }]);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(page.locator("[data-plate-id]")).toHaveCount(1);
  await expect(page.getByText(/^Only in this browser/).first()).toBeVisible();
  await page.goto("/studio/");
  await room(page, 0);
  for (let i = 0; i < 2; i++) await page.reload();
  await page.getByText("plate", { exact: true }).first().click();
  await expect(page.locator("[data-plate-id] img")).not.toHaveJSProperty("naturalWidth", 0);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/full-open.png` });
  await page.getByRole("link", { name: "About" }).click();
  await page.getByRole("textbox", { name: "Description" }).fill("Words that need room");
  await page.keyboard.press("Tab");
  await expect(page.getByText("no space left", { exact: false }).first()).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/full-edit.png` });
});

test("a library with old ids needs room to open, and the page says that and what to do", async ({ page }) => {
  await page.goto("/studio/boot-error.js"); // Studio's origin and storage, none of its code
  await page.evaluate(async () => {
    const project = await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project", { create: true });
    const w = await (await project.getFileHandle("library.json", { create: true })).createWritable();
    await w.write(JSON.stringify({ title: "Mine", exhibits: [{ id: "ex-a", slug: "a", title: "Old letters", objects: [{ id: "o1", source: "/m.png", label: "m", width: 4, height: 4 }] }] }));
    await w.close();
  });
  await room(page, 0);
  await page.goto("/studio/");
  const message = page.getByRole("alert");
  await expect(message).toContainText("This device has no space left", { timeout: 30_000 });
  await expect(message).toContainText("Your library is safe.");
  if (process.env.SHOT) for (const [width, height] of [[390, 844], [1440, 900]] as const) { await page.setViewportSize({ width, height }); await page.screenshot({ path: `${process.env.SHOT}/full-old-${width}.png` }); }
  await room(page, null);
  await message.getByRole("button", { name: "Reload" }).click();
  await expect(page.getByText("Old letters").first()).toBeVisible({ timeout: 30_000 });
});
