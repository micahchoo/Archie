// An autosave leaves the pictures and the tiles that the linked folder has already. It knows them by their size and their
// last 4 KB: a short look and not a proof. At a path that another item can have had, it compares all of the file. So each test damages the folder, or puts something else at a path, and compares
// the whole tree with the one that a full write gives. A Save looks at nothing and writes everything.
import { describe, expect, it } from "vitest";
import { publishLibrary, type PublishOptions } from "./site.js";
import { collectFiles } from "./snapshot.js";
import { MemoryFilesystem } from "../fs/memory.js";
import type { Filesystem, FsDirectory } from "../fs/seam.js";
import { asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import type { AObject, Library } from "../model/model.js";

/** `length` bytes that differ for each `seed`. None is 0. */
const bytes = (seed: number, length: number) => new Uint8Array(length).map((_, i) => 1 + (i * (7 + seed) + (i >> 8) * 13 + seed) % 250);
const store = new Map<string, Uint8Array>();
let cuts: string[] = [];
const SMALL = 40_000;
const item = (id: string, name = `${id}.jpg`, more: Partial<AObject> = {}): AObject => {
  const seed = [...name].reduce((sum, c) => sum + c.charCodeAt(0), 0);
  for (const [dir, length] of [["assets", SMALL], ["assets-thumb", 9_000], ["assets-original", 50_000]] as const) if (!store.has(`${dir}/${name}`)) store.set(`${dir}/${name}`, bytes(seed + length, length));
  return { id: asObjectId(id), label: id, source: `/assets/${name}`, thumbnail: `/assets-thumb/${name}`, originalName: name, width: 1000, height: 600, ...more };
};
const library = (objects: AObject[], slug = "e", title = "E"): Library => ({ id: asLibraryId("l"), title: "L", exhibits: [{ id: asExhibitId(`x-${slug}`), slug, title, objects }] });
const from = (dir: string) => async (_: string, name: string) => { const all = store.get(`${dir}/${name}`); return all ? new Blob([all.slice()]) : null; };
/** Pictures with "big" in their name have tiles: 1000 × 600 in pieces of 254, so ten levels, the last with 4 × 3. */
const media: PublishOptions = {
  baseUrl: "https://a.example/", getAsset: from("assets"), getThumbnail: from("assets-thumb"), getOriginal: from("assets-original"),
  tileObject: async (_, name, data) => {
    if (!name.includes("big")) return null;
    cuts.push(name);
    const mark = new Uint8Array(await new Blob([data]).arrayBuffer()).slice(100, 200), tiles = new Map<string, Blob>();
    for (let level = 0; level <= 10; level++) {
      const [w, h] = [1000, 600].map((n) => Math.ceil(Math.ceil(n / 2 ** (10 - level)) / 254));
      for (let c = 0; c < w!; c++) for (let r = 0; r < h!; r++) tiles.set(`${level}/${c}_${r}.jpg`, new Blob([mark, `${level}/${c}_${r}`]));
    }
    return { descriptor: { kind: "dzi", width: mark[0] === 9 ? 999 : 1000, height: 600, tileSize: 254, overlap: 1, format: "image/jpeg", filesPath: "x" }, tiles };
  },
};
const save = (fs: Filesystem, lib: Library, more: PublishOptions = {}) => publishLibrary(fs, lib, () => [], { ...media, ...more });
/** What Studio writes when nobody pressed Save, the first time after a start. */
const autosave = (fs: Filesystem, lib: Library, more: PublishOptions = {}) => { cuts = []; return save(fs, lib, { leaveSame: true, ...more }); };

const place = async (fs: Filesystem, path: string, create = false): Promise<[FsDirectory, string]> => {
  const names = path.split("/"), last = names.pop()!;
  let dir = await fs.root();
  for (const name of names) dir = await dir.getDirectory(name, { create });
  return [dir, last];
};
const read = async (fs: Filesystem, path: string) => { const [dir, name] = await place(fs, path); return new Uint8Array(await (await dir.getFile(name)).readable()); };
const put = async (fs: Filesystem, path: string, data: Uint8Array) => {
  const [dir, name] = await place(fs, path, true), w = await (await dir.getFile(name, { create: true })).writable();
  await w.write(data.slice().buffer);
  await w.close();
};
const remove = async (fs: Filesystem, path: string) => { const [dir, name] = await place(fs, path); await dir.remove(name); };
const tree = async (fs: Filesystem) => collectFiles(await fs.root());
const isPicture = (path: string) => /assets|_files\//.test(path);
/** The folder, with a list of what is written to it. `fails`: a path that cannot be read. `stopsAt`: from the write of
 *  this path on, nothing comes to the disk. */
const watched = (inner: Filesystem, { fails, stopsAt }: { fails?: string; stopsAt?: string } = {}) => {
  const written: string[] = [], read = { pictures: 0 };
  let isGone = false;
  const reach = (path: string) => { if (isGone ||= path === stopsAt) throw new Error("the drive is gone"); };
  const dir = (d: FsDirectory, at: string): FsDirectory => ({
    entries: () => d.entries(), remove: async (name) => { reach(""); await d.remove(name); },
    getDirectory: async (name, o) => dir(await d.getDirectory(name, o), `${at}${name}/`),
    getFile: async (name, o) => {
      const path = at + name;
      if (o?.create) reach("");
      const file = await d.getFile(name, o);
      return {
        readable: () => file.readable(), size: () => file.size(), writable: async () => { reach(path); written.push(path); return file.writable(); },
        getFile: async () => {
          const there = await file.getFile();
          const slice = there.slice.bind(there);
          if (isPicture(path)) Object.defineProperty(there, "slice", { value: (from = 0, to = there.size) => { read.pictures += Math.min(to, there.size) - from; return slice(from, to); } });
          if (path === fails) Object.defineProperty(there, "slice", { value: () => { throw new Error("cannot be read"); } });
          return there;
        },
      };
    },
  });
  return { written, read, pictures: () => written.filter(isPicture).sort(), fs: { root: async () => dir(await inner.root(), "") } as Filesystem };
};
/** The folder is what a full write of `lib` gives in an empty one. */
const expectLikeNew = async (fs: Filesystem, lib: Library, more: PublishOptions = {}, only: (path: string) => boolean = () => true) => {
  const fresh = new MemoryFilesystem(), part = async (of: Filesystem) => Object.fromEntries(Object.entries(await tree(of)).filter(([path]) => only(path)));
  await save(fresh, lib, more);
  expect(await part(fs)).toEqual(await part(fresh));
};
const saved = async (lib: Library) => { const disk = new MemoryFilesystem(); await save(disk, lib); return disk; };
const three = () => [item("a"), item("b"), item("big")];
const TILE = "e/big.jpg_files/10/1_1.jpg";

describe("an autosave, with nothing known of the folder", () => {
  it("leaves each picture, small copy, original and tile, and cuts none", async () => {
    const disk = await saved(library(three())), { fs, pictures, written } = watched(disk), lib = library(three(), "e", "Another title");
    await autosave(fs, lib);
    expect([pictures(), cuts]).toEqual([[], []]);
    expect(written).toContain("e/manifest.json");
    await expectLikeNew(disk, lib);
  });

  it("writes only an added picture", async () => {
    const disk = await saved(library(three())), { fs, pictures } = watched(disk), lib = library([...three(), item("big2")]);
    await autosave(fs, lib);
    expect(cuts).toEqual(["big2.jpg"]);
    expect(pictures().every((path) => path.includes("big2.jpg"))).toBe(true);
    await expectLikeNew(disk, lib);
  });

  it("two items with one file, and a hidden one, keep it", async () => {
    const objects = [item("big"), item("twin", "big.jpg"), item("b", "b.jpg", { hidden: true } as Partial<AObject>)], lib = library(objects);
    const disk = await saved(lib), { fs, pictures } = watched(disk);
    await autosave(fs, lib);
    expect([pictures(), cuts]).toEqual([[], []]);
    await expectLikeNew(disk, lib);
  });

  it("another address: the pictures and tiles stay, and each reference has the new address", async () => {
    const lib = library(three()), disk = await saved(lib), { fs, pictures } = watched(disk), there = { baseUrl: "https://b.example/x/" };
    await autosave(fs, lib, there);
    expect([pictures(), cuts]).toEqual([[], []]);
    await expectLikeNew(disk, lib, there);
  });
});

it("a Save writes every picture and every tile", async () => {
  const lib = library(three()), disk = await saved(lib), { fs, pictures } = watched(disk);
  await save(fs, lib);
  expect(pictures()).toEqual(Object.keys(await tree(disk)).filter(isPicture).sort());
});

describe("a file that is not whole comes back", () => {
  const ends = (all: Uint8Array, zeros: number) => { const part = all.slice(); part.fill(0, all.length - zeros); return part; };
  for (const [what, damaged] of Object.entries({
    gone: () => null, empty: () => new Uint8Array(0), "cut short": (all: Uint8Array) => all.slice(0, all.length >> 1),
    "all zeros": (all: Uint8Array) => ends(all, all.length), "the end is zeros": (all: Uint8Array) => ends(all, 512),
  } as Record<string, (all: Uint8Array) => Uint8Array | null>)) {
    it(what, async () => {
      const lib = library(three()), disk = await saved(lib), hurt = ["e/assets/a.jpg", "e/assets-thumb/a.jpg", "e/assets-original/a.jpg", "e/assets/big.jpg"];
      for (const path of hurt) { const bad = damaged(await read(disk, path)); await (bad ? put(disk, path, bad) : remove(disk, path)); }
      const { fs, pictures } = watched(disk);
      await autosave(fs, lib);
      expect(pictures().filter((path) => !path.includes("_files/"))).toEqual(hurt.sort());
      expect(cuts).toEqual(["big.jpg"]); // its picture was not whole, so its tiles are not trusted
      await expectLikeNew(disk, lib);
    });
  }

  it("a picture that cannot be read in the folder", async () => {
    const lib = library(three()), disk = await saved(lib), { fs, pictures } = watched(disk, { fails: "e/assets/a.jpg" });
    await autosave(fs, lib);
    expect(pictures()).toEqual(["e/assets/a.jpg"]);
  });

  it("one whose own end is zeros is written each time, because a drive that was pulled out leaves that too", async () => {
    store.set("assets/silent.wav", ends(bytes(3, SMALL), 5_000));
    const lib = library([item("s", "silent.wav")]), disk = await saved(lib), { fs, pictures } = watched(disk);
    await autosave(fs, lib);
    expect(pictures()).toEqual(["e/assets/silent.wav"]);
  });

  it("the folder of the tiles", async () => {
    const lib = library(three()), disk = await saved(lib);
    await remove(disk, "e/big.jpg_files");
    await autosave(disk, lib);
    expect(cuts).toEqual(["big.jpg"]);
    await expectLikeNew(disk, lib);
  });

  it("the last tile, with only zeros", async () => {
    const lib = library(three()), disk = await saved(lib), last = "e/big.jpg_files/10/3_2.jpg";
    await put(disk, last, new Uint8Array((await read(disk, last)).length));
    await autosave(disk, lib);
    expect(cuts).toEqual(["big.jpg"]);
    await expectLikeNew(disk, lib);
  });

  it("the tiles of a write that stopped among them: cut again, once", async () => {
    const lib = library(three()), disk = await saved(library([item("a"), item("b")]));
    await expect(save(watched(disk, { stopsAt: TILE }).fs, lib)).rejects.toThrow("the drive is gone");
    await autosave(disk, lib);
    expect(cuts).toEqual(["big.jpg"]);
    await autosave(disk, lib);
    expect(cuts).toEqual([]);
    await expectLikeNew(disk, lib);
  });
});

it("after a Save that stopped, the tiles are cut again, also when the manifest and the list have them", async () => {
  const lib = library(three()), disk = await saved(lib), good = await tree(disk);
  await expect(save(watched(disk, { stopsAt: TILE }).fs, lib)).rejects.toThrow("the drive is gone");
  await put(disk, TILE, new Uint8Array([1])); // what a drive that replaces nothing at once can have there
  await autosave(disk, lib);
  expect(cuts).toEqual(["big.jpg"]);
  expect(await tree(disk)).toEqual(good);
});

it("tiles that are not on the list are not trusted, also when the manifest has them", async () => {
  const lib = library(three()), disk = await saved(lib), LIST = "archie-files.json";
  const list = JSON.parse(new TextDecoder().decode(await read(disk, LIST)));
  await put(disk, LIST, new TextEncoder().encode(JSON.stringify({ ...list, tiles: {} })));
  const { inTheWay } = await autosave(disk, lib);
  expect(cuts).toEqual(["big.jpg"]);
  expect(inTheWay).toContain(TILE); // nothing says that Archie made it
});

for (const [what, zeros] of Object.entries({ "archie-files-new.json": /new/, "archie-files.json": /files\.json/, "both lists": /archie-files/ })) {
  it(`a Save that stopped, and a power cut that left only zeros in ${what}: the tiles are cut again`, async () => {
    const lib = library(three()), disk = await saved(lib);
    await expect(save(watched(disk, { stopsAt: TILE }).fs, lib)).rejects.toThrow("the drive is gone");
    for (const path of ["archie-files-new.json", "archie-files.json"]) if (zeros.test(path)) await put(disk, path, new Uint8Array((await read(disk, path)).length));
    await put(disk, "e/big.jpg_files/9/1_0.jpg", new Uint8Array(20));
    const { inTheWay } = await autosave(disk, lib);
    expect([inTheWay, cuts]).toEqual([[], ["big.jpg"]]);
    await expectLikeNew(disk, lib);
  });
}

describe("a file that Archie did not make is at the path of a tile", () => {
  const theirs = bytes(3, 777);
  for (const tile of ["10/1_1", "10/3_2", "9/0_0"]) it(`${tile}: it stays, and the reader has the whole picture until it is gone`, async () => {
    const path = `e/big.jpg_files/${tile}.jpg`, disk = await saved(library([item("a")])), lib = library(three());
    await put(disk, path, theirs);
    const shown = async () => JSON.parse(((await tree(disk))["e/manifest.json"] as { text: string }).text).items[2];
    for (const write of [autosave, autosave, save, autosave]) {
      expect((await write(disk, lib)).inTheWay).toEqual([path]);
      expect(await read(disk, path)).toEqual(theirs);
      expect(await shown()).not.toHaveProperty(["archie:tileSource"]);
      expect((await shown()).items[0].items[0].body.id).toBe("https://a.example/e/assets/big.jpg");
    }
    await remove(disk, path);
    await autosave(disk, lib);
    expect(cuts).toEqual(["big.jpg"]);
    await expectLikeNew(disk, lib);
    await autosave(disk, lib);
    expect(cuts).toEqual([]);
  });

  it("of a linked picture: the reader has the link", async () => {
    const source = "https://img.example/r.jpg", linked = library([{ id: asObjectId("r"), label: "r", source, width: 1000, height: 600, bakeTiles: true } as AObject]);
    const tileRemote: PublishOptions["tileRemote"] = async (slug, o) => media.tileObject!(slug, "big", new Blob([bytes(1, 300)]), o);
    const disk = await saved(library([item("a")])), path = "e/r_files/10/1_1.jpg";
    await put(disk, path, theirs);
    expect((await autosave(disk, linked, { tileRemote })).inTheWay).toEqual([path]);
    expect(await read(disk, path)).toEqual(theirs);
    const [canvas] = JSON.parse(((await tree(disk))["e/manifest.json"] as { text: string }).text).items;
    expect([canvas["archie:tileSource"], canvas.items[0].items[0].body.id]).toEqual([undefined, source]);
  });
});

describe("what the manifest in the folder says of the tiles", () => {
  const withTiles = async (disk: Filesystem, change: (text: string) => string) => {
    const text = new TextDecoder().decode(await read(disk, "e/manifest.json")), at = text.indexOf('"archie:tileSource"');
    await put(disk, "e/manifest.json", new TextEncoder().encode(text.slice(0, at) + change(text.slice(at))));
  };
  const number = (name: string, to: string) => (text: string) => text.replace(new RegExp(`("${name}":\\s*)\\d+`), `$1${to}`);
  const wrong: [string, string][] = [["width", "999"], ["height", "512"], ["width", "0.5"], ["width", "1e999"], ["width", "-1000"], ["tileSize", "300"], ["overlap", "-5"], ["overlap", "300"]];
  for (const [name, to] of wrong) it(`${name} ${to}: the tiles are cut again`, async () => {
    const lib = library(three()), disk = await saved(lib);
    await withTiles(disk, number(name, to));
    await autosave(disk, lib);
    expect(cuts).toEqual(["big.jpg"]);
    await expectLikeNew(disk, lib);
  });

  it("an item without a size, as an old library can have: its tiles stay, but not for a size that no picture has", async () => {
    const lib = library([item("big", "big.jpg", { width: undefined, height: undefined } as unknown as Partial<AObject>)]), disk = await saved(lib);
    await autosave(disk, lib);
    expect(cuts).toEqual([]);
    for (const to of ["0.5", "1e999", "-1"]) {
      await withTiles(disk, number("width", to));
      await autosave(disk, lib);
      expect(cuts).toEqual(["big.jpg"]);
      await expectLikeNew(disk, lib);
    }
  });
});

describe("something else is at the path of a picture", () => {
  it("a person's own file stays and is named", async () => {
    const disk = await saved(library([item("a")])), mine = store.get("assets/big.jpg")!; // also when it has the same bytes
    await put(disk, "e/assets/big.jpg", mine.slice());
    const lib = library(three()), { fs, written } = watched(disk);
    for (let n = 0; n < 2; n++) expect((await autosave(fs, lib)).inTheWay).toEqual(["e/assets/big.jpg"]);
    expect(written).not.toContain("e/assets/big.jpg");
    expect(JSON.parse(((await tree(disk))["archie-files.json"] as { text: string }).text).files).not.toHaveProperty(["e/assets/big.jpg"]);
  });

  it("a file that the person changed is written again and named", async () => {
    const lib = library(three()), disk = await saved(lib);
    await put(disk, "e/assets/a.jpg", bytes(5, 1234));
    expect((await autosave(disk, lib)).changed).toEqual(["e/assets/a.jpg"]);
    await expectLikeNew(disk, lib);
  });

  it("another picture under the same name, with the same size", async () => {
    const lib = library(three()), disk = await saved(lib), was = store.get("assets/big.jpg")!;
    store.set("assets/big.jpg", bytes(77, SMALL));
    await autosave(disk, lib);
    expect(cuts).toEqual(["big.jpg"]);
    await expectLikeNew(disk, lib);
    store.set("assets/big.jpg", was);
  });

  // A move, a new address and a join can give an item the path of one that is gone.
  it("the file of a removed item, with the same size and another end, is replaced, and so are its tiles", async () => {
    const disk = await saved(library([item("a"), item("old", "big.jpg")])), was = store.get("assets/big.jpg")!;
    store.set("assets/big.jpg", bytes(99, SMALL));
    const lib = library([item("a"), item("new", "big.jpg")]);
    await autosave(disk, lib);
    expect(cuts).toEqual(["big.jpg"]);
    await expectLikeNew(disk, lib, {}, isPicture); // the page of the old item is there: nobody said that it is gone
    store.set("assets/big.jpg", was);
  });

  // Nothing in the last 4 KB tells the two apart, so only the manifest in the folder says that it can be another picture.
  const sameEnd = (path: string) => { const other = store.get(path)!.slice(); other.fill(9, 0, 300); return other; };
  const FILES = ["assets/a.jpg", "assets-original/a.jpg", "assets-thumb/a.jpg"], OF_A = FILES.map((path) => `e/${path}`).sort();
  const withOthers = async (run: () => Promise<void>) => {
    const was = FILES.map((path) => [path, store.get(path)!] as const);
    for (const path of FILES) store.set(path, sameEnd(path));
    try { await run(); } finally { for (const [path, all] of was) store.set(path, all); }
  };
  it("the files of another item, with the same size and end, are replaced", async () => {
    const disk = await saved(library([item("old", "a.jpg"), item("b")]));
    await withOthers(async () => {
      const lib = library([item("new", "a.jpg"), item("b")]), { fs, pictures } = watched(disk);
      await autosave(fs, lib);
      expect(pictures()).toEqual(OF_A);
      await expectLikeNew(disk, lib, {}, isPicture);
    });
  });
  for (const [what, manifest] of [["gone", null], ["torn", '{ "items": ['], ["without the item", '{ "items": [] }']] as const) it(`the manifest is ${what}: nobody knows whose the files are, so all of each is compared`, async () => {
    const disk = await saved(library([item("a"), item("b")]));
    await (manifest === null ? remove(disk, "e/manifest.json") : put(disk, "e/manifest.json", new TextEncoder().encode(manifest)));
    await withOthers(async () => {
      const lib = library([item("a"), item("b")]), { fs, pictures } = watched(disk);
      await autosave(fs, lib);
      expect(pictures()).toEqual(OF_A);
      await expectLikeNew(disk, lib);
    });
  });
  it("an ordinary autosave reads 4 KB of each picture, and all of one only when it can be another item's", async () => {
    const ids = Array.from({ length: 100 }, (_, i) => `p${i}`), disk = await saved(library(ids.map((id) => item(id))));
    const readFor = async (objects: AObject[]) => { const { fs, read } = watched(disk); await autosave(fs, library(objects)); return read.pictures; };
    expect(await readFor(ids.map((id) => item(id)))).toBe(300 * 4096);
    const [first, ...rest] = ids;
    expect(await readFor([item("new", `${first}.jpg`), ...rest.map((id) => item(id))])).toBe(300 * 4096 + SMALL + 9_000 + 50_000);
  });

  it("the tiles of a removed item never stay for another one, also when the picture cannot be told apart", async () => {
    const disk = await saved(library([item("a"), item("old", "big.jpg")])), was = store.get("assets/big.jpg")!;
    const other = was.slice(); other.fill(9, 0, 300); // the same size and end
    store.set("assets/big.jpg", other);
    await autosave(disk, library([item("a"), item("new", "big.jpg")]));
    expect(cuts).toEqual(["big.jpg"]);
    expect((await read(disk, TILE))[0]).toBe(9);
    store.set("assets/big.jpg", was);
  });

  it("two items with one file, and another picture there: both show the new one", async () => {
    const lib = library([item("big"), item("twin", "big.jpg")]), disk = await saved(lib), was = store.get("assets/big.jpg")!;
    const other = bytes(55, SMALL); other.fill(9, 0, 300);
    store.set("assets/big.jpg", other);
    let first: () => void = () => {};
    const isWritten = new Promise<void>((done) => { first = done; });
    // The second item comes when the file of the first is in the folder, and its tiles are not.
    await autosave(disk, lib, {
      getAsset: async (slug, name, o) => { if (o.id === "twin") await isWritten; return from("assets")(slug, name); },
      tileObject: async (...of) => { first(); await new Promise((done) => setTimeout(done, 20)); return media.tileObject!(...of); },
    });
    const { items } = JSON.parse(((await tree(disk))["e/manifest.json"] as { text: string }).text);
    expect(items.map((canvas: Record<string, { width: number }>) => canvas["archie:tileSource"]!.width)).toEqual([999, 999]);
    await expectLikeNew(disk, lib);
    store.set("assets/big.jpg", was);
  });

  it("a file of the same name in another exhibit says nothing", async () => {
    const disk = await saved(library(three(), "e")), { fs, pictures } = watched(disk), other = library([item("big")], "f");
    const lib = { ...other, exhibits: [...library(three(), "e").exhibits, ...other.exhibits] };
    await autosave(fs, lib);
    expect(cuts).toEqual(["big.jpg"]);
    expect(pictures().every((path) => path.startsWith("f/"))).toBe(true);
    await expectLikeNew(disk, lib);
  });

  it("an item that got another picture and then its old one back has the tiles of the one it shows", async () => {
    const before = library([item("big")]), turned = library([item("big", "big-turned.jpg")]), disk = await saved(before);
    await autosave(disk, turned);
    expect(cuts).toEqual(["big-turned.jpg"]);
    await autosave(disk, before); // the first file is still in the folder, and the manifest has the tiles of the other
    expect(cuts).toEqual(["big.jpg"]);
    const manifest = JSON.parse(((await tree(disk))["e/manifest.json"] as { text: string }).text);
    expect(manifest.items[0]["archie:tileSource"].filesPath).toBe("https://a.example/e/big.jpg_files");
  });
});

describe("a save that stopped, and left a half-written file of Archie's own", () => {
  const NEW = "archie-files-new.json", halves: Record<string, (all: Uint8Array) => Uint8Array> = { empty: () => new Uint8Array(0), half: (all) => all.slice(0, all.length >> 1), zeros: (all) => new Uint8Array(all.length) };
  const tear = async (disk: Filesystem, path: string, how: string) => put(disk, path, halves[how]!(await read(disk, path)));
  const stopped = async (disk: Filesystem, lib: Library, stopsAt: string) => expect(save(watched(disk, { stopsAt }).fs, lib)).rejects.toThrow("the drive is gone");

  for (const how of Object.keys(halves)) for (const [torn, stopsAt] of [[NEW, "e/assets/a.jpg"], ["archie.json", "archie.json"]] as const) {
    it(`${torn}, ${how}: a person's file that has the name of a picture, a small copy or an original stays`, async () => {
      const disk = await saved(library([item("a")])), lib = library(three()), mine = ["e/assets-original/b.jpg", "e/assets-thumb/b.jpg", "e/assets/b.jpg"];
      for (const path of mine) await put(disk, path, bytes(3, 777));
      expect((await save(disk, lib)).inTheWay.sort()).toEqual(mine);
      await stopped(disk, lib, stopsAt);
      await tear(disk, torn, how);
      for (const write of [autosave, save]) {
        expect((await write(disk, lib)).inTheWay.sort()).toEqual(mine);
        for (const path of mine) expect(await read(disk, path)).toEqual(bytes(3, 777));
      }
    });
  }

  it("after a stop at any file, with the second list torn, the save is completed and no file of Archie's is in the way", async () => {
    const before = library([item("a")]), lib = { ...library(three()), exhibits: [...library(three()).exhibits, ...library([item("c")], "f").exhibits] };
    const all = await saved(before); await save(all, lib);
    const bad: string[] = [];
    for (const stopsAt of Object.keys(await tree(all))) for (const how of Object.keys(halves)) {
      const disk = await saved(before);
      await stopped(disk, lib, stopsAt);
      const hasList = await read(disk, NEW).then(() => true, () => false);
      if (hasList) await tear(disk, NEW, how);
      const { inTheWay } = await autosave(disk, lib);
      if (inTheWay.length > 0) bad.push(`${stopsAt} ${how}: ${inTheWay.join(" ")}`);
    }
    expect(bad).toEqual([]);
  });
});
