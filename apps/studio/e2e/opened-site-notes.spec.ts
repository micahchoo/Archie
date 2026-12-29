// A website comes back into Studio: a new computer, a colleague's copy, a site that Archie can only read from its pages.
// Its notes have the address of that site. Each one must show on its item, and go out again once.
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { COPY, keepExample, libraryMenu, openPlaces, storedNotes, tabs } from "./exhibit-pages.js";
import { listAsWritten } from "./own-list.js";
import { CORE_URL } from "./persisted-targets.js";
import { answerReplace } from "./replace-answer.js";
import { expectStored, readStored } from "./stored-text.js";

const { zipSync } = createRequire(resolve(process.cwd(), "../../packages/render-core/package.json"))("fflate") as { zipSync(files: Record<string, Uint8Array>): Uint8Array };
type Files = Record<string, Uint8Array>;
const SITE = "https://e2e-tester.github.io/rosettes/", HERE = "https://archie.demo/";
test.setTimeout(150_000);

async function newComputer(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "Tester");
    const dirs = FileSystemDirectoryHandle.prototype as any;
    dirs.queryPermission = dirs.requestPermission = async () => "granted";
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("linked", { create: true });
  });
  return page;
}
/** Publish to a GitHub that is not the real one. The files of the site, as it got them. */
async function publish(page: Page): Promise<Files> {
  const blobs = new Map<string, Uint8Array>();
  let tree: { path: string; sha?: string; content?: string }[] = [], n = 0;
  await page.unroute("https://api.github.com/**");
  await page.route("https://api.github.com/**", async (route) => {
    const request = route.request(), sha = String(++n).padStart(40, "0");
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.method() === "GET") return route.fulfill({ status: 404, headers, json: {} });
    if (request.url().endsWith("/git/blobs")) blobs.set(sha, Buffer.from(request.postDataJSON().content, "base64"));
    if (request.url().endsWith("/git/trees")) tree = request.postDataJSON().tree;
    return route.fulfill({ status: 201, headers, json: { sha, html_url: "https://github.com/e2e-tester/rosettes/commit/1" } });
  });
  const dialog = await openPlaces(page);
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await dialog.getByLabel("Address of the repository").fill("e2e-tester/rosettes");
  await dialog.getByLabel("Access token").fill("not-a-real-token");
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: /Published to GitHub|One step is left/ })).toBeVisible({ timeout: 90_000 });
  await page.keyboard.press("Escape");
  return Object.fromEntries(tree.map((e) => [e.path, e.content !== undefined ? Buffer.from(e.content) : blobs.get(e.sha!)!]));
}
/** The site as its pages alone have it. */
const withoutHistory = (site: Files): Files => Object.fromEntries(Object.entries(site).filter(([path]) => !path.includes("/annotations/")));
/** The id of each note that a visitor of the site gets, in every place where it is. */
const online = (site: Files): string[] => {
  const manifest = JSON.parse(Buffer.from(site[`${COPY}/manifest.json`]!).toString()) as { items: { id: string; annotations?: { items?: { id: string; target: string | { source: string } }[] }[] }[] };
  return manifest.items.flatMap((canvas) => (canvas.annotations ?? []).flatMap((p) => p.items ?? []).map((note) => {
    expect(typeof note.target === "string" ? note.target : note.target.source).toBe(canvas.id);
    return /([^/]+)\/v\d+/.exec(note.id)![1]!;
  })).sort();
};
async function open(page: Page, site: Files): Promise<void> {
  await page.goto("/studio/");
  await expectStored(page, '"exhibits"');
  await page.locator('input[type="file"][accept=".zip,application/zip"]').setInputFiles({ name: "site.zip", mimeType: "application/zip", buffer: Buffer.from(zipSync(site)) });
  await expect(page.locator(".safety-state").first()).toHaveText(/Saved · file “site\.zip”/, { timeout: 30_000 }); // on disk it is there before that
}
const rows = (page: Page) => page.getByRole("list", { name: "Notes of this exhibit" }).getByRole("button");
async function showsNotes(page: Page, count: number): Promise<void> {
  await page.goto(`/studio/#/${COPY}/notes`);
  await expect(rows(page).first()).toBeVisible();
  await expect(tabs(page).getByRole("link", { name: /^Notes/ })).toHaveText(`Notes ${count}`);
}
/** Where the stored notes are, in all versions. */
const addresses = (page: Page): Promise<string[]> => readStored(() => page.evaluate(async ([slug, core]) => {
  const store = await import("/studio/src/store.ts" as string), { readAnnotationsReport } = await import(/* @vite-ignore */ core!);
  const { log } = await readAnnotationsReport(await store.openExhibitAnnotationsDir(slug), "working");
  return [...new Set<string>(log.map((r: any) => (typeof r.target === "string" ? r.target : r.target.source).split(`${slug}/`)[0]))];
}, [COPY, CORE_URL]));

test("a website opens in a new Studio with all its notes, and goes online again with each of them once", async ({ browser }) => {
  const author = await newComputer(browser);
  await keepExample(author, "notes");
  const made = (await storedNotes(author)).map((n) => n.id).sort();
  let site = await publish(author);
  expect(online(site)).toEqual(made);
  for (const round of ["first", "second"]) {
    const page = await newComputer(browser);
    await open(page, withoutHistory(site));
    await showsNotes(page, made.length);
    expect(await addresses(page)).toEqual([HERE]);
    await rows(page).first().click();
    const words = page.locator(".note-editor-region").getByRole("textbox").first();
    await words.fill(`Changed in the ${round} round`);
    await page.locator(".note-editor-region").getByRole("button", { name: "Done" }).click();
    await expectStored(page, `Changed in the ${round} round`);
    await page.reload();
    await showsNotes(page, made.length);
    site = await publish(page);
    expect(online(site)).toEqual(made);
    expect(Buffer.from(site[`${COPY}/manifest.json`]!).toString()).toContain(`Changed in the ${round} round`);
    await page.context().close();
  }
});

