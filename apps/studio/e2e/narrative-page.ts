import { expect, type Locator, type Page } from "@playwright/test";

/** From an item or from the overview to the narrative of the same exhibit. */
export async function toNarrative(page: Page): Promise<void> {
  const overview = page.getByRole("button", { name: "Overview", exact: true });
  if (await overview.count()) await overview.click();
  await page.getByRole("navigation", { name: "Pages of this exhibit" }).getByRole("link", { name: /^Narrative/ }).click();
  await expect(page.locator(".text")).toBeVisible();
}
/** The sections in the text, in order. A first section that nobody wrote in yet is one too. */
export const sections = (page: Page): Locator => page.getByRole("article", { name: /^Section \d+: / });
export const titleOf = (page: Page, n: number): Locator => page.getByRole("textbox", { name: `Title of section ${n}`, exact: true });
export const passageOf = (page: Page, n: number): Locator => page.getByRole("textbox", { name: `Text of section ${n}`, exact: true });
export const titles = (page: Page): Promise<string[]> => sections(page).getByRole("textbox", { name: /^Title/ }).evaluateAll((all) => all.map((t) => (t as HTMLTextAreaElement).value));
export const stage = (page: Page): Locator => page.getByRole("region", { name: /^What section \d+ shows$/ });

/** Write a section at the end, as an author does: the cursor is in the new title already. */
export async function writeSection(page: Page, title: string, text = ""): Promise<void> {
  const n = await page.getByRole("button", { name: "Section", exact: true }).count() + 1; // one button after each stored section
  if (n > 1) await page.getByRole("button", { name: "Section", exact: true }).last().click();
  else await titleOf(page, 1).click();
  await expect(titleOf(page, n)).toBeFocused();
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await expect(passageOf(page, n)).toBeFocused();
  if (text) await page.keyboard.type(text);
  await page.keyboard.press("Tab"); // text is stored when the author leaves it
}
