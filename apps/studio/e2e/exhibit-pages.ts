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
  const { objects: _, sections: __, changedAt: ___, ...facts } = meta.exhibits.find((e: any) => e.slug === slug) ?? {};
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

/** From the library to the facts of one exhibit, by the pencil on its card, and back. */
export const openAbout = (page: Page, title: string): Promise<void> => page.getByRole("link", { name: `About — ${title}`, exact: true }).click();
export const backToLibrary = (page: Page): Promise<void> => page.getByRole("button", { name: /Exhibits/ }).first().click();
