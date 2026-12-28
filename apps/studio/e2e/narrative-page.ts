import { expect, type Locator, type Page } from "@playwright/test";

/** From an item or from the overview to the narrative of the same exhibit. */
export async function toNarrative(page: Page): Promise<void> {
  const phone = page.locator("header.row").getByRole("button", { name: "Items", exact: true }); // on a phone an item leads back to the page with the links
  if (await phone.count()) await phone.click();
  await page.getByRole("navigation", { name: "Pages of this exhibit" }).getByRole("link", { name: /^Narrative/ }).click();
  await expect(page.locator(".text")).toBeVisible();
}
/** The sections in the text, in order. A first section that nobody wrote in yet is one too. */
export const sections = (page: Page): Locator => page.getByRole("article", { name: /^Section \d+: / });
export const titleOf = (page: Page, n: number): Locator => page.getByRole("textbox", { name: `Title of section ${n}`, exact: true });
export const passageOf = (page: Page, n: number): Locator => page.getByRole("textbox", { name: `Text of section ${n}`, exact: true });
export const titles = (page: Page): Promise<string[]> => sections(page).getByRole("textbox", { name: /^Title/ }).evaluateAll((all) => all.map((t) => (t as HTMLTextAreaElement).value));
export const stage = (page: Page): Locator => page.getByRole("region", { name: /^What section \d+ shows$/ });

/** Add a section after the last one, or before section `at`. With notes in the exhibit the control asks what kind. */
export async function addSection(page: Page, at?: number): Promise<void> {
  const button = page.getByRole("button", { name: at ? `Add a section before section ${at}` : "Add a section", exact: true });
  await button.click();
  if (await button.getAttribute("aria-haspopup")) await page.getByRole("menuitem", { name: "Empty section" }).click();
}
/** One of the acts on a section: Move up, Move down, Remove. */
export async function sectionAct(page: Page, n: number, act: string): Promise<void> {
  await page.getByRole("button", { name: `Section ${n}: move or remove`, exact: true }).click();
  await page.getByRole("menuitem", { name: act, exact: true }).click();
}

/** Write a section at the end, as an author does: the cursor is in the new title already. */
export async function writeSection(page: Page, title: string, text = ""): Promise<void> {
  const first = !(await page.getByRole("button", { name: "Add a section", exact: true }).count());
  const n = first ? 1 : await sections(page).count() + 1;
  if (first) await titleOf(page, 1).click();
  else await addSection(page);
  await expect(titleOf(page, n)).toBeFocused();
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await expect(passageOf(page, n)).toBeFocused();
  if (text) await page.keyboard.type(text);
  await page.keyboard.press("Tab"); // text is stored when the author leaves it
}
