// A turned picture, or an exhibit with another address, over a linked folder that another computer saved in since. Each is
// an edit like any other: nothing goes into the folder before Archie has looked at it, and the question comes. An OPFS
// directory stands in for the picked folder, because the native picker cannot be driven.
import { expect, test, type Page } from "@playwright/test";
import { libraryMenu, toPage } from "./exhibit-pages.js";
import { chooseFiles } from "./from-computer.js";
import { listAsWritten } from "./own-list.js";
import { replaceQuestion } from "./replace-answer.js";
import { expectStored, readStored } from "./stored-text.js";

const HERE = "Written here first", THERE = "Written on the other computer";
test.setTimeout(120_000);
let slug: string; // of the exhibit that `begin` makes

/** Every file of a folder: its text, or the size of a picture. */
const folder = (page: Page, name = "picked"): Promise<Record<string, string>> => readStored(() => page.evaluate(async (name) => {
  const all: Record<string, string> = {};
  async function walk(dir: any, at: string): Promise<void> {
    for await (const e of dir.values()) {
      if (e.kind === "directory") await walk(e, `${at}${e.name}/`);
      else { const f = await e.getFile(); all[at + e.name] = /\.(png|jpe?g|webp)$/.test(e.name) ? `${f.size} bytes` : await f.text(); }
    }
  }
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(name), "");
  return all;
}, name));
const saysIn = (files: Record<string, string>, text: string, within = "") => Object.entries(files).some(([path, content]) => path.startsWith(within) && content.includes(text));

/** An exhibit with one picture and one note, saved in the folder. Then the other computer changes the note there. */
async function begin(page: Page): Promise<Record<string, string>> {
  await page.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "Tester");
    const dirs = FileSystemDirectoryHandle.prototype as any;
    dirs.queryPermission = dirs.requestPermission = async () => "granted";
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle((window as any).pickFolder ?? "picked", { create: true });
  });
  await page.goto("/studio/");
  const picture = Buffer.from(await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(400, 300);
    canvas.getContext("2d")!.fillRect(0, 0, 200, 150);
    return [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())];
  }));
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [{ name: "corners.png", mimeType: "image/png", buffer: picture }]);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: "1 corners", exact: true }).click();
  await page.waitForURL(/#\/[^/]+\/o\//);
  slug = /#\/([^/]+)\//.exec(page.url())![1]!;
  await page.getByRole("button", { name: /Whole image/ }).click();
  await page.locator(".note-editor-region").getByRole("textbox").first().fill(HERE);
  await page.keyboard.press("Control+s");
  await expect(page.locator(".safety-state").first()).toHaveText(/Saved · folder/, { timeout: 60_000 });
  expect(saysIn(await folder(page), HERE, `${slug}/`)).toBe(true);
  await page.evaluate(async ([here, there]) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("picked");
    const write = async (dir: any, name: string, text: string) => { const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(text); await w.close(); };
    async function edit(dir: any): Promise<void> {
      for await (const e of dir.values()) {
        if (e.kind === "directory") await edit(e);
        else if (/\.(json|html)$/.test(e.name)) { const text = await (await e.getFile()).text(); if (text.includes(here!)) await write(dir, e.name, text.replaceAll(here!, there!)); }
      }
    }
    await edit(root);
    await write(root, ".archie-mirror.json", JSON.stringify({ v: 1, token: "other computer" }));
  }, [HERE, THERE]);
  await listAsWritten(page, "picked");
  const theirs = await folder(page);
  expect(saysIn(theirs, THERE, `${slug}/`)).toBe(true);
  return theirs;
}
const question = (page: Page) => page.getByRole("alert").filter({ hasText: "changed outside Archie" });

const ACTS: [string, (page: Page) => Promise<void>][] = [
  ["a turned picture", async (page) => {
    await page.getByRole("button", { name: "Turn right" }).click();
    await expect(page.getByText("Turned “corners” to the right.")).toBeVisible({ timeout: 30_000 });
  }],
  ["another address", async (page) => {
    await toPage(page, "About");
    await page.getByRole("textbox", { name: "Address" }).fill("post");
    await page.getByRole("button", { name: "Change address" }).click();
    await expect(page).toHaveURL(/#\/post\/about$/);
  }],
];
for (const [name, act] of ACTS) {
  for (const answer of ["Save first", "Replace"]) test(`${name}: the question comes, and the other computer's edit is there after Cancel and after “${answer}”`, async ({ page }) => {
    const theirs = await begin(page);
    await act(page);
    await expect(question(page)).toBeVisible({ timeout: 30_000 });
    expect(await folder(page)).toEqual(theirs);

    await page.getByRole("button", { name: /Exhibits/ }).first().click();
    const openAgain = async () => {
      await libraryMenu(page, "Open a library folder…");
      await expect(replaceQuestion(page)).toBeVisible({ timeout: 30_000 });
    };
    await openAgain();
    await replaceQuestion(page).getByRole("button", { name: "Cancel" }).click();
    await expect(replaceQuestion(page)).toHaveCount(0);
    expect(await folder(page)).toEqual(theirs);

    await openAgain();
    await page.evaluate(() => { (window as any).pickFolder = "my-copy"; });
    await replaceQuestion(page).getByRole("button", { name: answer, exact: true }).click();
    await expect(replaceQuestion(page)).toHaveCount(0, { timeout: 60_000 });
    await expect(page.getByText(/Saved · folder .picked/)).toBeVisible({ timeout: 30_000 });
    await expectStored(page, THERE);
    expect(saysIn(await folder(page), THERE, `${slug}/`)).toBe(true);
    if (answer === "Save first") expect(saysIn(await folder(page, "my-copy"), HERE)).toBe(true);
  });

  test(`${name}: “Overwrite the folder” takes away nothing that another computer can have put there`, async ({ page }) => {
    const theirs = await begin(page);
    await act(page);
    await expect(question(page)).toContainText("What you deleted here stays in the folder");
    await page.getByRole("button", { name: "Overwrite the folder" }).click();
    await expect(page.locator(".safety-state").first()).toHaveText(/Saved · folder/, { timeout: 60_000 });
    const after = await folder(page);
    expect(Object.keys(theirs).filter((path) => !(path in after))).toEqual([]);
    if (name === "another address") {
      expect(saysIn(after, THERE, `${slug}/`)).toBe(true);
      expect(saysIn(after, HERE, "post/")).toBe(true);
    }
  });
}
