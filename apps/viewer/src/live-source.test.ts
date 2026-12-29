// live-source.test.ts — Archie-cebf: the end-to-end LIVE (OPFS) source harness.
//
// The live path (`initLiveSource`) is reached ONLY through `navigator.storage.getDirectory()` —
// the OPFS-backed Studio working store — and nothing in this suite could stand that up, which is
// exactly why Archie-f34b (a live exhibit's cover 404'd against the published root) shipped
// unnoticed. This file closes the gap: a fake OPFS root (fake-opfs.ts — FSA-handle shape over a
// MemoryFilesystem) holds a minimal Studio working-store layout, `initLiveSource` reads it through
// the REAL loadWorkingLibrary → FsaFilesystem seam, projects it with the REAL publishLibrary, and
// `loadGallery` must hand back a live card whose tree-relative cover was rewritten to a loadable
// blob URL (Archie-f34b's fix — the assertion that goes red when that rewrite is reverted).
import { describe, it, expect, afterEach, vi } from "vitest";
import { MemoryFilesystem, WORKING_PROJECT, WORKING_IRI_BASE, appendNew, asClientId, collectFiles, writeAnnotations } from "@render/core";
import { fakeOpfs, fakeOpfsRoot } from "./fake-opfs.js";
import { createOpenLibrary } from "@render/reader/library";
import { HOME } from "./home-library.js";

const { initLiveSource, loadGallery, loadImageIndex, loadPublishedExhibit, isLiveSlug, openExhibitWasReplaced } = createOpenLibrary(HOME);

// Real-looking JPEG magic bytes — a non-zero byte length the blob-URL stub records, so the
// assertion proves the cover mints over the actual thumbnail bytes, not an empty Blob.
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer;

// The minimal Studio working-store layout loadWorkingLibrary consumes (apps/studio/src/store.ts
// is the writer; publish/working.ts owns the FORMAT): one exhibit, one imported asset with a
// baked thumbnail — enough for publishLibrary to derive a tree-relative cover
// (`{slug}/assets-thumb/{name}`) and copy both byte sets into the projected tree.
const WORKING_STORE = {
  [`${WORKING_PROJECT}/library.json`]: JSON.stringify({
    title: "Working copy",
    exhibits: [{
      id: "ex-live-1",
      slug: "mine",
      title: "Local exhibit",
      objects: [{
        id: "obj-1",
        source: "/assets/photo.jpg",
        label: "Photo",
        width: 2,
        height: 1,
        thumbnail: "/assets-thumb/photo.jpg",
      }],
    }],
  }),
  [`${WORKING_PROJECT}/exhibits/mine/assets/photo.jpg`]: JPEG,
  [`${WORKING_PROJECT}/exhibits/mine/assets-thumb/photo.jpg`]: JPEG,
};

describe("initLiveSource end to end over a faked OPFS (Archie-cebf)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("a live exhibit joins the hall AND its cover is loadable (a blob URL over real bytes)", async () => {
    vi.stubGlobal("navigator", { storage: { getDirectory: async () => fakeOpfsRoot(WORKING_STORE) } });
    // The hosted tree is absent — a live-only author before any publish: every hosted read 404s,
    // so the live projection carries the hall alone. loadGallery's marker gate fetches
    // `${PUBLISHED}/archie.json` BEFORE the hosted try/catch, so the stub must cover it too
    // (lenient-on-absent → null marker).
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    // Node has no createObjectURL — mint deterministic pseudo-URLs carrying the byte count
    // (live-thumbnails.test.ts stubs the same way for the rule-level test of treeAssetBlobUrl).
    const created: Array<{ url: string; size: number }> = [];
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = (b: Blob) => {
        const url = `blob:live/${created.length}`;
        created.push({ url, size: b.size });
        return url;
      };
      static revokeObjectURL = () => {};
    });
    // initLiveSource catch-alls every error into console.warn + `return false` (published.ts) —
    // a wrong fixture is otherwise indistinguishable from "no OPFS on this browser". The probe
    // must succeed loudly AND quietly: true, and not a single warning fired.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(await initLiveSource()).toBe(true);
    expect(warn).not.toHaveBeenCalled();

    const gallery = await loadGallery();
    const card = gallery.exhibits.find((e) => e.slug === "mine");
    expect(card, "the live exhibit joins the hall").toBeDefined();
    expect(card!.title).toBe("Local exhibit");
    // Archie-f34b: the tree-relative ref must never reach publishedAssetUrl — it is rewritten to
    // a blob URL over the in-memory tree before the card reaches the gallery.
    expect(card!.cover, "cover rewritten onto a blob URL").toMatch(/^blob:/);
    expect(created).toEqual([{ url: expect.stringMatching(/^blob:/), size: JPEG.byteLength }]);
  });
});

