import type { Page } from "@playwright/test";

/** In the open New exhibit or Add media dialog, go to the card for files on this computer. */
export async function openFromComputer(page: Page): Promise<void> {
  await page.getByText("From this computer", { exact: true }).click();
}

/** Pick a whole folder there. The caller confirms with Create exhibit or Add to exhibit. */
export async function chooseFolder(page: Page, dir: string): Promise<void> {
  await openFromComputer(page);
  await page.getByLabel("Choose a folder of media", { exact: true }).setInputFiles(dir);
}

/** Pick loose files there. */
export async function chooseFiles(page: Page, files: Parameters<ReturnType<Page["getByLabel"]>["setInputFiles"]>[0]): Promise<void> {
  await openFromComputer(page);
  await page.getByLabel("Choose images", { exact: true }).setInputFiles(files);
}
