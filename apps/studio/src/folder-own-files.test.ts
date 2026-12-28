// A linked folder is the person's, and Archie writes to it with nobody looking. So it deletes and replaces only what it
// can prove that it made (ADR-0029). Through the store, the writer and the desktop's file bridge over a real disk.
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TauriFilesystem, publishLibrary, type Filesystem, type Library } from "@render/core";
import { diskBridge } from "./fake-tauri-disk.js";
import { stubLocalStorage } from "./stub-local-storage.js";

const stored = stubLocalStorage();
let folder: Filesystem, dir: string;
vi.mock("./folder-backend.js", () => ({
  placeIn: async (chosen: unknown) => chosen, folderSinkSupported: () => true, forgetFolderBinding: async () => {}, isSameFolder: async () => false,
  pickFolderBinding: async () => ({ fs: folder, name: "Papers", key: "k" }), reopenFolderBinding: async () => ({ fs: folder, name: "Papers", key: "k" }),
}));

const ONE = "01KX0000000000000000000001", TWO = "01KX0000000000000000000002";
const exhibit = (slug: string, id: string) => ({ id: `ex-${slug}`, slug, title: slug === "letters" ? "Letters" : slug, objects: [{ id, label: id, source: `/assets/${id}-a.jpg`, width: 10, height: 10 }] });
const library = (...exhibits: object[]) => ({ id: "lib", title: "L", exhibits }) as unknown as Library;
const put = async (files: Record<string, string>) => { for (const [path, text] of Object.entries(files)) { await mkdir(dirname(join(dir, path)), { recursive: true }); await writeFile(join(dir, path), text); } };
const text = (path: string) => readFile(join(dir, path), "utf8").catch(() => null);

async function start(lib: Library) {
  vi.resetModules();
  (await import("./save-queue.svelte.js")).setWriterGate(() => true);
  const { createBindingStore } = await import("./binding-store.svelte.js");
  const page = { lib, writes: 0, plans: [] as unknown[], told: [] as string[] };
  const store = createBindingStore({
    flushExhibit: async () => {},
    writeToFolder: async (fs, plan) => {
      page.writes++; page.plans.push(plan?.reuse?.reassets);
      const { reuse: _, ...removals } = plan ?? {};
      return { ...await publishLibrary(fs, page.lib, () => [], { getAsset: async () => new Blob(["img"]), ...removals }), receipt: { base: "", fullWrites: 1, marker: "" } };
    },
    downloadProjectZip: async () => true, replaceProjectFrom: async () => ({ missing: [] }), openFile: async () => {}, library: () => page.lib, zipName: () => "l", confirmReplace: async () => true, tell: (message) => { page.told.push(message); },
  });
  store.boot();
  await store.saveProject();
  return Object.assign(page, { store });
}

beforeEach(async () => {
  stored.clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  dir = await mkdtemp(join(tmpdir(), "archie-linked-"));
  folder = new TauriFilesystem(diskBridge(), dir);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

it("deleting an exhibit leaves the person's files in its folder", async () => {
  const page = await start(library(exhibit("map", ONE), exhibit("b", TWO)));
  const mine = { "map/page_files/a.jpg": "MINE", "map/page_files/style.css": "MINE", "map/assets/holiday.jpg": "MINE", "map/annotations/notes.txt": "MINE" };
  await put(mine);
  page.lib = library(exhibit("b", TWO));
  page.store.markExhibitRemoved("map");
  await page.store.autosaveToFolder();
  for (const path of Object.keys(mine)) expect(await text(path), path).toBe("MINE");
  expect([await text("map/manifest.json"), await text(`map/assets/${ONE}-a.jpg`)]).toEqual([null, null]);
  expect(page.store.dirty).toBe(false);
});

it("an exhibit whose folder is the person's own is not written there; the rest is, and the person hears what to do", async () => {
  const page = await start(library(exhibit("map", ONE)));
  const mine = { "letters/index.html": "MINE", "letters/readings.json": "MINE", "letters/assets/pic.jpg": "MINE" };
  await put(mine);
  expect([await page.store.hasFolderEntry("letters"), await page.store.hasFolderEntry("LETTERS"), await page.store.hasFolderEntry("ferry")]).toEqual([true, true, false]);
  page.lib = library({ ...exhibit("map", ONE), title: "New title" }, exhibit("letters", TWO));
  page.store.markExhibitDirty("letters");
  const before = page.writes;
  await page.store.autosaveToFolder();
  await new Promise((done) => setTimeout(done, 20));
  expect(page.writes - before).toBe(1); // it does not try again by itself, over and over
  for (const path of Object.keys(mine)) expect(await text(path), path).toBe("MINE");
  expect(await text("map/manifest.json")).toContain("New title");
  expect([page.store.dirty, page.store.stopped]).toEqual([true, null]);
  expect(page.store.error).toBe("Your work is safe in this browser, but “Papers” does not have all of it. “Letters” is not there, because the folder letters already has files that Archie did not make. Rename that folder, then save again.");

  await rm(join(dir, "letters"), { recursive: true }); // the person gave it another name
  await page.store.autosaveToFolder();
  expect(page.plans.at(-1)).toEqual(new Set(["letters"])); // with its images, which are not there yet
  expect(await text(`letters/assets/${TWO}-a.jpg`)).toBe("img");
  expect([page.store.dirty, page.store.error]).toEqual([false, null]);
});

it("a picture that the person changed in the folder is written again by Save, and they hear it once", async () => {
  const page = await start(library(exhibit("map", ONE)));
  await put({ [`map/assets/${ONE}-a.jpg`]: "MY BETTER PICTURE" });
  for (let n = 0; n < 2; n++) { page.store.markExhibitDirty("map"); await page.store.saveProject(); }
  expect(await text(`map/assets/${ONE}-a.jpg`)).toBe("img");
  expect(page.told).toEqual([expect.stringMatching(/^In the folder “Papers” you had changed map\/assets\/.*-a\.jpg\. Archie wrote it again/)]);
  expect([page.store.dirty, page.store.error]).toEqual([false, null]);
});
