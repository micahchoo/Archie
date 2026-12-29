// A copy for other people does not say where a photo was taken, on any way out of Studio. The author's own
// saves keep it, byte for byte. The store, the flows, the writer and the photos are real, over memory.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryFilesystem, ZipFilesystem, collectFiles, orientationTransform, readExifOrientation, workingToLibrary, type FileContent, type Filesystem } from "@render/core";

const h = vi.hoisted(() => ({ out: null as null | Filesystem | Record<string, FileContent>, html: "", encodes: true, webp: "new pixels" as BlobPart }));
vi.mock("@render/core", async (original) => ({
  ...(await original<typeof import("@render/core")>()),
  publishToGitHub: async (files: Record<string, FileContent>) => { h.out = files; return { commitUrl: "c", pagesUrl: "p", pagesEnabled: true }; },
}));
vi.mock("./binding.js", async (original) => ({
  ...(await original<typeof import("./binding.js")>()),
  supportsStreamingZipSave: () => false,
  saveZipToDisk: async (fs: Filesystem, name: string) => { h.out = fs; return { name }; },
  saveBagZip: async (bytes: Uint8Array, name: string) => { h.out = ZipFilesystem.fromZip(bytes); return name; },
  downloadHtml: (html: string) => { h.html = html; },
}));
vi.mock("./folder-backend.js", async (original) => ({
  ...(await original<typeof import("./folder-backend.js")>()),
  pickFolderBinding: async () => ({ fs: (h.out = new MemoryFilesystem()), name: "site", key: "k" }),
}));
vi.mock("./bake-async.js", async (original) => ({
  ...(await original<typeof import("./bake-async.js")>()),
  bakeDisplayMasterAsync: async () => { if (!h.encodes) throw new Error("no canvas"); return { blob: new Blob([h.webp], { type: "image/webp" }), width: 48, height: 32 }; },
}));

import { publishDeps } from "./fake-publish-deps.js";
import { codedPicture, count, DRAWN, fixture, placeIn } from "./location/evidence.js";
import { forgetLibraryForTests } from "./open-library.js";
import { createPublishFlows } from "./publish-flows.svelte.js";
import { resetSaveQueueForTests } from "./save-queue.svelte.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore } from "./stub-store.js";
import { saveAssetFile, saveLibraryMeta, saveOriginalFile, saveThumbFile, type LibraryMeta } from "./store.js";

const META: LibraryMeta = {
  title: "L",
  exhibits: [{ id: "ex-a", slug: "a", title: "A", objects: [
    { id: "o1", source: "/assets/o1-phone.jpg", thumbnail: "/assets-thumb/o1-phone.jpg", label: "one", width: 48, height: 32 },
    { id: "o2", source: "/assets/o2-turned.png", label: "two", width: 48, height: 32, provenance: { exifOrientation: 6, transform: orientationTransform(6), originalName: "o2-phone.jpg" } },
    { id: "o3", source: "/assets/o3-film.mov", label: "three", mediaType: "video", duration: 1 },
  ] }],
};
const STORED = { "assets/o1.jpg": "phone.jpg", "assets-thumb/o1.jpg": "phone.jpg", "assets/o2.png": "geo.png", "assets/o3.mov": "geo.mov" };
const ORIGINAL = { "assets-original/o2.jpg": "phone.jpg" };

const flows = () => createPublishFlows(publishDeps(() => workingToLibrary(META)));
type Flows = ReturnType<typeof flows>;
/** The media of the tree that went out, without the exhibit's own folder. By the name that a copy for others has (ADR-0034);
 *  a working copy has the stored name. */
async function media(): Promise<Record<string, Uint8Array>> {
  const files = h.out && "root" in h.out ? await collectFiles(await (h.out as Filesystem).root()) : (h.out as Record<string, FileContent>);
  return Object.fromEntries(Object.entries(files).flatMap(([path, bytes]) => {
    const name = /(?:^|\/)a\/(assets(?:-thumb|-original)?\/.+)$/.exec(path)?.[1];
    return name ? [[name.replace(/\/(o\d)-\w+\./, "/$1."), Buffer.from((bytes as { bytes: Uint8Array }).bytes)]] : [];
  }));
}

