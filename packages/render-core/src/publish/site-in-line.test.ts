// A large photo that is cut holds a few hundred MB, so a publish must have only a few of them in work, however many the
// library has. "In work" lasts until the last tile is on the disk: tiles that wait for a slow disk fill the memory too.
import { describe, expect, it } from "vitest";
import { publishLibrary, type PublishOptions } from "./site.js";
import { collectFiles } from "./snapshot.js";
import { MemoryFilesystem } from "../fs/memory.js";
import type { Filesystem, FsDirectory } from "../fs/seam.js";
import { asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import type { Library } from "../model/model.js";

const EXHIBITS = 3, PER_EXHIBIT = 10;
const TILES = ["0/0_0.jpg", "1/0_0.jpg", "1/1_0.jpg"];
const library: Library = {
  id: asLibraryId("l"), title: "L",
  exhibits: Array.from({ length: EXHIBITS }, (_, e) => ({
    id: asExhibitId(`x${e}`), slug: `e${e}`, title: `E${e}`,
    objects: Array.from({ length: PER_EXHIBIT }, (_, i) => ({ id: asObjectId(`p${e}-${i}`), source: `/assets/p${e}-${i}.jpg`, label: "P", width: 6000, height: 4500 })),
  })),
};
const later = () => new Promise<void>((done) => setTimeout(done, 1));

/** A slow folder that says when each file is complete. */
function slowFolder(written: (path: string) => void): Filesystem {
  const inner = new MemoryFilesystem();
  const dir = (d: FsDirectory, at: string): FsDirectory => ({
    entries: () => d.entries(), remove: (name) => d.remove(name),
    getDirectory: async (name, o) => dir(await d.getDirectory(name, o), `${at}${name}/`),
    getFile: async (name, o) => {
      const file = await d.getFile(name, o);
      return {
        name, readable: () => file.readable(), getFile: () => file.getFile(), size: () => file.size(),
        writable: async () => {
          const w = await file.writable();
          // The files of a picture take turns in being slow, so writes that run together end in another order.
          return { write: (data) => w.write(data), close: async () => { for (let i = /0_0/.test(name) ? 4 : 1; i > 0; i--) await later(); await w.close(); written(at + name); } };
        },
      };
    },
  });
  return { root: async () => dir(await inner.root(), "") };
}

/** Publishes the library, and counts the pictures that are in work at one time. `cut` can fail, or leave a picture whole. */
async function publish(cut: (name: string) => "tiles" | "whole" = () => "tiles", lib = library) {
  const count = { cutting: 0, mostCut: 0, copying: 0, mostCopied: 0, begun: [] as string[] };
  const left = new Map<string, number>();
  const order: string[] = [];
  const fs = slowFolder((path) => {
    order.push(path);
    if (/\/assets\/[^/]+$/.test(path)) count.copying--;
    const picture = /\/(p[^/]+?)(?:\.jpg)?_files\//.exec(path)?.[1];
    if (picture === undefined) return;
    left.set(picture, left.get(picture)! - 1);
    if (left.get(picture) === 0) count.cutting--;
  });
  const tile = async (name: string) => {
    count.begun.push(name);
    count.mostCut = Math.max(count.mostCut, ++count.cutting);
    await later();
    try {
      if (cut(name) === "whole") { count.cutting--; return null; }
    } catch (e) { count.cutting--; throw e; }
    left.set(name.replace(".jpg", ""), TILES.length);
    return {
      descriptor: { kind: "dzi" as const, width: 6000, height: 4500, tileSize: 254, overlap: 1, format: "image/jpeg", filesPath: "x" },
      tiles: new Map(TILES.map((path) => [path, new Blob([name, path])])),
    };
  };
  const options: PublishOptions = {
    baseUrl: "https://a.example/",
    getAsset: async (_, name) => { count.mostCopied = Math.max(count.mostCopied, ++count.copying); return new Blob([name]); },
    tileObject: (_, name) => tile(name),
    tileRemote: (_, o) => tile(o.id),
  };
  const error = await publishLibrary(fs, lib, () => [], options).then(() => null, (e: Error) => e);
  return { ...count, error, fs, order };
}

describe("a publish has a few large pictures in work, not all", () => {
  it("holds three of 30 until their tiles are written, over all exhibits", async () => {
    const { error, mostCut, begun, fs } = await publish();
    expect(error).toBeNull();
    expect(begun).toHaveLength(30);
    expect(mostCut).toBe(3);
    expect(Object.keys(await collectFiles(await fs.root())).filter((p) => p.includes("_files/"))).toHaveLength(30 * TILES.length);
  });

  it("writes the last tile of each picture last, because an autosave looks at that one only", async () => {
    const { order } = await publish();
    for (const picture of library.exhibits.flatMap((e) => e.objects.map((o) => o.id))) {
      expect(order.filter((path) => path.includes(`${picture}.jpg_files/`)).at(-1)).toContain(TILES.at(-1));
    }
  });

  it("copies twelve files at one time", async () => {
    expect((await publish()).mostCopied).toBe(12);
  });

  it("goes on past a picture that gets no tiles", async () => {
    const { error, begun } = await publish((name) => (Number(name.at(-5)) % 2 ? "whole" : "tiles"));
    expect(error).toBeNull();
    expect(begun).toHaveLength(30);
  });

  it("holds three linked pictures as well", async () => {
    const linked: Library = { ...library, exhibits: library.exhibits.map((e) => ({ ...e, objects: e.objects.map((o) => ({ ...o, source: `https://iiif.example/${o.id}/info.json`, bakeTiles: true })) })) };
    const { error, mostCut, begun } = await publish(undefined, linked);
    expect(error).toBeNull();
    expect(begun).toHaveLength(30);
    expect(mostCut).toBe(3);
  });

  it("starts no other picture after one failed, and does not mark the copy as complete", async () => {
    let cuts = 0;
    const { error, begun, fs } = await publish(() => { if (++cuts === 10) throw new Error("the cut failed"); return "tiles"; });
    expect(error?.message).toBe("the cut failed");
    await new Promise((done) => setTimeout(done, 60)); // what was in work ends
    expect(begun.length).toBeLessThanOrEqual(12); // two others were in work
    expect(Object.keys(await collectFiles(await fs.root()))).not.toContain("archie.json");
  });
});
