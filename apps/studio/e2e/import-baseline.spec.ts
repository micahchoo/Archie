import { test, expect } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chooseFiles, chooseFolder, openFromComputer } from "./from-computer.js";
import { makeWav } from "./wav.js";

const unsupportedFixture = resolve(process.cwd(), "e2e/fixtures");
const image = (name: string) => resolve(process.cwd(), `public/voynich/${name}.jpg`);

async function openNewExhibit(page: import("@playwright/test").Page) {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Baseline Tester"));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
}

test.describe("integration baseline: local media import", () => {
  test("FLOW-033 refuses a folder with no media, and Cancel closes the dialog", async ({ page }) => {
    await openNewExhibit(page);
    await chooseFolder(page, unsupportedFixture);
    await expect(page.getByRole("heading", { name: "From this computer" })).toBeVisible();
    await expect(page.getByText(/No images, audio, or video found/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Create exhibit|Add to exhibit/ })).toBeDisabled();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("heading", { name: "From this computer" })).toHaveCount(0);
  });

  test("loose files make an exhibit, and the author gives its title", async ({ page }, info) => {
    const talk = info.outputPath("talk.wav");
    writeFileSync(talk, makeWav(32_000));
    await openNewExhibit(page);
    await openFromComputer(page);
    // The button, not the hidden input: this is what the author presses.
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Choose images", exact: true }).click();
    const picker = await chooser;
    expect(picker.isMultiple()).toBe(true);
    await picker.setFiles([image("herbal"), image("cosmological"), talk]);

    const dialog = page.getByRole("dialog", { name: "New exhibit" });
    await expect(dialog.getByText("3 files", { exact: true })).toBeVisible();
    await expect(dialog.getByText("2 images · 1 audio · 0 video")).toBeVisible();
    // The title becomes a permanent address, so no file name may slip into it.
    const title = dialog.getByLabel("Exhibit title");
    await expect(title).toHaveValue("");
    await expect(title).toBeFocused();
    await expect(dialog.getByRole("button", { name: "Create exhibit" })).toBeDisabled();
    await page.keyboard.type("Two leaves and a talk");
    await dialog.getByRole("button", { name: "Create exhibit" }).click();

    await expect(page.getByRole("heading", { name: "Two leaves and a talk" })).toBeVisible({ timeout: 15_000 });
    for (const name of ["herbal", "cosmological", "talk"]) {
      await expect(page.getByRole("button", { name: `Details — ${name}`, exact: true })).toBeVisible({ timeout: 15_000 });
    }
  });

  test("a new choice replaces a suggested title and keeps a typed one", async ({ page }) => {
    await openNewExhibit(page);
    await chooseFiles(page, [image("herbal")]);
    const dialog = page.getByRole("dialog", { name: "New exhibit" });
    const title = dialog.getByLabel("Exhibit title");
    await expect(title).toHaveValue("herbal");
    await expect(dialog.getByText(/We used the file's name/)).toBeVisible();

    await page.getByLabel("Choose images", { exact: true }).setInputFiles([image("herbal"), image("cosmological")]);
    await expect(title).toHaveValue("");

    // Back offers both kinds again: a person who picked files can still take a folder.
    await dialog.getByRole("button", { name: "Back" }).click();
    await chooseFolder(page, resolve(process.cwd(), "public/voynich"));
    await expect(title).toHaveValue("voynich");
    await title.fill("My leaves");
    await dialog.getByRole("button", { name: "Back" }).click();
    await chooseFiles(page, [image("herbal")]);
    await expect(title).toHaveValue("My leaves");
  });
});
