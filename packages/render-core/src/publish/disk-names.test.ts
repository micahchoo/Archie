// A folder that an older Archie wrote can have names that are long, and that its disk takes. The save after an update must
// not lose such a file, or name one that is not there. The older Archie is `publishLibrary` with the stored names.
import { describe, expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import type { Filesystem, FsDirectory } from "../fs/seam.js";
import { objectsFromManifest } from "../iiif/manifest.js";
import type { AObject, Library } from "../model/model.js";
import { appendNew } from "../spine/log.js";
import type { AnnotationLog } from "../wadm/types.js";
import { asClientId, asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import { forDisk, nameForDisk } from "./disk-names.js";
import { loadLibrary, publishLibrary, type PublishOptions } from "./site.js";

const BASE = "https://x.example/";
const named = (id: string, length: number, ending: string) => `${id}-${"a".repeat(length - id.length - 1 - ending.length)}${ending}`;
/** A disk with names of 255 bytes. `behind`: what the writer puts behind a name until the file is complete. `on`: before each change. */
function disk(fs: Filesystem, behind = "", on: (change: string) => void = () => {}): Filesystem {
  const fits = (name: string) => { if (new TextEncoder().encode(name).length > 255) throw new Error("ENAMETOOLONG"); };
  const over = (dir: FsDirectory, at: string): FsDirectory => ({
    getDirectory: async (name, o) => { fits(name); return over(await dir.getDirectory(name, o), `${at}${name}/`); },
    getFile: async (name, o) => {
      fits(name);
      if (o?.create && !await dir.getFile(name).then(() => true, () => false)) on(`create ${at}${name}`);
      const f = await dir.getFile(name, o);
      return { readable: () => f.readable(), getFile: () => f.getFile(), size: () => f.size(), writable: async () => {
        fits(name + behind);
        const w = await f.writable();
        return { write: (d) => w.write(d), close: async () => { on(`fill ${at}${name}`); await w.close(); } };
      } };
    },
    remove: async (name) => { on(`remove ${at}${name}`); await dir.remove(name); },
    entries: () => dir.entries(),
  });
  return { root: async () => over(await fs.root(), "") };
}
async function textAt(fs: Filesystem, path: string): Promise<string | null> {
  const names = path.split("/"), last = names.pop()!;
  let dir = await fs.root();
  try { for (const n of names) dir = await dir.getDirectory(n); return new TextDecoder().decode(await (await dir.getFile(last)).readable()); } catch { return null; }
}
async function all(fs: Filesystem): Promise<string[]> {
  const found: string[] = [], walk = async (dir: FsDirectory, at: string): Promise<void> => { for await (const e of dir.entries()) if (e.kind === "file") found.push(at + e.name); else await walk(await dir.getDirectory(e.name), `${at}${e.name}/`); };
  await walk(await fs.root(), "");
  return found.sort();
}
const media = async (fs: Filesystem) => (await all(fs)).filter((p) => /\/assets|_files\//.test(p));

const library = (photo: number, film: number): Library => {
  const one = named("o1", photo, ".png"), two = named("o2", film, ".mp4");
  const objects: AObject[] = [
    { id: asObjectId("o1"), label: "One", source: `/assets/${one}`, thumbnail: `/assets-thumb/${one}`, originalName: named("o1", photo, ".jpg"), width: 1, height: 1 },
    { id: asObjectId("o2"), label: "Two", source: `/assets/${two}`, thumbnail: `/assets-thumb/${two}`, mediaType: "video", width: 4, height: 4 },
  ];
  return { id: asLibraryId("l"), title: "L", exhibits: [{ id: asExhibitId("a"), slug: "a", title: "A", objects }] };
};
const kindOf = (name: string) => name.slice(0, 2);
/** The store has each file under the name that the library has for it. */
// One pixel, so one tile is all of its tiles.
const store: PublishOptions = {
  baseUrl: BASE,
  getAsset: async (_, name) => new Blob([`picture ${kindOf(name)}`]), getThumbnail: async (_, name) => new Blob([`small ${kindOf(name)}`]), getOriginal: async (_, name) => new Blob([`first ${kindOf(name)}`]),
  tileObject: async (_, name, __, o) => (o.mediaType === "video" ? null : { descriptor: { kind: "dzi", width: 1, height: 1, tileSize: 254, overlap: 1, format: "jpg", filesPath: `${name}_files` }, tiles: new Map([["0/0_0.jpg", new Blob(["tile"])]]) }),
};
const older = (fs: Filesystem, lib: Library, log: AnnotationLog = [], more: PublishOptions = {}) => publishLibrary(fs, lib, () => log, { ...store, ...more });
const newer = (fs: Filesystem, lib: Library, log: AnnotationLog = [], more: PublishOptions = {}) => { const [l, o] = forDisk(lib, { ...store, ...more }); return publishLibrary(fs, l, () => log, o); };
const note = (log: AnnotationLog, value: string) => appendNew(log, { target: `${BASE}a/canvas/o1`, body: { type: "TextualBody", value }, lastEditor: asClientId("ada") }).log;

/** What the folder names, and what is there. */
async function expectWhole(fs: Filesystem): Promise<void> {
  const objects = objectsFromManifest(JSON.parse((await textAt(fs, "a/manifest.json"))!)), read = (url: string) => textAt(fs, url.slice(BASE.length));
  expect(await Promise.all(objects.map((o) => read(o.source)))).toEqual(["picture o1", "picture o2"]);
  expect(await Promise.all(objects.map((o) => read(o.thumbnail!)))).toEqual(["small o1", "small o2"]);
  expect(await textAt(fs, `a/assets-original/${objects[0]!.originalName}`)).toBe("first o1");
  expect(await read(`${(objects[0]!.tileSource as { filesPath: string }).filesPath}/0/0_0.jpg`)).toBe("tile");
}
/** Every place in a save where the page can die. */
async function killedEverywhere(lib: Library, before: (fs: Filesystem) => Promise<unknown>, more: PublishOptions, check: (fs: Filesystem) => Promise<void>): Promise<number> {
  for (let n = 0; ; n++) {
    const fs = new MemoryFilesystem();
    await before(disk(fs));
    let left = n, dead = false;
    const dies = disk(fs, "", () => { if (dead || left-- === 0) { dead = true; throw new Error("killed"); } });
    const done = await newer(dies, lib, note([], "new"), more).then(() => true, () => false);
    await check(fs);
    if (done && !dead) return n;
    await newer(disk(fs), lib, note([], "new"), more);
    await check(fs);
  }
}

/** Chrome's own ending while it writes. */
const CHROME = ".crswap";
describe("the longest names that an older Archie could write", () => {
  it.each([[241, 241], [248, 244]])("a photo of %i bytes and a film of %i keep them", async (photo, film) => {
    const fs = new MemoryFilesystem(), chrome = disk(fs, CHROME), lib = library(photo, film);
    await older(chrome, lib);
    const pictures = await media(fs);
    await newer(chrome, lib, note([], "x"));
    expect(await media(fs)).toEqual(pictures);
    await expectWhole(fs);
  });
  it("one byte more could not be written, and can be now", async () => {
    for (const lib of [library(249, 244), library(248, 245)]) {
      const fs = new MemoryFilesystem(), chrome = disk(fs, CHROME);
      await expect(older(chrome, lib)).rejects.toThrow("ENAMETOOLONG");
      await newer(chrome, lib);
      await expectWhole(fs);
    }
  });
  it.each<[string, PublishOptions]>([["a save", {}], ["an autosave", { leaveSame: true }]])("%s that dies at any write leaves a folder that names only what is there", async (_, more) => {
    const lib = library(248, 244);
    expect(await killedEverywhere(lib, (fs) => older(fs, lib), more, expectWhole)).toBeGreaterThan(10);
  });
  it("the older one, and then the newer one again, lose nothing and bring nothing twice", async () => {
    const fs = new MemoryFilesystem(), chrome = disk(fs, CHROME), lib = library(248, 244);
    await older(chrome, lib, note([], "one"));
    const pictures = await media(fs);
    await newer(chrome, lib, note([], "one"));
    for (const [save, text] of [[older, "two"], [newer, "three"]] as const) {
      const opened = await loadLibrary(fs);
      await save(chrome, opened.library, note(opened.logs.a!, text), { leaveSame: true });
      expect(await media(fs)).toEqual(pictures);
      await expectWhole(fs);
    }
    const { library: last, logs } = await loadLibrary(fs);
    expect(last.exhibits.map((e) => e.objects.length)).toEqual([2]);
    expect(logs.a!.map((v) => (v.body as { value: string }).value)).toEqual(["one", "two", "three"]);
  });
  it("an autosave writes no picture again", async () => {
    const fs = new MemoryFilesystem(), lib = library(248, 244), changes: string[] = [];
    await older(disk(fs), lib);
    await newer(disk(fs, "", (c) => changes.push(c)), lib, note([], "x"), { leaveSame: true });
    expect(changes.length).toBeGreaterThan(0);
    expect(changes.filter((c) => /\/assets|_files\//.test(c)).join()).toBe("");
  });
});

// Only a writer that puts nothing behind a name could make these. 249: with `_files` it is 255.
describe("a folder that has longer names all the same", () => {
  const lib = library(249, 251);
  it.each<[string, PublishOptions]>([["a save", {}], ["an autosave", { leaveSame: true }]])("%s writes the files under the new names, and never names one that is not there", async (_, more) => {
    const fs = new MemoryFilesystem();
    await older(disk(fs), lib);
    const old = await media(fs);
    await newer(disk(fs), lib, [], more);
    await expectWhole(fs);
    const [o1, o2] = objectsFromManifest(JSON.parse((await textAt(fs, "a/manifest.json"))!));
    expect([o1!.source, o2!.source]).toEqual(lib.exhibits[0]!.objects.map((o) => `${BASE}a/assets/${nameForDisk(o.source.slice("/assets/".length))}`));
    expect((await media(fs)).filter((p) => old.includes(p))).toEqual(old); // nobody deletes the old ones
    expect(await killedEverywhere(lib, (f) => older(f, lib), more, expectWhole)).toBeGreaterThan(10);
  });
  it("the older one opens it, and nothing is lost", async () => {
    const fs = new MemoryFilesystem();
    await older(disk(fs), lib);
    await newer(disk(fs), lib, note([], "one"));
    const files = await media(fs), opened = await loadLibrary(fs);
    await older(disk(fs), opened.library, note(opened.logs.a!, "two"), { leaveSame: true });
    await newer(disk(fs), (await loadLibrary(fs)).library, (await loadLibrary(fs)).logs.a!, { leaveSame: true });
    await expectWhole(fs);
    expect(await media(fs)).toEqual(files);
    expect((await loadLibrary(fs)).logs.a).toHaveLength(2);
  });
});
