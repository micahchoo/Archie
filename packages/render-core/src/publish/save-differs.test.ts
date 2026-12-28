// An autosave into a linked folder writes only the texts that the folder does not have already. The folder is the only
// witness: nothing is remembered between two saves. So each test changes the folder behind Archie's back, or stops a
// save, and then compares the whole tree with the one that a full write gives.
import { describe, expect, it } from "vitest";
import { OwnFiles } from "./own-files.js";
import { publishLibrary, type PublishOptions } from "./site.js";
import { collectFiles } from "./snapshot.js";
import { MemoryFilesystem } from "../fs/memory.js";
import { seedWritableFs } from "../fs/conformance.js";
import { readText } from "../fs/test-read.js";
import type { Filesystem, FsDirectory, FsFile } from "../fs/seam.js";
import { appendDelete, appendEdit, appendNew } from "../spine/log.js";
import type { AnnotationLog } from "../wadm/types.js";
import { asClientId, asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import type { AObject, Library } from "../model/model.js";

const me = asClientId("me"), LIST = "archie-files.json", JOURNAL = "archie-files-new.json";
const item = (k: number): AObject => ({ id: asObjectId(`o${k}`), source: `/assets/p${k}.jpg`, thumbnail: `/assets-thumb/p${k}.jpg`, label: `P${k}`, width: 160, height: 120 });
const page = (k: number) => `ex/canvas/o${k}/annotations.json`;
const words = (value: string) => ({ body: { type: "TextualBody" as const, value, format: "text/plain" }, lastEditor: me, modifiedAt: "2026-12-01T00:00:00.000Z" });

/** What the author has: items, and a note on each. */
class Work {
  constructor(public items: AObject[], public log: AnnotationLog, public title = "E") {}
  static of(n: number): Work {
    const work = new Work(Array.from({ length: n }, (_, k) => item(k)), []);
    for (let k = 0; k < n; k++) work.note(k, `note ${k}`);
    return work;
  }
  note(k: number, text: string) { this.log = appendNew(this.log, { target: `ex/canvas/o${k}`, ...words(text) }).log; }
  edit(at: number, text: string) { this.log = appendEdit(this.log, this.log[at]!.logicalId, words(text)).log; }
  get library(): Library { return { id: asLibraryId("lib"), title: "T", exhibits: [{ id: asExhibitId("ex"), slug: "ex", title: this.title, objects: this.items }] }; }
}
const media: PublishOptions = { baseUrl: "", getAsset: async (_, name) => new Blob([`full ${name}`]), getThumbnail: async () => new Blob(["small"]) };
const full = (fs: Filesystem, work: Work, more: PublishOptions = {}) => publishLibrary(fs, work.library, () => work.log, { ...media, ...more });
const autosave = (fs: Filesystem, work: Work, more: PublishOptions = {}, reassets: string[] = []) =>
  full(fs, work, { incremental: { exhibits: new Set(["ex"]), reassets: new Set(reassets) }, ...more });
const tree = async (fs: Filesystem) => collectFiles(await fs.root());
/** A list that a stop tore is made again from the tree, and then has one size twice for a picture. It means the same. */
const oneSizeOnce = async (fs: Filesystem) => {
  const all = await tree(fs), { files, ...list } = JSON.parse(await readText(fs, [LIST])) as { files: Record<string, number | number[]> };
  return { ...all, [LIST]: { ...list, files: Object.fromEntries(Object.entries(files).map(([path, sizes]) => [path, [...new Set([sizes].flat())]])) } };
};
const copyOf = async (fs: Filesystem): Promise<MemoryFilesystem> => {
  const copy = new MemoryFilesystem();
  const walk = async (from: FsDirectory, to: FsDirectory) => {
    for await (const { name, kind } of from.entries()) {
      if (kind === "directory") { await walk(await from.getDirectory(name), await to.getDirectory(name, { create: true })); continue; }
      const w = await (await to.getFile(name, { create: true })).writable();
      await w.write(await (await from.getFile(name)).readable());
      await w.close();
    }
  };
  await walk(await fs.root(), await copy.root());
  return copy;
};
const remove = async (fs: Filesystem, path: string) => {
  const names = path.split("/"), last = names.pop()!;
  let dir = await fs.root();
  for (const name of names) dir = await dir.getDirectory(name);
  await dir.remove(last);
};

/** The same folder, with something between it and Archie for each file. */
const through = (fs: Filesystem, change: (file: FsFile, path: string) => Partial<FsFile>): Filesystem => {
  const dir = (d: FsDirectory, at: string): FsDirectory => ({
    entries: () => d.entries(), remove: (name) => d.remove(name),
    getDirectory: async (name, o) => dir(await d.getDirectory(name, o), `${at}${name}/`),
    getFile: async (name, o) => {
      const file = await d.getFile(name, o);
      return { readable: () => file.readable(), getFile: () => file.getFile(), size: () => file.size(), writable: () => file.writable(), ...change(file, at + name) };
    },
  });
  return { root: async () => dir(await fs.root(), "") };
};
const counted = (fs: Filesystem) => {
  const writes: string[] = [];
  return { writes, fs: through(fs, (file, path) => ({ writable: async () => { writes.push(path); return file.writable(); } })) };
};
/** The `n`th write fails: nothing of it is there, or the first half. */
const stopsAt = (fs: Filesystem, n: number, half: boolean): Filesystem => {
  let count = 0;
  return through(fs, (file) => ({ writable: async () => {
    if (++count < n) return file.writable();
    if (!half) throw new Error("the drive is gone");
    const w = await file.writable();
    return {
      write: async (data) => { const all = await new Blob([data]).arrayBuffer(); await w.write(all.slice(0, all.byteLength >> 1)); },
      close: async () => { await w.close(); throw new Error("the drive is gone"); },
    };
  } }));
};

describe("an autosave into a linked folder", () => {
  it("writes only what differs: one note of forty", async () => {
    const disk = new MemoryFilesystem(), work = Work.of(40);
    await full(disk, work);
    work.edit(3, "changed");
    const { fs, writes } = counted(disk);
    await autosave(fs, work);
    const history = `ex/annotations/history/${work.log[3]!.logicalId}.json`;
    expect(new Set(writes)).toEqual(new Set([JOURNAL, history, page(3), "ex/manifest.json", "ex/index.html", "search.json", LIST, "archie.json"]));
    // The journal is written at the start, and once before each of the five files that get another size.
    expect(writes.length).toBeLessThanOrEqual(13);
    const fresh = new MemoryFilesystem();
    await full(fresh, work);
    expect(await tree(disk)).toEqual(await tree(fresh));
  });

  it("writes only its two lists when nothing differs", async () => {
    const disk = new MemoryFilesystem(), work = Work.of(4);
    await full(disk, work);
    const good = await tree(disk), { fs, writes } = counted(disk);
    await autosave(fs, work);
    expect(writes).toEqual([JOURNAL, LIST]);
    expect(await tree(disk)).toEqual(good);
  });

  it("repairs what changed in the folder since: other text of the same size, short, empty, and gone", async () => {
    const disk = new MemoryFilesystem(), work = Work.of(12);
    await full(disk, work);
    const good = await tree(disk), was = await readText(disk, page(5)), other = was.replace("note 5", "NOTE 5");
    expect(other).not.toBe(was);
    await seedWritableFs(disk, { [page(5)]: other, [page(6)]: "{}", [page(8)]: "", "ex/mine.txt": "mine", "ex/canvas/mine.txt": "mine" });
    await remove(disk, page(7));
    await remove(disk, "ex/canvas/o9");
    const twin = await copyOf(disk), result = await autosave(disk, work), asBefore = await full(twin, work);
    expect(await tree(disk)).toEqual({ ...good, "ex/mine.txt": { text: "mine" }, "ex/canvas/mine.txt": { text: "mine" } });
    expect(result.changed).toEqual([page(6)]);
    expect(result.changed).toEqual(asBefore.changed);
  });

  it("asks first whose file it is, also when a person's file has the same bytes", async () => {
    const disk = new MemoryFilesystem(), work = Work.of(4), later = Work.of(4);
    later.log = work.log;
    later.items = [...work.items, item(4)];
    later.note(4, "new");
    const elsewhere = new MemoryFilesystem();
    await full(elsewhere, later);
    await full(disk, work);
    const same = await readText(elsewhere, page(4));
    await seedWritableFs(disk, { [page(4)]: same });
    const twin = await copyOf(disk);
    const result = await autosave(disk, later, {}, ["ex"]), asBefore = await full(twin, later);
    expect(result.inTheWay).toEqual([page(4)]);
    expect(result).toEqual(asBefore);
    expect(await readText(disk, page(4))).toBe(same);
    expect(JSON.parse(await readText(disk, [LIST])).files).not.toHaveProperty([page(4)]);
    expect(await tree(disk)).toEqual(await tree(twin));
  });

  it("names a file that somebody changed, also when it was changed to just what comes now", async () => {
    const disk = new MemoryFilesystem(), elsewhere = new MemoryFilesystem(), work = Work.of(4);
    await full(disk, work);
    work.edit(3, "a longer text than before");
    await full(elsewhere, work);
    await seedWritableFs(disk, { [page(3)]: await readText(elsewhere, page(3)) });
    const twin = await copyOf(disk), result = await autosave(disk, work);
    expect(result.changed).toEqual([page(3)]);
    expect(result).toEqual(await full(twin, work));
    expect(await tree(disk)).toEqual(await tree(twin));
  });

  it.each([["nothing of the last file is there", false], ["half of the last file is there", true]])("that stops at any point is made good by the next one: %s", async (_, half) => {
    const before = new MemoryFilesystem(), work = Work.of(8);
    await full(before, work);
    work.edit(3, "changed");
    work.edit(4, "NOTE 4"); // the same size
    const { fs, writes } = counted(await copyOf(before));
    await autosave(fs, work);
    const whole = await copyOf(before);
    await full(whole, work);
    const want = await oneSizeOnce(whole);
    expect(writes.length).toBeGreaterThan(8);
    for (let n = 1; n <= writes.length; n++) {
      const disk = await copyOf(before);
      await expect(autosave(stopsAt(disk, n, half), work), `stop ${n}`).rejects.toThrow("the drive is gone");
      const twin = await copyOf(disk), asBefore = await full(twin, work);
      // An autosave reads the pictures from the manifest, so half a manifest needs a full write. It says so, as always.
      const isTorn = half && writes[n - 1] === "ex/manifest.json";
      if (isTorn) await expect(autosave(disk, work)).rejects.toThrow("failed to read ex/manifest.json");
      const result = await (isTorn ? full : autosave)(disk, work);
      expect(await oneSizeOnce(disk), `stop ${n}`).toEqual(want);
      expect(await oneSizeOnce(twin), `stop ${n}, then a full write`).toEqual(want);
      expect(result, `stop ${n}`).toEqual(asBefore);
    }
  });

  it("writes a file that it cannot read", async () => {
    const disk = new MemoryFilesystem(), work = Work.of(4);
    await full(disk, work);
    const good = await tree(disk), locked = () => Promise.reject(new DOMException("locked", "NotReadableError"));
    const opens = async () => Object.assign(new File([await readText(disk, page(2))], "x"), { arrayBuffer: locked });
    for (const broken of [{ getFile: locked }, { getFile: opens }]) {
      const { fs, writes } = counted(through(disk, (_, path) => (path === page(2) ? broken : {})));
      await autosave(fs, work);
      expect(writes).toContain(page(2));
      expect(writes).not.toContain(page(1));
      expect(await tree(disk)).toEqual(good);
    }
  });

  it("makes the same list and the same journal as a full write", async () => {
    const disk = new MemoryFilesystem(), work = Work.of(12);
    await full(disk, work);
    work.edit(3, "a longer text than before");
    work.edit(4, "NOTE 4");
    work.note(5, "one more");
    const journals: string[][] = [], twin = await copyOf(disk);
    for (const [at, save] of [[disk, autosave], [twin, full]] as const) {
      const seen: string[] = [];
      journals.push(seen);
      // The last journal of a save is there when the marker is written.
      await save(through(at, (file, path) => (path === "archie.json" ? { writable: async () => { seen.push(await readText(at, [JOURNAL])); return file.writable(); } } : {})), work);
    }
    expect(journals[0]).toHaveLength(1);
    expect(JSON.parse(journals[0]![0]!).files).toHaveProperty([page(3)]);
    expect(journals[0]).toEqual(journals[1]);
    expect(await readText(disk, [LIST])).toBe(await readText(twin, [LIST]));
    expect(await tree(disk)).not.toHaveProperty([JOURNAL]);
  });

  it("after a list of its own was lost, ends with the tree of a full write", async () => {
    const disk = new MemoryFilesystem(), work = Work.of(6);
    await full(disk, work);
    await remove(disk, LIST);
    work.edit(3, "changed");
    const twin = await copyOf(disk), result = await autosave(disk, work);
    expect(result).toEqual(await full(twin, work));
    expect(await tree(disk)).toEqual(await tree(twin));
  });

  it("writes all when it makes checksums, because it can only sum what it writes", async () => {
    const disk = new MemoryFilesystem(), work = Work.of(4);
    await full(disk, work);
    const { fixity } = await autosave(disk, work, { fixity: true });
    expect(fixity!.map((f) => f.path)).toEqual(expect.arrayContaining([page(0), page(3), "collection.json", "ex/manifest.json"]));
  });
});

it("a full write, which is the button Save and the first write of a session, writes every file again", async () => {
  const disk = new MemoryFilesystem(), work = Work.of(6);
  await full(disk, work);
  const { fs, writes } = counted(disk);
  await full(fs, work);
  expect(new Set(writes)).toEqual(new Set([...Object.keys(await tree(disk)), JOURNAL]));
});

describe("one file of the list", () => {
  const open = async (text: string) => {
    const disk = new MemoryFilesystem();
    await full(disk, Work.of(1));
    const save = await OwnFiles.open(disk, disk, { leavesSame: true });
    await seedWritableFs(save, { "note.txt": text });
    const { fs, writes } = counted(disk);
    await save.finish((JSON.parse(await readText(disk, ["archie.json"])) as { generation: string }).generation, false);
    return { disk, writes, own: await OwnFiles.open(fs, fs, { leavesSame: true }) };
  };
  it.each([["other", ["one", " and two"]], ["the same", ["old ", "text"]], ["the same first", ["old text", ""]], ["the same first, and more", ["old text", " and two"]]])("keeps each part of two writes in one save: %s text", async (_, parts) => {
    const { disk, own } = await open("old text");
    const w = await (await (await own.root()).getFile("note.txt", { create: true })).writable();
    for (const part of parts) await w.write(part);
    await w.close();
    expect(await readText(disk, ["note.txt"])).toBe(parts.join(""));
  });
  it("is written when a second write in one save goes back to other text", async () => {
    const { disk, own, writes } = await open("old text");
    await seedWritableFs(own, { "note.txt": "old text" });
    expect(writes).toEqual([]);
    await seedWritableFs(own, { "note.txt": "new text" });
    await seedWritableFs(own, { "note.txt": "old text" });
    expect(writes.filter((path) => path === "note.txt")).toHaveLength(2);
    expect(await readText(disk, ["note.txt"])).toBe("old text");
  });
  it("is written empty when nothing is written to it", async () => {
    const { disk, own } = await open("old text");
    await (await (await (await own.root()).getFile("note.txt", { create: true })).writable()).close();
    expect(await readText(disk, ["note.txt"])).toBe("");
  });
});

/** mulberry32: the same numbers for the same seed. */
const random = (seed: number) => () => {
  let t = (seed = (seed + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// Any order of edits and of accidents in the folder. The seed is in the name, so a failure can be run again.
describe.each([1, 2, 3, 4, 5, 6, 7, 8])("a random series of edits, seed %i", (seed) => {
  it("leaves the tree of a fresh full write after each autosave", async () => {
    const rng = random(seed), pick = (n: number) => Math.floor(rng() * n);
    const disk = new MemoryFilesystem(), work = Work.of(6), mine: Record<string, { text: string }> = {};
    await full(disk, work);
    let next = 6;
    for (let step = 0; step < 14; step++) {
      const did: string[] = [], removedObjects: NonNullable<PublishOptions["removedObjects"]> = [], reassets: string[] = [];
      for (let k = pick(3); k >= 0; k--) {
        const living = work.log.filter((r) => !work.log.some((l) => l.logicalId === r.logicalId && (l.deleted || l.version > r.version)));
        const what = pick(8), some = living[pick(living.length)], at = work.items[pick(work.items.length)]!;
        did.push(String(what));
        if (what === 0 && some) work.log = appendEdit(work.log, some.logicalId, words(`text ${pick(1000)}`)).log;
        if (what === 1 && some) work.log = appendDelete(work.log, some.logicalId, { lastEditor: me }).log;
        if (what === 2) work.log = appendNew(work.log, { target: `ex/canvas/${at.id}`, ...words(`new ${pick(1000)}`) }).log;
        if (what === 3) work.title = `Title ${pick(10)}`;
        if (what === 4) { work.items = [...work.items, item(next++)]; reassets.push("ex"); }
        if (what === 5 && work.items.length > 2) {
          work.items = work.items.filter((o) => o !== at);
          removedObjects.push({ slug: "ex", objId: at.id, assetName: at.source.split("/").pop()! });
        }
        if (what >= 6) { // somebody or something in the folder
          const texts = Object.entries(await tree(disk)).filter(([path]) => /^(?:ex\/|index|exhibits|collection|sitemap)/.test(path) && !path.includes("/assets") && !(path in mine) && path !== "ex/manifest.json");
          const [path, file] = texts[pick(texts.length)]!, text = "text" in file ? file.text : "";
          const damage = pick(4);
          if (damage === 0) await remove(disk, path);
          else if (damage === 3) { const own = `ex/canvas/mine-${step}.txt`; mine[own] = { text: "mine" }; await seedWritableFs(disk, { [own]: "mine" }); }
          else await seedWritableFs(disk, { [path]: damage === 1 ? text.replace(/[a-z]/g, "x") : text.slice(0, pick(text.length)) });
        }
      }
      await autosave(disk, work, { removedObjects }, reassets);
      const fresh = new MemoryFilesystem();
      await full(fresh, work);
      expect(await tree(disk), `step ${step}: ${did.join()}`).toEqual({ ...await tree(fresh), ...mine });
    }
  });
});