it("shows the notes of an opened website that are still at its address", async () => {
  const { log } = appendNew([], { target: "https://me.github.io/site/mine/canvas/obj-1", body: { type: "TextualBody", value: "A note from the website" }, lastEditor: asClientId("me") });
  const at = new MemoryFilesystem(), dir = await at.root();
  await writeAnnotations(dir, "working", log);
  const files = await collectFiles(dir);
  const stored = Object.fromEntries(Object.entries(files).map(([path, c]) => [`${WORKING_PROJECT}/exhibits/mine/annotations/${path}`, (c as { text: string }).text]));
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => fakeOpfsRoot({ ...WORKING_STORE, ...stored }) } });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  expect(await initLiveSource()).toBe(true);
  expect(JSON.stringify((await loadPublishedExhibit("mine")).annotationsByObject["obj-1"])).toContain("A note from the website");
  vi.unstubAllGlobals();
});

it("removes a formerly live exhibit when the working library becomes empty", async () => {
  let files = WORKING_STORE;
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => fakeOpfsRoot(files) } });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  try {
    expect(await initLiveSource()).toBe(true);
    expect(isLiveSlug("mine")).toBe(true);
    files = {} as typeof WORKING_STORE;
    expect(await initLiveSource()).toBe(false);
    expect(isLiveSlug("mine")).toBe(false);
    await expect(loadGallery()).rejects.toThrow();
  } finally { vi.unstubAllGlobals(); }
});

