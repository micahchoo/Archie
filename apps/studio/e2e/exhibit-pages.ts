import { expect, type Locator, type Page } from "@playwright/test";
import { readStored } from "./stored-text.js";
import { CORE_URL } from "./persisted-targets.js";

export const tabs = (page: Page): Locator => page.getByRole("navigation", { name: "Pages of this exhibit" });
/** From any page of an exhibit to another of its pages. */
export async function toPage(page: Page, name: "Items" | "Notes" | "Narrative" | "About"): Promise<void> {
  await tabs(page).getByRole("link", { name: new RegExp(`^${name}`) }).click();
  await expect(tabs(page).getByRole("link", { name: new RegExp(`^${name}`) })).toHaveAttribute("aria-current", "page");
}
export const goTo = (page: Page, place: string): Promise<void> => page.evaluate((p) => { location.hash = p; }, `#/${place}`);

/** Notes, readings, sections, images and a recording, in an exhibit of the author's own. */
export const COPY = "voynich-reading-copy";
export async function keepExample(page: Page, at: "notes" | "about"): Promise<void> {
  await page.goto(`/studio/#/voynich-reading/${at}`);
  await page.getByRole("button", { name: "Keep a copy" }).click();
  await expect(page).toHaveURL(new RegExp(`#/${COPY}/${at}$`));
  await expect.poll(async () => (await storedNotes(page)).length).toBeGreaterThan(20); // stored after the exhibit itself
}

/** An exhibit as it is stored, without its items. */
export const storedFacts = (page: Page, slug = COPY): Promise<any> => readStored(() => page.evaluate(async (slug) => {
  const meta = await (await import("/studio/src/store.ts" as string)).loadLibraryMeta();
  const { objects: _, sections: __, changedAt: ___, sectionsFrom: ____, ...facts } = meta.exhibits.find((e: any) => e.slug === slug) ?? {};
  return facts;
}, slug));
/** The whole stored library but for one exhibit, as text: what is typed there may not be here. */
export const storedElsewhere = (page: Page, slug = COPY): Promise<string> => readStored(() => page.evaluate(async (slug) => {
  const meta = await (await import("/studio/src/store.ts" as string)).loadLibraryMeta();
  return JSON.stringify({ ...meta, exhibits: meta.exhibits.filter((e: any) => e.slug !== slug) });
}, slug));

export interface StoredNote { id: string; text: string; tags: string[]; reading?: string; by: string; at: string }
export const storedNotes = (page: Page, slug = COPY): Promise<StoredNote[]> => readStored(() => page.evaluate(async ([slug, coreUrl]) => {
  const store = await import("/studio/src/store.ts" as string);
  const { AnnotationSession, commentTextOf, tagsOf } = await import(/* @vite-ignore */ coreUrl!);
  const session = await AnnotationSession.load(await store.openExhibitAnnotationsDir(slug), "verifier");
  return session.notes().map((r: any) => ({ id: r.logicalId, text: commentTextOf(r) ?? "", tags: tagsOf(r), by: r.lastEditor, at: r.modifiedAt, ...(r.reading ? { reading: r.reading } : {}) }));
}, [slug, CORE_URL]));

/** Studio stores the examples at its first start. The header says nothing of it, because no work of the person is at stake. */
export async function firstSave(page: Page): Promise<void> {
  await expect(page.locator(".safety-state")).toHaveAttribute("aria-busy", "false");
}

/** The library page's one menu, for what a person does with the library as a whole. */
export const libraryButton = (page: Page): Locator => page.getByRole("button", { name: "Library", exact: true });
export async function libraryMenu(page: Page, act: string | RegExp): Promise<void> {
  await libraryButton(page).click();
  await page.getByRole("menuitem", { name: act }).click();
}
/** Export is a button of its own on every page but the library's. */
export async function openExport(page: Page): Promise<void> {
  const button = page.locator('[data-action="export-a-copy"]');
  await expect(button.or(libraryButton(page))).toBeVisible();
  if (await button.isVisible()) await button.click();
  else await libraryMenu(page, "Export…");
}

/** A library without a name is asked for one, once, on the way to `next`. */
export async function skipName(dialog: Locator, next: Locator): Promise<void> {
  const ask = dialog.getByRole("heading", { name: "What is the name of your library?" });
  await expect(ask.or(next)).toBeVisible();
  if (await ask.isVisible()) await dialog.getByRole("button", { name: "Next", exact: true }).click();
}

/** Publish of a library that was never published: past the first question, to the places for a website. */
export async function openPlaces(page: Page): Promise<Locator> {
  await page.locator(".publish-signal").click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('[data-way="web"]').click();
  await skipName(dialog, dialog.getByRole("heading", { name: "Where should your website be?" }));
  await expect(dialog.getByRole("heading", { name: "Where should your website be?" })).toBeVisible();
  return dialog;
}
/** From the places for a website back to the first question, and on to the copies for somebody else. */
export async function toCopies(dialog: Locator): Promise<void> {
  await dialog.getByRole("button", { name: "Back" }).click();
  await dialog.locator('[data-way="give"]').click();
}

/** From the library to the facts of one exhibit, and back. */
export async function openAbout(page: Page, title: string): Promise<void> {
  await page.locator(".card").filter({ has: page.getByText(title, { exact: true }) }).click();
  await toPage(page, "About");
}
export const backToLibrary = (page: Page): Promise<void> => page.getByRole("button", { name: /Exhibits/ }).first().click();
