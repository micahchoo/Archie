// Folder autosave leaves unchanged images alone, and still ends with the tree a full write would give.
// The binding store, the publish flows, the writer and the tree are real. Only the browser's own steps
// (stored bytes, decode, WebP encode, slice) and the folder picker are stubbed. `folder-autosave-prune`
// (e2e) covers the same path through App.svelte, which joins the two halves here.
import { createHash } from "node:crypto";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  AnnotationSession, MemoryFilesystem, asClientId, asExhibitId, asLibraryId, asObjectId, collectFiles, dziPyramid, encodeLinkRef,
  type AnnotationLog, type AObject, type Exhibit, type Filesystem, type FsDirectory, type Library,
} from "@render/core";

const h = vi.hoisted(() => ({
  /** Stored name → `name|width|height|img`, or absent. */
  store: {} as Record<string, string>,
  thumbs: {} as Record<string, string>,
  originals: {} as Record<string, string>,
  count: { reads: 0, decodes: 0, tileSets: 0 },
  decodeThrows: false,
  /** Runs once, at the start of the next read of the log. */
  duringWrite: null as null | (() => Promise<void> | void),
  picked: null as unknown,
  savedZip: null as null | Filesystem,
}));

vi.mock("./store.js", async (original) => ({
  ...(await original<typeof import("./store.js")>()),
  openExhibitStructureDirIfExists: async () => null,
  readAssetBlob: async (_slug: string, name: string) => { h.count.reads++; return h.store[name] ? new Blob([h.store[name]]) : null; },
  readOriginalBlob: async (_slug: string, name: string) => (h.originals[name] ? new Blob([h.originals[name]]) : null),
  readThumbBytes: async (_slug: string, name: string) => (h.thumbs[name] ? new Blob([h.thumbs[name]]) : null),
}));
vi.mock("./bake-async.js", async (original) => ({
  ...(await original<typeof import("./bake-async.js")>()),
  bakeDisplayMasterAsync: async (src: Blob, { maxDim }: { maxDim: number }) => {
    const [name, w, ht] = (await src.text()).split("|");
    const k = Math.min(1, maxDim / Math.max(Number(w), Number(ht)));
    return { blob: new Blob([`webp:${name}|${Number(w) * k}|${Number(ht) * k}|img`], { type: "image/webp" }) };
  },
}));
vi.mock("./dzi-slice-pool.js", async (original) => ({
  ...(await original<typeof import("./dzi-slice-pool.js")>()),
  sliceToDziAuto: async (_blob: Blob, width: number, height: number, filesPath: string) => {
    h.count.tileSets++;
    return {
      descriptor: { kind: "dzi", width, height, tileSize: 254, overlap: 1, format: "image/jpeg", filesPath },
      tiles: new Map(dziPyramid(width, height).levels.flatMap(({ level, cols, rows }) => Array.from({ length: cols * rows }, (_, i) => [`${level}/${i % cols}_${Math.floor(i / cols)}.jpg`, new Blob([`${level} of ${width}x${height}`])] as const))),
    };
  },
}));
vi.mock("./binding.js", async (original) => ({
  ...(await original<typeof import("./binding.js")>()),
  supportsStreamingZipSave: () => false,
  saveZipToDisk: async (fs: Filesystem, name: string) => { h.savedZip = fs; return { name }; },
  loadRecents: () => [], saveRecents: () => {}, saveLastBinding: () => {}, subscribeRecents: () => () => {},
}));
vi.mock("./folder-backend.js", () => ({
  placeIn: async (chosen: unknown) => chosen,
  folderSinkSupported: () => true,
  pickFolderBinding: async () => ({ fs: h.picked, name: "Docs", key: "k" }),
  reopenFolderBinding: async () => ({ fs: h.picked, name: "Docs", key: "k" }),
  forgetFolderBinding: async () => {},
}));

import { createBindingStore } from "./binding-store.svelte.js";
import { publishDeps } from "./fake-publish-deps.js";
import { writeMirrorToken } from "./mirror-stamp.js";
import { createPublishFlows } from "./publish-flows.svelte.js";
import { resetSaveQueueForTests } from "./save-queue.svelte.js";

const FULL = (images: number) => ({ reads: images, decodes: images, tileSets: images });
const NONE = FULL(0);

