// typing.json has unfinished words of the author. Everything that copies a library, or a part of it, runs here over a
// store that has the file. The flows and the store are real, over memory.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MemoryFilesystem, ZipFilesystem, collectFiles, copyTree, loadLibrary, migrateLibraryObjectIds, workingToLibrary, type Filesystem,
} from "@render/core";
import { createIngestFlows } from "./ingest-flows.js";
import { replaceCtx } from "./fake-ingest-context.js";
import { publishDeps } from "./fake-publish-deps.js";
import { bootLibrary } from "./library-boot.js";
import { removeOldLibraries } from "./library-swap.js";
import { forgetLibraryForTests } from "./open-library.js";
import { migrateOpfsToFolder } from "./opfs-to-folder.js";
import { createPublishFlows } from "./publish-flows.svelte.js";
import { resetSaveQueueForTests } from "./save-queue.svelte.js";
import { loadLibraryMeta, saveAssetFile, saveLibraryMeta, type LibraryMeta } from "./store.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore } from "./stub-store.js";
import { typing } from "./typing-draft.svelte.js";
import { examplesOf } from "./stub-examples.js";

const h = vi.hoisted(() => ({ zips: [] as Uint8Array[], html: "" }));
vi.mock("./binding.js", async (original) => ({
  ...(await original<typeof import("./binding.js")>()),
  supportsStreamingZipSave: () => false,
  saveZipToDisk: async (fs: ZipFilesystem, name: string) => { h.zips.push(fs.toZip()); return { name }; },
  saveBagZip: async (bytes: Uint8Array, name: string) => { h.zips.push(bytes); return name; },
}));
vi.mock("./single-file-export.js", async (original) => ({
  ...(await original<typeof import("./single-file-export.js")>()),
  buildSingleFileHtml: ({ libraryBytes }: { libraryBytes: Uint8Array }) => { h.zips.push(libraryBytes); return "<html></html>"; },
}));
vi.mock("@render/archie-viewer/single?raw", () => ({ default: "" }));

const WORDS = "Unfinished words", PROJECT = "archie-demo-project";
const DRAFTS = JSON.stringify([{ slug: "a", item: "ex-a.o1", field: "item ex-a.o1 label", over: ["Item"], text: WORDS }]);
const META: LibraryMeta = { title: "L", exhibits: [{ id: "ex-a", slug: "a", title: "A", objects: [{ id: "ex-a.o1", source: "/assets/m.png", label: "Item", width: 4, height: 4 }] }] };
const settled = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); };

let disk: MemoryFilesystem;
const newPage = () => { resetSaveQueueForTests(); forgetLibraryForTests(); stubStore(disk); };
const project = async () => (await disk.root()).getDirectory(PROJECT, { create: true });
async function put(fs: Filesystem | "store", name: string, text: string): Promise<void> {
  const dir = fs === "store" ? await project() : await fs.root();
  const w = await (await dir.getFile(name, { create: true })).writable();
  await w.write(text);
  await w.close();
}
/** The files of a tree that have the name, or the words. */
async function traces(fs: Filesystem): Promise<string[]> {
  return Object.entries(await collectFiles(await fs.root())).filter(([path, body]) => path.includes("typing") || JSON.stringify(body).includes(WORDS)).map(([path]) => path);
}

beforeEach(async () => {
  disk = new MemoryFilesystem(); h.zips.length = 0; stubLocalStorage(); newPage();
  for (const level of ["warn", "info", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  vi.stubGlobal("document", { createElement: () => ({ click() {}, remove() {}, style: {} }), body: { append() {}, appendChild() {} } });
  await saveLibraryMeta(META);
  await saveAssetFile("a", "m.png", new Blob(["image"]));
  await put("store", "id-scheme.json", `{"idScheme":2}`);
  await put("store", "typing.json", DRAFTS);
});
afterEach(async () => { await settled(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("no copy for others, and no copy in a folder, has the words", () => {
  const flows = () => createPublishFlows(publishDeps(() => workingToLibrary(META)));
  const zipped = async () => { expect(h.zips).toHaveLength(1); return ZipFilesystem.fromZip(h.zips[0]!); };
  const ways: Record<string, () => Promise<Filesystem>> = {
    "a linked folder": async () => { const out = new MemoryFilesystem(); await flows().writeToFolder(out); return out; },
    "a published site, on GitHub or from the desktop": () => flows().projectSiteFs("https://example.org/"),
    "a saved .archie.zip": async () => { await flows().downloadProjectZip(); return zipped(); },
    "a zip for others": async () => { await flows().download(); return zipped(); },
    "a deposit": async () => { await flows().depositBag(); return zipped(); },
    "a single .html": async () => { await flows().exportSelfContained(); return zipped(); },
  };
  it.each(Object.entries(ways))("%s", async (_name, write) => {
    const out = await write();
    expect(Object.keys(await collectFiles(await out.root())).join(" ")).toContain("a/manifest.json"); // it is a whole one
    expect(await traces(out)).toEqual([]);
  });
});

it("a library that is opened over this one gets no words, not from the old one and not from its own file", async () => {
  const source = new MemoryFilesystem();
  await createPublishFlows(publishDeps(() => workingToLibrary(META))).writeToFolder(source);
  await put(source, "typing.json", DRAFTS); // put there by hand, or by an attacker
  newPage();
  await loadLibraryMeta();
  await createIngestFlows(replaceCtx()).replaceProjectFrom(await loadLibrary(source), source);
  await settled();
  expect(await traces(disk)).toEqual([]);
  newPage();
  let shown: LibraryMeta | undefined;
  await bootLibrary({ examples: examplesOf(), install: (m) => { shown = m; }, persist: async () => {} });
  expect([shown!.exhibits[0]!.objects[0]!.label, typing.lost]).toEqual(["Item", []]);
});

it("the file of a library that an older Archie replaced goes with the rest of it", async () => {
  await put("store", "id-scheme.json", `{"idScheme":3,"store":"lib-new"}`);
  const dir = await (await project()).getDirectory("lib-new", { create: true });
  const w = await (await dir.getFile("library.json", { create: true })).writable();
  await w.write(JSON.stringify(META));
  await w.close();
  newPage();
  await loadLibraryMeta();
  await removeOldLibraries();
  expect(await traces(disk)).toEqual([]);
});

it("the backup before a migration does not have the words", async () => {
  const old = structuredClone(META);
  old.exhibits[0]!.objects[0]!.id = "o1";
  await put("store", "library.json", JSON.stringify(old));
  await put("store", "id-scheme.json", `{"idScheme":1}`);
  expect((await migrateLibraryObjectIds(disk)).snapshotCreated).toBe(true);
  expect(await traces(disk)).toEqual([`${PROJECT}/typing.json`]);
});

it("a library that moves from the browser storage to the desktop folder takes the words along, once", async () => {
  const from = new MemoryFilesystem(), folder = new MemoryFilesystem();
  await copyTree({ root: project }, from);
  expect((await migrateOpfsToFolder(from, folder)).migrated).toBe(true);
  expect(await traces(folder)).toEqual(["typing.json"]);
  await (await folder.root()).remove("typing.json"); // they went back
  await migrateOpfsToFolder(from, folder);
  expect(await traces(folder)).toEqual([]);
});
