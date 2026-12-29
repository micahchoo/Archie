// The files an author imported, before Archie turned them upright: a saved copy holds them, and opening it
// gives each object its own again.
import { describe, expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import { ZipFilesystem } from "../fs/zip.js";
import { ZipStreamFilesystem } from "../fs/zip-stream.js";
import { asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import type { AObject, Library } from "../model/model.js";
import type { Filesystem, FsDirectory } from "../fs/seam.js";
import { loadLibrary, publishLibrary, type PublishOptions } from "./site.js";

const photo = (id: string, originalName?: string): AObject => ({
  id: asObjectId(id), source: `/assets/${id}.png`, label: id, width: 4, height: 4, ...(originalName ? { originalName } : {}),
});
const library = (...objects: AObject[]): Library => ({ id: asLibraryId("lib"), exhibits: [{ id: asExhibitId("a"), slug: "a", title: "A", objects }] });
const reads: string[] = [];
const getOriginal = async (_slug: string, name: string): Promise<Blob | null> => { reads.push(name); return new Blob([`original ${name}`]); };
const save = (fs: Filesystem, lib: Library, over: PublishOptions = {}) =>
  publishLibrary(fs, lib, () => [], { baseUrl: "https://x.example/", getAsset: async (_s, name) => new Blob([`image ${name}`]), getOriginal, ...over });

const originalsIn = async (fs: Filesystem): Promise<Record<string, string>> => {
  const out: Record<string, string> = {};
  let dir: FsDirectory;
  try { dir = await (await (await fs.root()).getDirectory("a")).getDirectory("assets-original"); } catch { return out; }
  for await (const e of dir.entries()) out[e.name] = new TextDecoder().decode(await (await dir.getFile(e.name)).readable());
  return out;
};
const links = async (fs: Filesystem) => Object.fromEntries((await loadLibrary(fs)).library.exhibits[0]!.objects.map((o) => [o.id, o.originalName]));
const manifestText = async (fs: Filesystem) =>
  new TextDecoder().decode(await (await (await (await fs.root()).getDirectory("a")).getFile("manifest.json")).readable());

/** A file that opens, and then fails while it is read. */
class TornFile extends Blob {
  override get size() { return 9; }
  override stream(): ReturnType<Blob["stream"]> { return new ReadableStream({ start(c) { c.error(new DOMException("gone", "NotReadableError")); } }) as ReturnType<Blob["stream"]>; }
  override async arrayBuffer(): Promise<never> { throw new DOMException("gone", "NotReadableError"); }
}

describe("a saved copy", () => {
  it("gives each object its own original back, also when two differ only in their ending", async () => {
    const fs = new MemoryFilesystem();
    await save(fs, library(photo("o1", "scan.jpg"), photo("o2", "scan.heic"), photo("o3")));
    expect(await originalsIn(fs)).toEqual({ "scan.jpg": "original scan.jpg", "scan.heic": "original scan.heic" });
    expect(await links(fs)).toEqual({ o1: "scan.jpg", o2: "scan.heic", o3: undefined });
  });

  it("holds an original once when two objects use it", async () => {
    const chunks: Uint8Array[] = [];
    const zip = new ZipStreamFilesystem({ write: (c) => { chunks.push(c.slice()); }, close: () => {} });
    await save(zip, library(photo("o1", "one.jpg"), photo("o2", "one.jpg")));
    await zip.finish();
    const bytes = new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer());
    expect(new TextDecoder("latin1").decode(bytes).split("original one.jpg")).toHaveLength(2);
    expect(await links(ZipFilesystem.fromZip(bytes))).toEqual({ o1: "one.jpg", o2: "one.jpg" });
  });
});

describe("a copy for visitors", () => {
  it("has no original, whatever the caller gives, and takes away one that an earlier version put there", async () => {
    const fs = new MemoryFilesystem(), lib = library(photo("o1", "scan.tif"));
    await save(fs, lib);
    expect(await originalsIn(fs)).toEqual({ "scan.tif": "original scan.tif" });
    reads.length = 0;
    const { missingOriginals } = await save(fs, lib, { presentOnly: true });
    expect(reads).toEqual([]);
    expect(missingOriginals).toEqual([]);
    expect(await originalsIn(fs)).toEqual({});
    expect(await manifestText(fs)).not.toContain("scan.tif");
  });
});

describe("a copy without originals", () => {
  it("does not name them", async () => {
    const fs = new MemoryFilesystem();
    const plain = new MemoryFilesystem();
    const { getOriginal: _none, ...rest } = { getOriginal, baseUrl: "https://x.example/", getAsset: async () => new Blob(["i"]) };
    await publishLibrary(fs, library(photo("o1", "IMG_1.jpg")), () => [], rest);
    await publishLibrary(plain, library(photo("o1")), () => [], rest);
    expect(await manifestText(fs)).toBe(await manifestText(plain));
    expect(await links(fs)).toEqual({ o1: undefined });
  });

  it("opens with no link to a file that is not there, or that is not a plain name", async () => {
    const fs = new MemoryFilesystem();
    await save(fs, library(photo("o1", "one.jpg"), photo("o2", "two.jpg")));
    const dir = await (await fs.root()).getDirectory("a");
    await (await dir.getDirectory("assets-original")).remove("one.jpg");
    const w = await (await dir.getFile("manifest.json")).writable();
    await w.write((await manifestText(fs)).replace('"two.jpg"', '"../assets/o2.png"'));
    await w.close();
    expect(await links(fs)).toEqual({ o1: undefined, o2: undefined });
  });
});

describe("an original that cannot be read", () => {
  it.each([["is absent", null], ["fails while it is read", new TornFile()]])("%s: it is told, the rest is saved, and the good one in the folder stays", async (_n, bad) => {
    const fs = new MemoryFilesystem();
    await save(fs, library(photo("o1", "one.jpg")));
    const result = await save(fs, library(photo("o1", "one.jpg"), photo("o2", "two.jpg"), photo("o3", "three.jpg")), {
      getOriginal: async (slug, name) => (name === "three.jpg" ? getOriginal(slug, name) : bad),
    });
    expect(result.missingOriginals.map((m) => [m.objectId, m.name])).toEqual([["o1", "one.jpg"], ["o2", "two.jpg"]]);
    expect(await originalsIn(fs)).toEqual({ "one.jpg": "original one.jpg", "three.jpg": "original three.jpg" });
    expect(await links(fs)).toEqual({ o1: "one.jpg", o2: undefined, o3: "three.jpg" });
  });

  it("a folder that cannot store it still fails the save", async () => {
    const fs = new MemoryFilesystem();
    const root = await fs.root();
    const refusing: Filesystem = { root: async () => refuse(root) };
    const refuse = (dir: FsDirectory): FsDirectory => ({
      getDirectory: async (n, o) => refuse(await dir.getDirectory(n, o)), remove: (n) => dir.remove(n), entries: () => dir.entries(),
      getFile: async (n, o) => { if (o?.create && n === "one.jpg") throw new Error("disk full"); return dir.getFile(n, o); },
    });
    await expect(save(refusing, library(photo("o1", "one.jpg")))).rejects.toThrow("disk full");
  });
});

describe("a write that leaves unchanged images alone", () => {
  const only = (...reassets: string[]) => ({ incremental: { exhibits: new Set(["a"]), reassets: new Set(reassets) } });

  it("reads no original and keeps the links", async () => {
    const fs = new MemoryFilesystem();
    const lib = library(photo("o1", "one.jpg"));
    await save(fs, lib);
    reads.length = 0;
    await save(fs, lib, only());
    expect(reads).toEqual([]);
    expect(await links(fs)).toEqual({ o1: "one.jpg" });
  });

  it("copies only the new original when an image is added", async () => {
    const fs = new MemoryFilesystem();
    await save(fs, library(photo("o1", "one.jpg")));
    const written: string[] = [];
    const watch = (dir: FsDirectory): FsDirectory => ({
      getDirectory: async (n, o) => watch(await dir.getDirectory(n, o)), remove: (n) => dir.remove(n), entries: () => dir.entries(),
      getFile: async (n, o) => {
        const file = await dir.getFile(n, o);
        return { readable: () => file.readable(), getFile: () => file.getFile(), size: () => file.size(), writable: async () => { written.push(n); return file.writable(); } };
      },
    });
    await save({ root: async () => watch(await fs.root()) }, library(photo("o1", "one.jpg"), photo("o2", "two.jpg")), only("a"));
    expect(written.filter((n) => n.endsWith(".jpg"))).toEqual(["two.jpg"]);
    expect(await links(fs)).toEqual({ o1: "one.jpg", o2: "two.jpg" });
  });

  it("replaces one that was cut short", async () => {
    const fs = new MemoryFilesystem();
    await save(fs, library(photo("o1", "one.jpg")));
    const w = await (await (await (await (await fs.root()).getDirectory("a")).getDirectory("assets-original")).getFile("one.jpg")).writable();
    await w.write("orig");
    await w.close();
    await save(fs, library(photo("o1", "one.jpg")), only("a"));
    expect(await originalsIn(fs)).toEqual({ "one.jpg": "original one.jpg" });
  });
});

describe("a removed object", () => {
  it("takes its original out of the folder, unless another object uses it", async () => {
    const fs = new MemoryFilesystem();
    await save(fs, library(photo("o1", "one.jpg"), photo("o2", "shared.jpg"), photo("o3", "shared.jpg")));
    const removedObjects = [{ slug: "a", objId: "o1", assetName: "o1.png", originalName: "one.jpg" }, { slug: "a", objId: "o2", assetName: "o2.png", originalName: "shared.jpg" }];
    // The browser can no longer read it, so a prune would lose the last copy.
    await save(fs, library(photo("o3", "shared.jpg")), { removedObjects, getOriginal: async () => null });
    expect(await originalsIn(fs)).toEqual({ "shared.jpg": "original shared.jpg" });
  });
  it("that came back keeps its original", async () => {
    const fs = new MemoryFilesystem();
    await save(fs, library(photo("o1", "one.jpg")));
    const { originalName: _none, ...back } = photo("o1", "one.jpg");
    await save(fs, library(back), { removedObjects: [{ slug: "a", objId: "o1", originalName: "one.jpg" }] });
    expect(await originalsIn(fs)).toEqual({ "one.jpg": "original one.jpg" });
  });
  it("that stays with another picture loses its original, but not one that it still names", async () => {
    const fs = new MemoryFilesystem(), removedObjects = [{ slug: "a", objId: "o1", originalName: "one.jpg", replaced: true }];
    await save(fs, library(photo("o1", "one.jpg")));
    await save(fs, library(photo("o1", "one.jpg")), { removedObjects });
    expect(await originalsIn(fs)).toEqual({ "one.jpg": "original one.jpg" });
    const { originalName: _none, ...upright } = photo("o1", "one.jpg");
    await save(fs, library(upright), { removedObjects });
    expect(await originalsIn(fs)).toEqual({});
  });
});