const plate = (n: string): AObject => {
  h.store[`${n}.jpg`] = `${n}|6000|4000|img`;
  h.thumbs[`${n}.jpg`] = `thumb of ${n}|400|300|img`;
  return { id: asObjectId(`o-${n}`), label: n, source: `/assets/${n}.jpg`, thumbnail: `/assets-thumb/${n}.jpg`, width: 6000, height: 4000 };
};
const exhibit = (slug: string, ...plates: string[]): Exhibit => ({ id: asExhibitId(`ex-${slug}`), slug, title: slug, objects: plates.map(plate) });

/** Wraps the folder: counts existence checks, and can refuse the write of one file. */
class WatchedFolder implements Filesystem {
  lookups = 0;
  /** The names of the files written since it was last emptied. */
  written: string[] = [];
  refuse: string | null = null;
  readonly inner = new MemoryFilesystem();
  async root(): Promise<FsDirectory> { return this.wrap(await this.inner.root()); }
  private wrap(dir: FsDirectory): FsDirectory {
    return {
      getDirectory: async (name, opts) => { if (!opts?.create) this.lookups++; return this.wrap(await dir.getDirectory(name, opts)); },
      getFile: async (name, opts) => {
        if (!opts?.create) this.lookups++;
        else if (name === this.refuse) throw new Error("disk full");
        const file = await dir.getFile(name, opts);
        return { readable: () => file.readable(), getFile: () => file.getFile(), size: () => file.size(), writable: async () => { this.written.push(name); return file.writable(); } };
      },
      remove: (name) => dir.remove(name),
      entries: () => dir.entries(),
    } as FsDirectory;
  }
}

async function tree(fs: Filesystem): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [path, content] of Object.entries(await collectFiles(await fs.root()))) {
    if (path !== ".archie-mirror.json") out[path] = createHash("sha256").update(JSON.stringify(content)).digest("hex");
  }
  return out;
}

/** A library saved once into a folder, so the next autosave may leave its images alone. */
async function savedFolder(exhibits: Exhibit[], opts: { logs?: Record<string, AnnotationLog> } = {}) {
  const lib: Library = { id: asLibraryId("lib"), title: "L", exhibits };
  const site = { base: "https://a.example/x/" };
  const logs = opts.logs ?? {};
  const start = () => {
    const flows = createPublishFlows(publishDeps(() => lib, {
      publishBase: () => site.base,
      loadAllLogs: async () => { const job = h.duringWrite; h.duringWrite = null; await job?.(); return logs; },
    }));
    const store = createBindingStore({
      flushExhibit: async () => {},
      writeToFolder: (fs, plan) => flows.writeToFolder(fs, plan),
      downloadProjectZip: flows.downloadProjectZip,
      replaceProjectFrom: async () => ({ missing: [] }),
      openFile: async () => {}, library: () => ({}) as never, zipName: () => "lib.archie.zip", confirmReplace: async () => true, confirmHalf: async () => false, tell: () => {},
    });
    return { flows, store };
  };
  const { flows, store } = start();
  const fs = new WatchedFolder();
  h.picked = fs;
  await store.saveProject();
  /** One autosave: what it cost. */
  const autosave = async () => {
    h.count = { reads: 0, decodes: 0, tileSets: 0 };
    await store.autosaveToFolder();
    return { ...h.count };
  };
  /** An edit that touches no image, then its autosave. */
  const editTitle = (title: string) => { exhibits[0]!.title = title; store.markExhibitDirty(exhibits[0]!.slug); return autosave(); };
  /** The folder must already hold what a full write would leave there. */
  const expectLikeFullWrite = async () => {
    const before = await tree(fs);
    await flows.writeToFolder(fs);
    expect(before).toEqual(await tree(fs));
  };
  const remove = async (slug: string, sub: string, name: string) =>
    (await (await (await fs.inner.root()).getDirectory(slug)).getDirectory(sub)).remove(name);
  /** Studio starts again: its first autosave, after an edit that touches no image. Only the folder remembers. */
  const restart = async (edit: (store: ReturnType<typeof createBindingStore>) => void = (s) => { exhibits[0]!.title += "!"; s.markExhibitDirty(exhibits[0]!.slug); }) => {
    const { store: next } = start();
    await next.openProjectFolder();
    edit(next);
    h.count = { reads: 0, decodes: 0, tileSets: 0 };
    fs.written = [];
    await next.autosaveToFolder();
    expect(next.dirty).toBe(false);
    return { ...h.count, pictures: fs.written.filter((n) => /\.jpg$/.test(n)), store: next };
  };
  return { lib, site, logs, flows, store, fs, autosave, editTitle, restart, expectLikeFullWrite, remove };
}

