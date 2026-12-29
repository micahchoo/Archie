import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { chooseFiles } from "./from-computer.js";

test("the names beside an open item show the part that differs, and the whole name is there for a pointer and a screen reader", async ({ page }) => {
  const buffer = readFileSync("public/voynich/script.jpg");
  const names = ["Letter 07, Anna to the baker", "Letter 08, Piet to the baker", "Letter 11, a visit to Anna to the baker"];
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, names.map((n) => ({ name: `${n}.jpg`, mimeType: "image/jpeg", buffer })));
  await page.getByRole("dialog").getByLabel(/title|name/i).first().fill("Letters");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.locator("[data-plate-id]").first().click();
  const column = page.getByRole("navigation", { name: "All items" });
  await expect(column.locator(".name")).toHaveText(["…07, Anna…", "…08, Piet…", "…11, a visit to Anna…"]);
  await expect(column.getByRole("button", { name: `${names[1]} — item 2 of 3` })).toHaveAttribute("title", names[1]!);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/names.png`, clip: { x: 0, y: 0, width: 400, height: 500 } });
});
