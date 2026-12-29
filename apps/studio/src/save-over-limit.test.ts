// A library file that is over the size that Archie opens. The person is asked before it is written, and what the
// question says is true. The store, the flows, the zip, and both ways to open are real, over memory; the limit is small.
import { beforeEach, expect, it, vi } from "vitest";
import { MemoryFilesystem, SRC_MAX_BYTES, ZipFilesystem, ZipStreamFilesystem, copyTree, workingToLibrary, type Filesystem } from "@render/core";

vi.mock("../../../packages/render-core/src/limits.js", () => ({ SRC_MAX_BYTES: 400_000 }));
const h = vi.hoisted(() => ({ zip: null as Uint8Array<ArrayBuffer> | null, picked: null as unknown, aborted: 0 }));
vi.mock("./binding.js", async (original) => ({
  ...(await original<typeof import("./binding.js")>()),
  supportsStreamingZipSave: () => true,
  openStreamingZipSave: async (name: string) => {
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    const fs = new ZipStreamFilesystem({ write: (c) => { chunks.push(new Uint8Array(c)); }, close: async () => { h.zip = new Uint8Array(await new Blob(chunks).arrayBuffer()); } });
    return { fs, name, finish: () => fs.finish(), abort: async () => { h.aborted++; } };
  },
}));
vi.mock("./folder-backend.js", () => ({
  folderSinkSupported: () => true,
  folderIn: async (fb: { fs: Filesystem }, name: string) => ({ fs: { root: async () => (await fb.fs.root()).getDirectory(name) }, name, key: "in" }),
  pickFolderBinding: async () => ({ fs: h.picked, name: "library", key: "k" }),
  forgetFolderBinding: async () => {},
}));

import { createBindingStore } from "./binding-store.svelte.js";
import { makeCtx } from "./fake-ingest-context.js";
import { publishDeps } from "./fake-publish-deps.js";
import { createIngestFlows } from "./ingest-flows.js";
import { forgetLibraryForTests } from "./open-library.js";
import { createPublishFlows } from "./publish-flows.svelte.js";
import { resetSaveQueueForTests } from "./save-queue.svelte.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore } from "./stub-store.js";
import { loadLibraryMeta, readAssetBlob, saveAssetFile, saveLibraryMeta, type LibraryMeta } from "./store.js";

const META: LibraryMeta = { title: "L", exhibits: ["a", "b"].map((slug) => ({ id: `ex-${slug}`, slug, title: slug, objects: [{ id: `o-${slug}`, source: "/assets/one.jpg", label: "one", width: 4, height: 4 }] })) };
const newBrowser = () => { resetSaveQueueForTests(); forgetLibraryForTests(); stubStore(new MemoryFilesystem()); };
const confirm = vi.fn<(m: string) => boolean>();
const flows = (canFolder = true) => createPublishFlows(publishDeps(() => workingToLibrary(META), { canFolder: () => canFolder }));
/** Exhibit a has a photo of this share of the limit, and exhibit b a small one. */
const hold = async (share: number) => { await saveAssetFile("a", "one.jpg", new Blob([new Uint8Array(SRC_MAX_BYTES * share).fill(7)])); await saveAssetFile("b", "one.jpg", new Blob(["b"])); };

beforeEach(async () => {
  Object.assign(h, { zip: null, picked: null, aborted: 0 });
  confirm.mockReset().mockReturnValue(true);
  stubLocalStorage();
  vi.stubGlobal("window", { confirm });
  for (const level of ["warn", "info", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  newBrowser();
  await saveLibraryMeta(META);
});

it.each([["straight into the folder", ""], ["into a folder of its own inside it", "L.archie"]])("Archie does not open the file, and opens the folder when it is unzipped %s", async (_name, inside) => {
  await hold(1.5);
  expect(await flows().downloadProjectZip()).toBe(true);
  newBrowser();
  const { ctx } = makeCtx();
  const ingest = createIngestFlows(ctx);
  await expect(ingest.openZip(new File([h.zip!], "l.archie.zip"))).rejects.toThrow(/too large to open/);

  const disk = new MemoryFilesystem(), root = await disk.root();
  await copyTree(ZipFilesystem.fromZip(h.zip!), inside ? { root: () => root.getDirectory(inside, { create: true }) } : disk);
  h.picked = disk;
  const tell = vi.fn();
  const store = createBindingStore({
    flushExhibit: async () => {}, writeToFolder: async () => ({ receipt: null }), downloadProjectZip: async () => true, openFile: async () => {}, library: () => workingToLibrary(META), zipName: () => "l", confirmReplace: async () => true, confirmHalf: async () => false, tell,
    replaceProjectFrom: ingest.replaceProjectFrom,
  });
  await store.openProjectFolder();
  expect(tell).not.toHaveBeenCalled();
  expect(store.binding).toMatchObject({ kind: "folder", saved: true });
  expect((await loadLibraryMeta())!.exhibits.map((e) => e.slug)).toEqual(["a", "b"]);
  expect((await readAssetBlob("a", "one.jpg"))!.size).toBe(SRC_MAX_BYTES * 1.5);
});

const WAYS: [string, (f: ReturnType<typeof flows>, slugs?: string[]) => Promise<boolean>][] = [
  ["a save", (f, slugs) => f.downloadProjectZip(slugs && { slugs })],
  ["a shared copy", (f, slugs) => f.download(slugs && { slugs }).then((saved) => saved !== null)],
];
it.each(WAYS)("%s over the limit asks once, before anything is written", async (_name, write) => {
  await hold(1.5);
  confirm.mockReturnValue(false);
  expect(await write(flows())).toBe(false);
  expect(h).toMatchObject({ zip: null, aborted: 1 });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm.mock.calls[0]![0]).toMatch(/about 1\.5 GB.*can't open a file over 1 GB.*to a folder[^]*unzip it and open the folder\.$/);

  await write(flows(false));
  expect(confirm.mock.calls[1]![0]).toMatch(/fewer exhibits[^]*open the folder in Chrome or Edge\.$/);

  confirm.mockClear();
  expect(await write(flows(), ["b"])).toBe(true); // the exhibits that it holds are small
  expect(confirm).not.toHaveBeenCalled();
});

it("near the limit it says that it does not know, and well under it nothing is asked", async () => {
  for (const share of [0.96, 1.04]) {
    confirm.mockClear();
    await hold(share);
    await flows().downloadProjectZip();
    expect(confirm.mock.calls.map(([m]) => m)).toEqual([expect.stringMatching(/close to 1 GB.*may not/)]);
  }
  confirm.mockClear();
  await hold(0.9);
  await flows().downloadProjectZip();
  expect(confirm).not.toHaveBeenCalled();
});