beforeEach(async () => {
  h.out = null;
  h.encodes = true;
  h.webp = "new pixels";
  stubLocalStorage();
  resetSaveQueueForTests();
  forgetLibraryForTests();
  stubStore(new MemoryFilesystem());
  vi.stubGlobal("createImageBitmap", async () => ({ width: 48, height: 32, close() {} }));
  for (const level of ["warn", "info", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await saveLibraryMeta(META);
  await saveAssetFile("a", "o1-phone.jpg", new Blob([fixture("phone.jpg")]));
  await saveThumbFile("a", "o1-phone.jpg", new Blob([fixture("phone.jpg")]));
  await saveAssetFile("a", "o2-turned.png", new Blob([fixture("geo.png")]));
  await saveAssetFile("a", "o3-film.mov", new Blob([fixture("geo.mov")]));
  await saveOriginalFile("a", "o2-phone.jpg", new Blob([fixture("phone.jpg")]));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const target = { owner: "me", repo: "site", branch: "gh-pages", token: "t" };
const shared: [string, boolean, (f: Flows) => Promise<unknown>][] = [
  ["a working copy", false, (f) => f.download()],
  ["a working copy with the original photos", true, (f) => f.download({ originals: true })],
  ["a zip for visitors", false, (f) => f.downloadForVisitors()],
  ["a site in a folder", false, (f) => f.localPublishFolder()],
  ["a deposit copy", false, (f) => f.depositBag()],
  ["one .html file", false, async (f) => { await f.exportSelfContained(); h.out = ZipFilesystem.fromZip(Buffer.from(/library\+base64">([^<]+)</.exec(h.html)![1]!, "base64")); }],
  ["the desktop's publish", false, async (f) => { h.out = await f.projectSiteFs(); }],
  ["the token form's publish", false, (f) => f.publish(target)],
  ["the preview", false, async (f) => { h.out = (await f.previewTree()).fs; }],
];

it.each(shared)("%s does not say where a photo or video was taken", async (_name, originals, send) => {
  const f = flows();
  await send(f);
  const files = await media();
  expect(Object.keys(files).sort()).toEqual(Object.keys({ ...STORED, ...(originals ? ORIGINAL : {}) }).sort());
  for (const [path, name] of Object.entries({ ...STORED, ...(originals ? ORIGINAL : {}) })) {
    const before = fixture(name), after = files[path]!;
    expect([path, placeIn(before).length > 0, placeIn(after)]).toEqual([path, true, []]);
    expect(count(after, "Ada Example")).toBe(count(before, "Ada Example"));
  }
  const photo = files["assets/o1.jpg"]!;
  expect(codedPicture(photo)).toEqual(codedPicture(fixture("phone.jpg")));
  expect(readExifOrientation(Uint8Array.from(photo).buffer)).toBe(6);
  expect(f.placeDoubts).toEqual([]);
});

it.each(shared)("%s does not say whose camera it was", async (_name, originals, send) => {
  await saveAssetFile("a", "o1-phone.jpg", new Blob([fixture("owner.jpg")]));
  await saveAssetFile("a", "o3-film.mov", new Blob([fixture("owner.mp4")]));
  await saveOriginalFile("a", "o2-phone.jpg", new Blob([fixture("owner.jpg")]));
  const f = flows();
  await send(f);
  const files = await media();
  for (const path of ["assets/o1.jpg", "assets/o3.mov", ...(originals ? ["assets-original/o2.jpg"] : [])]) {
    expect([path, count(files[path]!, "SECRET"), count(files[path]!, "KEEP") > 0]).toEqual([path, 0, true]);
  }
  expect(f.placeDoubts).toEqual([]);
});

it.each<[string, (f: Flows) => Promise<unknown>]>([
  ["a zip", (f) => f.downloadProjectZip()],
  ["a folder", async (f) => { const fs = new MemoryFilesystem(); await f.writeToFolder(fs); h.out = fs; }],
])("the author's own save to %s holds every file byte for byte, also after a publish", async (_name, save) => {
  const f = flows();
  await f.download();
  await save(f);
  const files = await media();
  expect(Object.keys(files).sort()).toEqual(Object.keys({ ...STORED, ...ORIGINAL }).sort());
  for (const [path, name] of Object.entries({ ...STORED, ...ORIGINAL })) expect([path, fixture(name).equals(files[path]!)]).toEqual([path, true]);
});

describe("at Web quality", () => {
  it("an image that could not be converted goes out at full size, without its place", async () => {
    h.encodes = false;
    const f = flows();
    f.setTier("web");
    await f.localPublishFolder();
    const files = await media();
    expect(Object.keys(files)).toHaveLength(4);
    for (const bytes of Object.values(files)) expect(placeIn(bytes)).toEqual([]);
  });

  it.each([["smaller", "new pixels", true], ["no smaller", "x".repeat(1_000_000), false]])("a web view that cannot write WebP sends nothing with a place, also when its JPEG is %s", async (_, drawn, isNew) => {
    vi.stubGlobal("document", { createElement: () => ({ toBlob: (done: (b: Blob) => void) => done(new Blob([], { type: "image/png" })) }) });
    h.webp = drawn;
    const f = flows();
    f.setTier("web");
    await f.localPublishFolder();
    const files = await media();
    expect(Object.keys(files).sort()).toEqual(Object.keys(STORED).sort());
    for (const bytes of Object.values(files)) expect(placeIn(bytes)).toEqual([]);
    expect(Buffer.from(files["assets/o1.jpg"]!).toString() === drawn).toBe(isNew);
  });
});

describe("a file that Archie cannot clean", () => {
  beforeEach(() => saveAssetFile("a", "o1-phone.jpg", new Blob([fixture("phone.jpg").subarray(0, 300)])));

  it("does not stop the publish, and the author is told which one", async () => {
    const f = flows();
    await f.download();
    expect(Object.keys(await media())).toHaveLength(4);
    expect(f.placeDoubts).toEqual([{ exhibitSlug: "a", name: "o1-phone.jpg" }]);
  });

  it("is not mentioned when new pixels went out instead, or on a save", async () => {
    const f = flows();
    f.setTier("web");
    await f.localPublishFolder();
    expect(f.placeDoubts.map((d) => d.name)).not.toContain("o1-phone.jpg");
    await f.downloadProjectZip();
    expect(f.placeDoubts).toEqual([]);
  });
});

describe("a photo that Archie turned upright", () => {
  // As an import stored it before it kept the credits: only the original has them.
  beforeEach(async () => {
    await saveAssetFile("a", "o2-turned.png", new Blob([DRAWN.jpg]));
    await saveOriginalFile("a", "o2-phone.jpg", new Blob([fixture("owner.jpg")]));
    h.webp = DRAWN.webp;
  });
  const LINES = ["KEEP creator", "KEEP rights", "KEEP credit", "https://KEEP.example/licence", "KEEP caption", "2024:05:06 07:08:09"];

  it.each(shared.flatMap(([name, , send]) => (["archival", "web"] as const).map((tier) => [name, tier, send] as const)))("%s at quality %s says who made it, and nothing private", async (_name, tier, send) => {
    const f = flows();
    f.setTier(tier);
    await send(f);
    const files = Object.entries(await media()).filter(([path]) => /^assets\/o2\./.test(path));
    expect(files).toHaveLength(1);
    const [, photo] = files[0]!;
    expect(LINES.filter((line) => count(photo, line) === 0)).toEqual([]);
    expect(count(photo, "SECRET")).toBe(0);
    expect([1, null]).toContain(readExifOrientation(Uint8Array.from(photo).buffer));
    expect(f.placeDoubts).toEqual([]);
  });

  it("goes out without its credits when the original is gone", async () => {
    const meta = structuredClone(META);
    meta.exhibits[0]!.objects[1]!.provenance!.originalName = "gone.jpg";
    const f = createPublishFlows(publishDeps(() => workingToLibrary(meta)));
    await f.localPublishFolder();
    expect(DRAWN.jpg.equals((await media())["assets/o2.png"]!)).toBe(true);
  });

  it("stays as it is in the author's own save", async () => {
    await flows().downloadProjectZip();
    const files = await media();
    expect(DRAWN.jpg.equals(files["assets/o2.png"]!)).toBe(true);
    expect(fixture("owner.jpg").equals(files["assets-original/o2.jpg"]!)).toBe(true);
  });
});