describe("the images of a live library stay on disk until an exhibit is opened", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const bytes = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer;
  /** The files of a library at `at`, with one exhibit of three images, one byte string each. */
  const library = (at: string, slug: string, tag: string): Record<string, string | ArrayBuffer> => ({
    [`${at}/library.json`]: JSON.stringify({
      title: tag,
      exhibits: [{
        id: `ex-${slug}`, slug, title: `${tag} exhibit`,
        objects: [1, 2, 3].map((n) => ({ id: `o${n}`, source: `/assets/${n}.jpg`, label: `Image ${n}`, width: 2, height: 1, thumbnail: `/assets-thumb/${n}.jpg` })),
      }],
    }),
    ...Object.fromEntries([1, 2, 3].flatMap((n) => [
      [`${at}/exhibits/${slug}/assets/${n}.jpg`, bytes(`${tag} ${n}`)],
      [`${at}/exhibits/${slug}/assets-thumb/${n}.jpg`, bytes(`${tag} thumb ${n}`)],
    ])),
  });
  const LIB_OLD = `${WORKING_PROJECT}/lib-old`;
  const pointTo = (store: string) => JSON.stringify({ idScheme: 3, store });

  /** The gallery is on the screen, over a library in its own directory. */
  async function galleryShown() {
    const { root, disk } = await fakeOpfs({ [`${WORKING_PROJECT}/id-scheme.json`]: pointTo("lib-old"), ...library(LIB_OLD, "mine", "old") });
    vi.stubGlobal("navigator", { storage: { getDirectory: async () => root } });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await initLiveSource()).toBe(true);
    const gallery = await loadGallery();
    expect(warn).not.toHaveBeenCalled();
    return { disk, gallery };
  }
  /** What each image of the exhibit holds. An image that the page cannot get gives its address. */
  const images = async (slug: string): Promise<string[]> => {
    const { objects } = await loadPublishedExhibit(slug);
    return Promise.all(objects.map(async (o) => o.source.startsWith("blob:") ? (await nodeFetch(o.source)).text() : o.source));
  };
  const nodeFetch = globalThis.fetch;
  const dead = (n: number, slug = "mine") => `${WORKING_IRI_BASE}${slug}/assets/${n}.jpg`;
  const masters = (reads: string[]) => reads.filter((p) => p.includes("/assets/"));

  it("All images shows each one, and reads none of them before it is on the screen", async () => {
    const { disk } = await galleryShown();
    disk.reads.length = 0;
    const index = (await loadImageIndex())!;
    expect(disk.reads).toEqual([]);
    expect(await Promise.all(index.images.map(async (i) => (await nodeFetch(i.thumbnail!)).text()))).toEqual(["old thumb 1", "old thumb 2", "old thumb 3"]);
  });

  it("the gallery reads no full-size image, and an exhibit reads its own once", async () => {
    const { disk } = await galleryShown();
    expect(masters(disk.reads)).toEqual([]);
    expect(await images("mine")).toEqual(["old 1", "old 2", "old 3"]);
    expect(masters(disk.reads).sort()).toEqual([1, 2, 3].map((n) => `${LIB_OLD}/exhibits/mine/assets/${n}.jpg`));
  });

  it("an exhibit reads at most one byte of a full-size image, and all of a thumbnail", async () => {
    const { disk } = await galleryShown();
    disk.bytes.clear();
    await loadPublishedExhibit("mine");
    for (const n of [1, 2, 3]) {
      expect(disk.bytes.get(`${LIB_OLD}/exhibits/mine/assets/${n}.jpg`), `image ${n}`).toBeLessThanOrEqual(1);
      // A copy, so that the grid stays whole when Studio removes the files.
      expect(disk.bytes.get(`${LIB_OLD}/exhibits/mine/assets-thumb/${n}.jpg`), `thumbnail ${n}`).toBe(`old thumb ${n}`.length);
    }
  });

  it("an image that was written again after the probe is shown", async () => {
    const { disk } = await galleryShown();
    await disk.write(`${LIB_OLD}/exhibits/mine/assets/2.jpg`, bytes("new 2"));
    expect(await images("mine")).toEqual(["old 1", "new 2", "old 3"]);
  });

  it("an image that was removed after the probe is the only one missing", async () => {
    const { disk } = await galleryShown();
    await disk.remove(`${LIB_OLD}/exhibits/mine/assets/2.jpg`);
    const [one, two, three] = await images("mine");
    expect([one, three]).toEqual(["old 1", "old 3"]);
    expect(two).not.toMatch(/^blob:/);
  });

  it("an image that can never be read is the only one missing", async () => {
    const { disk } = await galleryShown();
    const path = `${LIB_OLD}/exhibits/mine/assets/2.jpg`;
    let version = 1;
    disk.version = (p) => (p === path ? version++ : 0);
    expect(await images("mine")).toEqual(["old 1", dead(2), "old 3"]);
  });

  it("the covers on the screen stay good after an exhibit had to look again", async () => {
    const { disk, gallery } = await galleryShown();
    await disk.write(`${LIB_OLD}/exhibits/mine/assets/2.jpg`, bytes("new 2"));
    await loadPublishedExhibit("mine");
    expect(await (await nodeFetch(gallery.exhibits[0]!.cover!)).text()).toBe("old thumb 1");
  });

  it("a library that was replaced opens as the new one, when it has that exhibit", async () => {
    const { disk } = await galleryShown();
    for (const [path, body] of Object.entries(library(`${WORKING_PROJECT}/lib-new`, "mine", "new"))) await disk.write(path, body);
    await disk.write(`${WORKING_PROJECT}/id-scheme.json`, pointTo("lib-new"));
    for (const n of [1, 2, 3]) await disk.remove(`${LIB_OLD}/exhibits/mine/assets/${n}.jpg`);
    expect(await images("mine")).toEqual(["new 1", "new 2", "new 3"]);
  });

  it("an exhibit that left with its library still opens, without the images that are gone", async () => {
    const { disk } = await galleryShown();
    for (const [path, body] of Object.entries(library(`${WORKING_PROJECT}/lib-new`, "other", "new"))) await disk.write(path, body);
    await disk.write(`${WORKING_PROJECT}/id-scheme.json`, pointTo("lib-new"));
    for (const n of [1, 2]) await disk.remove(`${LIB_OLD}/exhibits/mine/assets/${n}.jpg`);
    expect(await images("mine")).toEqual([dead(1), dead(2), "old 3"]);
    expect(isLiveSlug("mine")).toBe(true); // the gallery on the screen still shows it
  });

  describe("the open exhibit, after Studio opened another library", () => {
    async function openedThenReplaced(slug: string) {
      const { disk } = await galleryShown();
      await loadPublishedExhibit("mine");
      for (const [path, body] of Object.entries(library(`${WORKING_PROJECT}/lib-new`, slug, "new"))) await disk.write(path, body);
      await disk.write(`${WORKING_PROJECT}/id-scheme.json`, pointTo("lib-new"));
      expect(openExhibitWasReplaced()).toBe(false); // nothing has looked yet
      expect(await initLiveSource()).toBe(true);
    }

    it("is known to be of the old library, until it is opened again", async () => {
      await openedThenReplaced("mine");
      expect(openExhibitWasReplaced()).toBe(true);
      expect(await images("mine")).toEqual(["new 1", "new 2", "new 3"]);
      expect(openExhibitWasReplaced()).toBe(false);
    });

    it("is known to be of the old library when the new one does not have it", async () => {
      await openedThenReplaced("other");
      expect(openExhibitWasReplaced()).toBe(true);
    });

    it("an edit in the same library does not count", async () => {
      const { disk } = await galleryShown();
      await loadPublishedExhibit("mine");
      await disk.write(`${LIB_OLD}/library.json`, library(LIB_OLD, "mine", "edited")[`${LIB_OLD}/library.json`]!);
      expect(await initLiveSource()).toBe(true);
      expect(openExhibitWasReplaced()).toBe(false);
    });

    it("an exhibit that found the new library while it opened is of the new one", async () => {
      const { disk } = await galleryShown();
      for (const [path, body] of Object.entries(library(`${WORKING_PROJECT}/lib-new`, "mine", "new"))) await disk.write(path, body);
      await disk.write(`${WORKING_PROJECT}/id-scheme.json`, pointTo("lib-new"));
      for (const n of [1, 2, 3]) await disk.remove(`${LIB_OLD}/exhibits/mine/assets/${n}.jpg`);
      await loadPublishedExhibit("mine");
      expect(await initLiveSource()).toBe(true);
      expect(openExhibitWasReplaced()).toBe(false);
    });
  });
});
