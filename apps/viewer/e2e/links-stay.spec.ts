// A link from one text of a library to another place in it opens that place in the copy that the visitor is in: the
// site after a move, the page that embeds it, the one file on a disk, and copies that were made while these links
// still led to Archie's own site.
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import {
  appendNew, asClientId, asExhibitId, asLibraryId, asObjectId, encodeLinkRef, libraryToZip, publishLibrary,
  type AnnotationLog, type Library, type PublishOptions,
} from "@render/core";
import { NodeFilesystem } from "@render/core/node";
import { escapeBody } from "../../../packages/render-core/src/publish/static-pages.js";
import { buildSingleFileHtml } from "../../studio/src/single-file-export.js";
import { ONE_FILE, PACKAGE, inlineFonts, openPage } from "./element.js";

const PICTURE = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='300'%3E%3Crect width='400' height='300' fill='%23ccd'/%3E%3C/svg%3E";
const OLD_SITE = "https://parish.example/archive/";
const ARCHIE = "https://micahchoo.github.io/Archie/viewer/";

const item = (id: string, label: string) => ({ id: asObjectId(id), label, source: PICTURE, width: 400, height: 300 });
const LETTER = `Dear Anna,\nthe bell is cracked.\n\nIt came from [the mill](${encodeLinkRef({ exhibitSlug: "houses", objectId: "mill" })}).`;
const library: Library = {
  id: asLibraryId("parish"), title: "Parish archive",
  exhibits: [
    { id: asExhibitId("letters"), slug: "letters", title: "Letters", summary: "Two boxes.\nOne lid.", objects: [item("letter", "Letter")],
      sections: [{ id: "s1", title: "The bell", objectId: asObjectId("letter"), prose: `See [all houses](${encodeLinkRef({ exhibitSlug: "houses" })}) first.` }] },
    { id: asExhibitId("houses"), slug: "houses", title: "Houses", objects: [item("church", "Church"), item("mill", "Mill")] },
  ],
};

/** Studio gives its own, which needs a browser. */
const renderBody = (md: string) => escapeBody(md).replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');

/** The files of a copy, in a directory of its own. */
async function copy(opts: Partial<PublishOptions>, use: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "archie-links-"));
  const { log } = appendNew([] as AnnotationLog, {
    target: `${opts.baseUrl ?? ""}letters/canvas/letter`, body: { type: "TextualBody", purpose: "commenting", value: LETTER },
    lastEditor: asClientId("author"), modifiedAt: "2026-12-28", now: 1,
  });
  try {
    await publishLibrary(new NodeFilesystem(dir), library, (id) => (id === "letters" ? log : []), { renderBody, ...opts });
    await use(dir);
  } finally { await rm(dir, { recursive: true, force: true }); }
}
const withReader = async () => new Map(await Promise.all((await readdir(`${PACKAGE}dist`)).map(async (name) => [name, await readFile(`${PACKAGE}dist/${name}`, "utf8")] as const)));

/** The directory at /viewer/moved/parish/, a sub-folder of another domain than it was published for. */
async function serve(page: Page, dir: string): Promise<string[]> {
  const left: string[] = [];
  await page.route(/^https?:\/\/(?!localhost)/, (route) => { left.push(route.request().url()); return route.abort(); });
  await page.route("**/moved/parish/**", async (route) => {
    const path = new URL(route.request().url()).pathname.split("/moved/parish/")[1]!;
    const body = await readFile(join(dir, path)).catch(() => null);
    const contentType = { js: "text/javascript", json: "application/json", html: "text/html" }[path.split(".").pop()!] ?? "application/octet-stream";
    await (body ? route.fulfill({ body, contentType }) : route.fulfill({ status: 404 }));
  });
  return left;
}

/** In the open exhibit “Letters”, the link of its section. */
async function followSection(page: Page): Promise<void> {
  await page.getByRole("link", { name: "all houses" }).first().click();
  await expect(page.locator("h1", { hasText: "Houses" })).toBeVisible();
}

test("a site that moved to a sub-folder of another domain", async ({ page }) => {
  await copy({ baseUrl: OLD_SITE, getViewerBundle: withReader }, async (dir) => {
    expect(await readFile(join(dir, "letters/canvas/letter/annotations.json"), "utf8")).toContain(`${OLD_SITE}viewer.html#/houses/o/mill`);
    const left = await serve(page, dir);
    await page.goto("./moved/parish/viewer.html#/letters");
    await followSection(page);
    await page.goBack();
    await expect(page.getByRole("link", { name: "all houses" }).first()).toBeVisible();
    await page.goto("./moved/parish/viewer.html#/letters/o/letter");
    await page.locator(".notes-list button", { hasText: "Dear Anna" }).click();
    const note = page.locator(".open-note");
    expect((await note.innerText()).replace(/\s*\n\s*/g, "\n")).toContain("Dear Anna,\nthe bell is cracked.\nIt came from");
    await note.getByRole("link", { name: "the mill" }).click();
    await expect(page).toHaveURL(/\/moved\/parish\/viewer\.html#\/houses\/o\/mill/);
    await expect(page.getByRole("heading", { name: "Mill" }).first()).toBeVisible();
    expect(left).toEqual([]);
  });
});

test("a copy that still leads to Archie's own site, in the page of someone else", async ({ page }) => {
  await copy({ baseUrl: OLD_SITE, viewerBase: ARCHIE }, async (dir) => {
    expect(await readFile(join(dir, "letters/canvas/letter/annotations.json"), "utf8")).toContain(`${ARCHIE}#/houses/o/mill`);
    await openPage(page, `<archie-viewer src="/viewer/moved/parish/" target="#/letters/o/letter" style="height:700px"></archie-viewer>`);
    const left = await serve(page, dir);
    await page.reload();
    const reader = page.locator("archie-viewer");
    await reader.locator(".notes-list button", { hasText: "Dear Anna" }).click();
    await reader.locator(".open-note").getByRole("link", { name: "the mill" }).click();
    await expect(reader.getByRole("heading", { name: "Mill" }).first()).toBeVisible();
    await expect(page).toHaveURL(/host\.html$/);
    expect(left).toEqual([]);
  });
});

test("the text pages, from a disk", async ({ page }) => {
  await copy({ baseUrl: OLD_SITE, getViewerBundle: withReader }, async (dir) => {
    await page.goto(pathToFileURL(join(dir, "letters/index.html")).href);
    await expect(page.locator("p", { hasText: "Two boxes." }).locator("br")).toHaveCount(1);
    await page.getByRole("link", { name: "the mill" }).click();
    await expect(page).toHaveURL(`${pathToFileURL(join(dir, "houses/index.html")).href}#object-mill`);
    await expect(page.locator("#object-mill")).toBeAttached();
  });
});

test("the one file, from a disk", async ({ page }) => {
  await copy({}, async (dir) => {
    const { zip } = await libraryToZip(library, () => [], { presentOnly: true });
    const file = join(dir, "export.html");
    await writeFile(file, buildSingleFileHtml({ bundle: await readFile(ONE_FILE, "utf8"), fonts: await inlineFonts(), libraryBytes: zip }));
    await page.goto(pathToFileURL(file).href);
    await page.locator("a.card", { hasText: "Letters" }).click();
    await followSection(page);
    expect(page.url()).toContain(pathToFileURL(file).href);
  });
});
