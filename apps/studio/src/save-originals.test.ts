// The author's own photos, as they were before Archie turned them upright, go into every save, and into a
// shared copy only when asked. The store, the flows, the writer and the opening of the copy are real, over memory.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryFilesystem, SRC_MAX_BYTES, ZipFilesystem, asClientId, collectFiles, loadLibrary, orientationTransform, workingToLibrary, type Filesystem } from "@render/core";

const h = vi.hoisted(() => ({ zip: null as null | Filesystem }));
vi.mock("./binding.js", async (original) => ({
  ...(await original<typeof import("./binding.js")>()),
  supportsStreamingZipSave: () => false,
  saveZipToDisk: async (fs: Filesystem, name: string) => { h.zip = fs; return { name }; },
  saveBagZip: async (bytes: Uint8Array, name: string) => { h.zip = ZipFilesystem.fromZip(bytes); return name; },
}));
vi.mock("./folder-backend.js", async (original) => ({
  ...(await original<typeof import("./folder-backend.js")>()),
  pickFolderBinding: async () => ({ fs: new MemoryFilesystem(), name: "Docs", key: "k" }),
}));

import { publishDeps } from "./fake-publish-deps.js";
import { replaceCtx } from "./fake-ingest-context.js";
import { createIngestFlows } from "./ingest-flows.js";
import { forgetLibraryForTests } from "./open-library.js";
import { createPublishFlows } from "./publish-flows.svelte.js";
import { resetSaveQueueForTests } from "./save-queue.svelte.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore } from "./stub-store.js";
import { loadLibraryMeta, readOriginalBlob, saveAssetFile, saveLibraryMeta, saveOriginalFile, type LibraryMeta } from "./store.js";

/** Imported before this change or after it: only the photos that Archie turned have an original. */
const META: LibraryMeta = {
  title: "L",
  exhibits: [{ id: "ex-a", slug: "a", title: "A", objects: [
    { id: "o1", source: "/assets/o1-scan.png", label: "one", width: 4, height: 4, provenance: { exifOrientation: 6, transform: orientationTransform(6), originalName: "o1-scan.jpg" } },
    { id: "o2", source: "/assets/o2-scan.png", label: "two", width: 4, height: 4 },
  ] }],
};
let disk: MemoryFilesystem;
let tell: ReturnType<typeof vi.fn<(message: string) => void>>;
const newBrowser = () => { disk = new MemoryFilesystem(); resetSaveQueueForTests(); forgetLibraryForTests(); stubStore(disk); };
const flows = (meta = META) => createPublishFlows(publishDeps(() => workingToLibrary(meta), { publishBase: () => "https://x.example/", tell }));
const paths = async (fs: Filesystem) => Object.keys(await collectFiles(await fs.root())).filter((p) => p.includes("assets-original/"));