beforeEach(() => {
  resetSaveQueueForTests();
  Object.assign(h, { store: {}, thumbs: {}, originals: {}, decodeThrows: false, duringWrite: null });
  for (const m of ["warn", "info", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  vi.stubGlobal("createImageBitmap", async (b: Blob) => {
    h.count.decodes++;
    if (h.decodeThrows) throw new Error("out of memory");
    const [, w, ht, kind] = (await b.text()).split("|");
    if (kind !== "img") throw new DOMException("not an image", "InvalidStateError");
    return { width: Number(w), height: Number(ht), close() {} };
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("an edit that touches no image", () => {
  it("reads, decodes and tiles nothing, and the folder is what a full write gives", async () => {
    const w = await savedFolder([exhibit("a", "1", "2"), exhibit("b", "3")]);
    expect(await w.editTitle("New")).toEqual(NONE);
    await w.expectLikeFullWrite();
  });

  describe("another exhibit links to a note", () => {
    /** Exhibit `b` has a note that links to a note in exhibit `a`. */
    async function linked() {
      const a = new AnnotationSession(asClientId("me")), b = new AnnotationSession(asClientId("me"));
      const target = (slug: string, id: string) => ({ type: "SpecificResource" as const, source: `https://a.example/x/${slug}/canvas/${id}` });
      const cited = a.createNote({ target: target("a", "o-1") });
      const link = encodeLinkRef({ exhibitSlug: "a", noteLogicalId: cited });
      b.createNote({ target: target("b", "o-2"), body: [{ type: "TextualBody", value: `see [it](${link})`, purpose: "commenting" }] });
      const logs: Record<string, AnnotationLog> = { "ex-a": a.entries, "ex-b": b.entries };
      const w = await savedFolder([exhibit("a", "1"), exhibit("b", "2")], { logs });
      const linkIsLive = async () => JSON.stringify((await collectFiles(await w.fs.root()))["b/manifest.json"]).includes(cited);
      expect(await linkIsLive()).toBe(true);
      return { w, a, cited, linkIsLive };
    }

    it("the note is deleted: the folder is still what a full write gives", async () => {
      const { w, a, cited } = await linked();
      a.deleteNote(cited);
      w.logs["ex-a"] = a.entries;
      w.store.markExhibitDirty("a");
      expect(await w.autosave()).toEqual(NONE);
      await w.expectLikeFullWrite();
    });

    it("the note's exhibit is deleted: the link goes, though nobody edited the exhibit it is in", async () => {
      const { w, linkIsLive } = await linked();
      w.lib.exhibits.shift();
      delete w.logs["ex-a"];
      w.store.markExhibitRemoved("a");
      expect(await w.autosave()).toEqual(NONE);
      expect(await linkIsLive()).toBe(false);
      await w.expectLikeFullWrite();
    });
  });

  it("a removed object's file stays when another object uses it", async () => {
    const ex = exhibit("a", "1", "2");
    ex.objects.push({ ...ex.objects[0]!, id: asObjectId("o-twin") });
    const w = await savedFolder([ex]);
    ex.objects.shift();
    w.store.markObjectRemoved("a", "o-1", "1.jpg");
    await w.autosave();
    await w.expectLikeFullWrite();
  });
});

describe("original photos in the folder", () => {
  /** A plate that Archie turned upright, so its original is kept beside it. */
  const turned = (n: string): AObject => { h.originals[`${n}-original.jpg`] = `original ${n}`; return { ...plate(n), originalName: `${n}-original.jpg` }; };
  const exhibitOf = (...objects: AObject[]): Exhibit => ({ id: asExhibitId("ex-a"), slug: "a", title: "a", objects });
  const originals = async (w: Awaited<ReturnType<typeof savedFolder>>) => Object.keys(await tree(w.fs)).filter((p) => p.includes("assets-original/")).map((p) => p.split("/").pop());
  const writtenOriginals = (w: Awaited<ReturnType<typeof savedFolder>>) => w.fs.written.filter((n) => n.endsWith("-original.jpg"));

  it("an edit that touches no image writes none of them, and no more files than without them", async () => {
    const plain = await savedFolder([exhibitOf(plate("1"), plate("2"))]);
    const w = await savedFolder([exhibitOf(turned("1"), turned("2"))]);
    expect(writtenOriginals(w)).toHaveLength(2);
    plain.fs.written = []; w.fs.written = [];
    expect(await plain.editTitle("New")).toEqual(NONE);
    expect(await w.editTitle("New")).toEqual(NONE);
    expect(w.fs.written.sort()).toEqual(plain.fs.written.sort());
    await w.expectLikeFullWrite();
  });

  it("an added image writes only its own", async () => {
    const w = await savedFolder([exhibitOf(turned("1"), turned("2"))]);
    w.lib.exhibits[0]!.objects.push(turned("3"));
    w.store.markAssetsDirty("a");
    w.fs.written = [];
    await w.autosave();
    expect(writtenOriginals(w)).toEqual(["3-original.jpg"]);
    await w.expectLikeFullWrite();
  });

  it("a removed image takes its own with it", async () => {
    const w = await savedFolder([exhibitOf(turned("1"), turned("2"))]);
    w.lib.exhibits[0]!.objects.shift();
    w.store.markObjectRemoved("a", "o-1", "1.jpg", "1-original.jpg");
    await w.autosave();
    expect(await originals(w)).toEqual(["2-original.jpg"]);
    await w.expectLikeFullWrite();
  });

  it("a folder saved before saves had them gets them at the next Save", async () => {
    h.originals = {};
    const ex = exhibitOf(plate("1"));
    const w = await savedFolder([ex]);
    expect(await originals(w)).toEqual([]);
    ex.objects[0] = turned("1");
    await w.store.saveProject();
    expect(await originals(w)).toEqual(["1-original.jpg"]);
  });
});

describe("only the exhibit whose images changed is copied and tiled", () => {
  it("an added object", async () => {
    const w = await savedFolder([exhibit("a", "1", "2"), exhibit("b", "3")]);
    w.lib.exhibits[1]!.objects.push(plate("4"));
    w.store.markAssetsDirty("b");
    expect(await w.autosave()).toEqual({ reads: 2, decodes: 1, tileSets: 1 }); // it looks at both, and cuts the new one
    await w.expectLikeFullWrite();
  });

  it("an image replaced under the same name", async () => {
    const w = await savedFolder([exhibit("a", "1"), exhibit("b", "3")]);
    h.store["3.jpg"] = "3|7000|5000|img";
    w.store.markAssetsDirty("b");
    expect(await w.autosave()).toEqual(FULL(1));
    await w.expectLikeFullWrite();
  });

  it("an exhibit under a new slug", async () => {
    const w = await savedFolder([exhibit("a", "1"), exhibit("b", "3")]);
    w.lib.exhibits[1]!.slug = "b2";
    w.store.markExhibitRemoved("b");
    w.store.markExhibitDirty("b2");
    expect(await w.autosave()).toEqual(FULL(1));
    expect(Object.keys(await tree(w.fs)).filter((p) => p.startsWith("b/"))).toEqual([]);
    await w.expectLikeFullWrite();
  });

  it("a failed write tries the same images again, and no others", async () => {
    const w = await savedFolder([exhibit("a", "1", "2"), exhibit("b", "3")]);
    w.lib.exhibits[1]!.objects.push(plate("4"));
    w.store.markAssetsDirty("b");
    w.fs.refuse = "4.jpg";
    await w.autosave();
    expect(w.store.error).toContain("Try again");
    w.fs.refuse = null;
    expect(await w.autosave()).toEqual(FULL(2));
    await w.expectLikeFullWrite();
  });
});

describe("the first autosave after a start", () => {
  const isTile = (name: string) => /^\d+_\d+\.jpg$/.test(name);
  it("writes and cuts no picture that the folder has, and a Save after it writes all", async () => {
    const w = await savedFolder([exhibit("a", "1", "2"), exhibit("b", "3")]);
    const { decodes, tileSets, pictures, store } = await w.restart();
    expect({ decodes, tileSets, pictures }).toEqual({ decodes: 0, tileSets: 0, pictures: [] });
    await w.expectLikeFullWrite();
    h.count = { reads: 0, decodes: 0, tileSets: 0 };
    await store.saveProject();
    expect(h.count).toEqual(FULL(3));
  });

  it("writes and cuts only a picture that was added", async () => {
    const w = await savedFolder([exhibit("a", "1", "2"), exhibit("b", "3")]);
    const { decodes, pictures } = await w.restart((store) => { w.lib.exhibits[1]!.objects.push(plate("4")); store.markAssetsDirty("b"); });
    expect(decodes).toBe(1);
    expect(pictures.filter((n) => n === "4.jpg")).toHaveLength(2); // the picture and its small copy
    expect(new Set(pictures.filter((n) => !isTile(n)))).toEqual(new Set(["4.jpg"]));
    expect(pictures.some(isTile)).toBe(true);
    await w.expectLikeFullWrite();
  });

  it("writes a picture that another program deleted, with its tiles", async () => {
    const w = await savedFolder([exhibit("a", "1", "2")]);
    await w.remove("a", "assets", "1.jpg");
    const { decodes, pictures } = await w.restart();
    expect([decodes, pictures.filter((n) => !isTile(n))]).toEqual([1, ["1.jpg"]]);
    await w.expectLikeFullWrite();
  });

  it("gives the item of another exhibit its own picture and tiles at a path that a removed item had", async () => {
    const w = await savedFolder([exhibit("a", "1"), exhibit("b", "2")]);
    h.store["1.jpg"] = "9|6000|4001|img"; // the same size, another end
    w.lib.exhibits[0]!.objects = [{ ...w.lib.exhibits[1]!.objects[0]!, source: "/assets/1.jpg", thumbnail: "/assets-thumb/1.jpg" }];
    w.lib.exhibits[1]!.objects = [];
    const { decodes } = await w.restart((store) => { store.markAssetsDirty("a"); store.markExhibitDirty("b"); });
    expect(decodes).toBe(1);
    expect(JSON.stringify((await collectFiles(await w.fs.root()))["a/manifest.json"])).toContain("4001");
  });
});

describe("the next autosave is a full write when", () => {
  /** After `disturb`, one autosave writes every image and repairs the folder, and the one after is cheap. */
  const expectOneFullWrite = async (w: Awaited<ReturnType<typeof savedFolder>>, images = 2) => {
    expect((await w.editTitle("Second")).reads).toBe(images);
    await w.expectLikeFullWrite();
    // `expectLikeFullWrite` is itself a full write the store does not know of, so one more is due.
    await w.editTitle("Third");
    expect(await w.editTitle("Fourth")).toEqual(NONE);
  };

  it("the publish address changed", async () => {
    const w = await savedFolder([exhibit("a", "1"), exhibit("b", "3")]);
    w.site.base = "https://b.example/y/";
    await expectOneFullWrite(w);
  });

  it("a full write at a new address failed part-way, even if the address then went back", async () => {
    const w = await savedFolder([exhibit("a", "1"), exhibit("b", "3")]);
    w.site.base = "https://b.example/y/";
    w.fs.refuse = "sitemap.xml"; // every exhibit is already written at the new address by then
    await w.editTitle("First");
    w.fs.refuse = null;
    w.site.base = "https://a.example/x/";
    await expectOneFullWrite(w);
  });

  it("another tab saved to the folder", async () => {
    const w = await savedFolder([exhibit("a", "1"), exhibit("b", "3")]);
    const otherTab = createPublishFlows(publishDeps(() => ({ ...w.lib, title: "As that tab has it" }), { publishBase: () => w.site.base }));
    await otherTab.writeToFolder(w.fs);
    expect(await w.editTitle("Second")).toEqual(NONE);
    expect(w.store.error).toMatch(/changed outside Archie/); // its content is there, and its token is not yet
    await w.store.saveProject();
    await w.expectLikeFullWrite();
  });

  it("the last write had no bytes for an image", async () => {
    const ex = exhibit("a", "1", "2");
    const bytes = h.store["1.jpg"]!;
    delete h.store["1.jpg"];
    const w = await savedFolder([ex]);
    h.store["1.jpg"] = bytes;
    await expectOneFullWrite(w);
  });

  it("the last write could not decode an image to tile it", async () => {
    h.decodeThrows = true;
    const w = await savedFolder([exhibit("a", "1", "2")]);
    h.decodeThrows = false;
    await expectOneFullWrite(w);
  });

  for (const sub of ["assets", "assets-thumb"]) {
    it(`another program deleted a file from ${sub}: one edit notices, the next repairs`, async () => {
      const w = await savedFolder([exhibit("a", "1", "2")]);
      await w.remove("a", sub, "1.jpg");
      expect(await w.editTitle("First")).toEqual(NONE);
      await expectOneFullWrite(w);
    });
  }

  it("the author opens another folder while the first autosave of a session is writing to this one", async () => {
    const w = await savedFolder([exhibit("a", "1"), exhibit("b", "3")]);
    const other = new WatchedFolder();
    await createPublishFlows(publishDeps(() => w.lib, { publishBase: () => w.site.base })).writeToFolder(other);
    await writeMirrorToken(other, "an earlier session");
    await w.store.openProjectFolder(); // the same folder again: its next autosave is a first one
    let opening!: Promise<void>;
    h.duringWrite = () => { h.picked = other; opening = w.store.openProjectFolder(); }; // it waits for this write
    await w.editTitle("First");
    await opening;
    expect((await w.editTitle("Second")).reads).toBe(2);
    expect(w.store.stopped).toBeNull();
  });
});

it("a small image and an SVG are not failures", async () => {
  const w = await savedFolder([exhibit("a", "1")]);
  const small = plate("small"), drawing = { ...plate("drawing"), source: "/assets/drawing.svg" };
  h.store["small.jpg"] = "small|800|600|img";
  h.store["drawing.svg"] = "<svg/>";
  h.thumbs["drawing.svg"] = "t";
  w.lib.exhibits[0]!.objects.push(small, drawing);
  w.store.markAssetsDirty("a");
  await w.autosave();
  expect(await w.editTitle("New")).toEqual(NONE);
});

describe("Web quality chosen in Publish does not reach a save", () => {
  /** What a saved tree holds for exhibit `a`'s images: file name → content. */
  const masters = async (fs: Filesystem) => {
    const dir = await (await (await fs.root()).getDirectory("a")).getDirectory("assets");
    const out: Record<string, string> = {};
    for await (const { name } of dir.entries()) out[name] = new TextDecoder().decode(await (await dir.getFile(name)).readable());
    return out;
  };

  it("Save and autosave put the stored bytes in the folder, and the choice costs no rewrite", async () => {
    const w = await savedFolder([exhibit("a", "1")]);
    w.flows.setTier("web");
    await w.store.saveProject();
    expect(await masters(w.fs)).toEqual({ "1.jpg": h.store["1.jpg"] });
    expect(await w.editTitle("New")).toEqual(NONE);
  });

  it("Save puts the stored bytes in the zip", async () => {
    const w = await savedFolder([exhibit("a", "1")]);
    w.flows.setTier("web");
    expect(await w.flows.downloadProjectZip()).toBe(true);
    expect(await masters(h.savedZip!)).toEqual({ "1.jpg": h.store["1.jpg"] });
  });
});

it("Save writes every image", async () => {
  const w = await savedFolder([exhibit("a", "1", "2")]);
  h.count = { reads: 0, decodes: 0, tileSets: 0 };
  await w.store.saveProject();
  expect(h.count).toEqual(FULL(2));
});

it("the check for deleted files costs two file lookups per image, and grows with nothing else", async () => {
  const cost = async (images: number) => {
    const w = await savedFolder([exhibit("a", ...Array.from({ length: images }, (_, i) => String(i)))]);
    w.fs.lookups = 0;
    expect(await w.editTitle("New")).toEqual(NONE);
    return w.fs.lookups;
  };
  const [at20, at40] = [await cost(20), await cost(40)];
  expect((at40 - at20) / 20).toBe(4); // source and thumbnail: the directory, then the file
});

// A website holds no earlier versions (ADR-0028). In this folder it would take them out of the author's save, and the
// next save would put them all back, on the website.
it("a website does not go into the folder that the library saves to", async () => {
  const w = await savedFolder([exhibit("a", "1")]);
  const before = await tree(w.fs);
  const linked = createPublishFlows(publishDeps(() => w.lib, { isLinkedFolder: async (key) => key === "k" }));
  await expect(linked.localPublishFolder()).rejects.toThrow("“Docs” is the folder where Archie saves your library");
  expect(await tree(w.fs)).toEqual(before);
});