/** The stored notes, and those in the linked folder, as an earlier Archie left them when it had opened the site. */
const asOpenedBefore = (page: Page) => page.evaluate(async ([slug, here, site]) => {
  const handle = async (dir: any, path: string[]) => { for (const name of path) dir = await dir.getDirectoryHandle(name); return dir; };
  const root = await navigator.storage.getDirectory(), project = await handle(root, ["archie-demo-project"]);
  const marker = JSON.parse(await (await (await project.getFileHandle("id-scheme.json")).getFile()).text());
  const library = marker.store ? await handle(project, [marker.store]) : project;
  const change = async (dir: any, name: string, to: (text: string) => string) => {
    const file = await dir.getFileHandle(name), text = await (await file.getFile()).text(), w = await file.createWritable();
    await w.write(to(text)); await w.close();
  };
  const old = (text: string) => text.replaceAll(`${here}${slug}/canvas/`, `${site}${slug}/canvas/`);
  await change(await handle(library, ["exhibits", slug!, "annotations"]), "heads.json", old);
  for (const history of [await handle(library, ["exhibits", slug!, "annotations", "history"]), await handle(root, ["linked", slug!, "annotations", "history"])])
    for await (const name of history.keys()) await change(history, name, old);
  await change(library, "id-scheme.json", () => '{"idScheme":2}');
}, [COPY, HERE, SITE]);
const inFolder = (page: Page): Promise<{ sites: number; here: number }> => readStored(() => page.evaluate(async ([slug, here, site]) => {
  let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("linked");
  for (const name of [slug!, "annotations", "history"]) dir = await dir.getDirectoryHandle(name);
  const found = { sites: 0, here: 0 };
  for await (const file of (dir as any).values()) { const text = await (await file.getFile()).text(); found.sites += text.split(`"${site}${slug}/canvas/`).length - 1; found.here += text.split(`"${here}${slug}/canvas/`).length - 1; }
  return found;
}, [COPY, HERE, SITE]));

/** What another computer leaves in the synced folder: its own token. */
const token = (page: Page, write?: string): Promise<string> => page.evaluate(async (write) => {
  const file = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("linked")).getFileHandle(".archie-mirror.json");
  if (write) { const w = await file.createWritable(); await w.write(JSON.stringify({ v: 1, token: write })); await w.close(); }
  return (await file.getFile()).text();
}, write);
async function edit(page: Page, text: string): Promise<void> {
  await rows(page).first().click();
  await page.locator(".note-editor-region").getByRole("textbox").first().fill(text);
  await page.locator(".note-editor-region").getByRole("button", { name: "Done" }).click();
  await expectStored(page, text);
}

test("a library that was opened before is right after the next start, in a second tab too, and the repair is no edit for the linked folder", async ({ browser }) => {
  const page = await newComputer(browser), state = page.locator(".safety-state").first();
  await keepExample(page, "notes");
  const count = (await storedNotes(page)).length;
  await page.reload(); // so that the store has its marker
  await showsNotes(page, count);
  await page.keyboard.press("Control+s");
  await expect(state).toHaveText(/Saved · folder/, { timeout: 30_000 });
  await asOpenedBefore(page);
  await listAsWritten(page, "linked");
  const old = await inFolder(page);
  expect(old.here).toBe(0);

  const second = await page.context().newPage(); // it may only read
  await second.goto(`/studio/#/${COPY}/notes`);
  await expect(second.getByRole("button", { name: "Take over editing" })).toBeVisible();
  await showsNotes(second, count);
  expect(await addresses(second)).toEqual([SITE]);
  await second.close();

  // Another computer has stored newer work in the folder. This one has no edit of its own, so a Save writes nothing.
  await token(page, "other computer");
  await page.reload();
  await showsNotes(page, count);
  expect(await addresses(page)).toEqual([HERE]);
  await expect(state).toHaveText(/Saved · folder/);
  await page.keyboard.press("Control+s");
  await page.waitForTimeout(1500); // nothing says that nothing was written
  expect([await inFolder(page), await token(page)]).toEqual([old, expect.stringContaining("other computer")]);

  // With an edit of its own, Archie asks first, as always.
  await edit(page, "Mine");
  await expect(page.getByRole("alert").filter({ hasText: "changed outside Archie" })).toBeVisible();
  expect([await inFolder(page), await token(page)]).toEqual([old, expect.stringContaining("other computer")]);

  // The folder still has the old addresses. To open it again brings each note back once, at the right place.
  await page.goto("/studio/#/");
  await libraryMenu(page, "Open a library folder…");
  await answerReplace(page);
  await expect.poll(async () => (await storedNotes(page)).filter((n) => n.text === "Mine").length).toBe(0);
  await showsNotes(page, count);
  expect(await addresses(page)).toEqual([HERE]);

  // The next real save gives the folder the right addresses.
  await edit(page, "Mine again");
  await expect.poll(() => inFolder(page), { timeout: 30_000 }).toMatchObject({ sites: 0 });
  await expect(state).toHaveText(/Saved · folder/, { timeout: 30_000 });
  expect((await storedNotes(page)).length).toBe(count);
});