beforeEach(async () => {
  h.zip = null;
  tell = vi.fn();
  stubLocalStorage();
  newBrowser();
  vi.stubGlobal("createImageBitmap", async () => ({ width: 4, height: 4, close() {} }));
  for (const level of ["warn", "info", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await saveLibraryMeta(META);
  for (const n of ["o1-scan.png", "o2-scan.png"]) await saveAssetFile("a", n, new Blob([n]));
  await saveOriginalFile("a", "o1-scan.jpg", new Blob(["as the camera made it"]));
});
afterEach(async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const saves: [string, () => Promise<Filesystem>][] = [
  ["a zip", async () => { expect(await flows().downloadProjectZip()).toBe(true); return h.zip!; }],
  ["a folder", async () => { const fs = new MemoryFilesystem(); await flows().writeToFolder(fs); return fs; }],
];

it.each(saves)("a library saved to %s and opened in another browser has the original, and the next save has it too", async (_name, save) => {
  const saved = await save();
  newBrowser();
  await createIngestFlows(replaceCtx({ author: () => asClientId("me") })).replaceProjectFrom(await loadLibrary(saved), saved);
  const meta = (await loadLibraryMeta())!;
  const [one, two] = meta.exhibits[0]!.objects;
  expect(await (await readOriginalBlob("a", one!.originalName!))!.text()).toBe("as the camera made it");
  expect(two!.originalName).toBeUndefined();
  const again = new MemoryFilesystem();
  await flows(meta).writeToFolder(again);
  expect(await paths(again)).toEqual(["a/assets-original/o1-scan.jpg"]);
});

it("no other copy has the original, unless the person asks for it", async () => {
  const f = flows();
  await f.download();
  expect(await paths(h.zip!)).toEqual([]);
  await f.depositBag();
  expect(await paths(h.zip!)).toEqual([]);
  await f.download({ originals: false });
  expect(await paths(h.zip!)).toEqual([]);
  expect(await paths((await f.previewTree()).fs)).toEqual([]);
  await f.download({ originals: true });
  expect(await paths(h.zip!)).toEqual(["a/assets-original/o1-scan.jpg"]);
});

describe("an original that cannot be read", () => {
  /** The store lists the file, and refuses to open it. */
  const lock = () => {
    type Dir = Awaited<ReturnType<Filesystem["root"]>>;
    const wrap = (dir: Dir): Dir => ({
      getDirectory: async (n, o) => wrap(await dir.getDirectory(n, o)), remove: (n) => dir.remove(n), entries: () => dir.entries(),
      getFile: async (n, o) => { if (n === "o1-scan.jpg") throw new DOMException("denied", "NotAllowedError"); return dir.getFile(n, o); },
    });
    stubStore({ root: async () => wrap(await disk.root()) });
  };

  it("does not stop the save: the person is told which photo, and the folder keeps its good one", async () => {
    const folder = new MemoryFilesystem();
    const f = flows();
    await f.writeToFolder(folder);
    expect(tell).not.toHaveBeenCalled();
    lock();
    expect((await f.writeToFolder(folder)).receipt).not.toBeNull(); // or every later autosave would copy all images
    expect(await paths(folder)).toEqual(["a/assets-original/o1-scan.jpg"]);
    expect(tell).toHaveBeenCalledTimes(1);
    expect(tell.mock.calls[0]![0]).toContain("scan.jpg");

    expect(await f.downloadProjectZip()).toBe(true);
    expect(await paths(h.zip!)).toEqual([]);
    expect(tell).toHaveBeenCalledTimes(2);
  });

  it("is told on the result screen of a shared copy that was to have it", async () => {
    const f = flows();
    lock();
    await f.download();
    expect(f.missingOriginals).toEqual([]);
    await f.download({ originals: true });
    expect(f.missingOriginals.map((m) => m.name)).toEqual(["o1-scan.jpg"]);
    expect(tell).not.toHaveBeenCalled();
  });
});

describe("a zip that the originals would make too large to open again", () => {
  const big = async (size: number) => {
    await saveOriginalFile("a", "o1-scan.jpg", new Blob(["x"]));
    const real = Object.getOwnPropertyDescriptor(Blob.prototype, "size")!;
    // Only the one-byte original is "large".
    vi.spyOn(Blob.prototype, "size", "get").mockImplementation(function (this: Blob) { const n = real.get!.call(this) as number; return n === 1 ? size : n; });
  };
  it.each([["OK: saved without them", true, []], ["Cancel: nothing is saved", false, null]] as const)("asks. %s", async (_n, answer, inZip) => {
    await big(SRC_MAX_BYTES);
    const confirm = vi.fn<(m: string) => boolean>(() => answer);
    vi.stubGlobal("window", { confirm });
    expect(await flows().downloadProjectZip()).toBe(answer);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0]![0]).toMatch(/without/);
    expect(h.zip && await paths(h.zip)).toEqual(inZip);
  });

  it("the size question counts the originals", async () => {
    await big(300 * 1024 * 1024);
    const confirm = vi.fn<(m: string) => boolean>(() => false);
    vi.stubGlobal("window", { confirm });
    expect(await flows().downloadProjectZip()).toBe(false);
    expect(confirm.mock.calls[0]![0]).toContain("300 MB");
    confirm.mockClear();
    expect(await flows().download()).not.toBeNull(); // a shared copy without them is small
    expect(confirm).not.toHaveBeenCalled();
  });
});
