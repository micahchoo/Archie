// The words of a library are not Archie's: each text has the direction of its own letters, and says no language that nobody gave.
import { expect, test, type Page } from "@playwright/test";
import { appendNew, asClientId, asExhibitId, asLibraryId, asObjectId, MemoryFilesystem, publishLibrary, renderMarkdown, tryResolveFile, type Library } from "@render/core";
import { goOffline } from "./offline.js";
import { serveLibrary } from "./library-site.js";

const exhibit = {
  id: asExhibitId("e"), slug: "bab", title: "الباب الأول!", summary: "وصف قصير.",
  objects: [{ id: asObjectId("o"), source: "https://x/a.jpg", label: "ورقة ١." }],
  sections: [{ id: "s", title: "المقدمة.", prose: "قال الجزري.\n\nEin Satz.\n\n- أول.\n- Zweiter.\n\n> قول قديم." }],
} as unknown as Library["exhibits"][number];

const says = (value: string) => ({ metadata: [{ property: "dcterms:language", value }] });

/** Where a full stop or an exclamation mark stands beside the words that it ends. */
const endOf = (page: Page, words: string) => page.evaluate((words) => {
  const walk = document.createTreeWalker(document.querySelector("h1")!.parentElement!, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode as Text, at = node.data.indexOf(words);
    if (at < 0) continue;
    const x = (i: number) => { const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + 1); return r.getBoundingClientRect(); };
    const block = node.parentElement!.closest("h1,h2,h3,p,li,blockquote,.text")!.getBoundingClientRect();
    const first = x(at), last = x(at + words.length - 1);
    return { end: last.left < first.left ? "left" : "right", starts: Math.abs(first.right - block.right) < Math.abs(first.left - block.left) ? "right" : "left" };
  }
  return null;
}, words);

test("the text page sets Arabic from right to left, and a German paragraph of the same text from left to right", async ({ page }) => {
  const { log } = appendNew([], { target: "https://x/bab/manifest.json", body: { type: "TextualBody", value: "ملاحظة." }, lastEditor: asClientId("a"), modifiedAt: "t", now: 1 });
  const site = new MemoryFilesystem();
  await publishLibrary(site, { id: asLibraryId("l"), title: "L", exhibits: [exhibit] }, () => log, { baseUrl: "https://x/", renderBody: renderMarkdown });
  await page.setContent(await new Response(await (await tryResolveFile(site, ["bab", "index.html"]))!.readable()).text());
  for (const words of ["الباب الأول!", "وصف قصير.", "ورقة ١.", "المقدمة.", "قال الجزري.", "أول.", "قول قديم.", "ملاحظة."]) expect(await endOf(page, words), words).toEqual({ end: "left", starts: "right" });
  for (const words of ["Ein Satz.", "Zweiter."]) expect(await endOf(page, words), words).toEqual({ end: "right", starts: "left" });
  expect(await page.locator("ul").evaluate((el) => parseFloat(getComputedStyle(el).paddingRight)), "the marks are on the side where the list starts").toBeGreaterThan(20);
  expect(await page.locator("article").evaluate((el) => [getComputedStyle(el).borderRightWidth, getComputedStyle(el).borderLeftWidth])).toEqual(["3px", "0px"]);
});

test("the reader says the language of the exhibit's words, and Archie's own stay English", async ({ page }) => {
  await goOffline(page);
  const plain = { ...exhibit, id: asExhibitId("f"), slug: "zwei", title: "Zwei" };
  await serveLibrary(page, { id: asLibraryId("l"), title: "Bibliothek", ...says("de"), exhibits: [{ ...exhibit, ...says("Arabic") }, plain] }, []);
  const lang = (words: string) => page.locator(".shell").getByText(words, { exact: true }).first().evaluate((el) => el.closest("[lang]")!.getAttribute("lang"));
  await page.goto("./#/bab");
  await expect(page.getByRole("heading", { level: 1, name: "الباب الأول!" })).toBeVisible();
  expect([await lang("الباب الأول!"), await lang("المقدمة."), await lang("Bibliothek"), await lang("Share")]).toEqual(["ar", "ar", "de", "en"]);
  await page.goto("./#/zwei");
  await expect(page.getByRole("heading", { level: 1, name: "Zwei" })).toBeVisible();
  expect(await lang("Zwei"), "that of the library").toBe("de");
});
