// Which stored media may go when the author asks for space. Real store modules over a store in memory.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryFilesystem, type Filesystem, type FsDirectory } from "@render/core";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore, watchedFs } from "./stub-store.js";

const desktop = vi.hoisted(() => ({ is: false }));
vi.mock("./tauri-fs.js", async (original) => ({ ...(await original<typeof import("./tauri-fs.js")>()), isTauri: () => desktop.is, defaultLibraryRoot: async () => "/library", makeTauriFilesystem: async () => fs }));

const item = (id: string, more = {}) => ({ id, label: id, source: `/assets/${id}-p.jpg`, ...more });
const lib = (...objects: object[]) => ({ exhibits: [{ id: "ex-a", slug: "a", title: "a", objects }] });
let fs: MemoryFilesystem;
let local: Map<string, string>;
let tabs: number; // open Studio tabs, this one too

const at = async (path: string, root = "archie-demo-project"): Promise<[FsDirectory, string]> => {
  const names = [...(root ? [root] : []), ...path.split("/")], leaf = names.pop()!;
  let dir: FsDirectory = await fs.root();
  for (const n of names) dir = await dir.getDirectory(n, { create: true });
  return [dir, leaf];
};
async function put(path: string, text = "x", root?: string) {
  const [dir, leaf] = await at(path, root);
  const w = await (await dir.getFile(leaf, { create: true })).writable();
  await w.write(text);
  await w.close();
}
async function has(path: string, root?: string): Promise<boolean> {
  const [dir, leaf] = await at(path, root);
  return dir.getFile(leaf).then(() => true, () => false);
}
const free = { readOnly: false, tookOver: false, importing: false, copying: false, busy: false };

/** A page that has this library on screen, and stored. `space` is what the app gives. */
async function page(library: object, over: object = {}, store: Filesystem = fs) {
  vi.resetModules();
  stubStore(store);
  Object.assign(navigator, { locks: { query: async () => ({ held: [...Array(tabs).fill({ name: "archie.open-tab" }), { name: "archie.writer.x" }] }) } });
  (await import("./save-queue.svelte.js")).setWriterGate(() => true);
  const m = await import("./unused-media.js");
  const now = { ...free };
  const space = { onScreen: () => [library] as unknown[], openExhibit: () => "a", titleOf: (slug: string) => (slug === "z" ? "Two" : null), state: () => now, endUndo: vi.fn(), store: async () => {}, ...over };
  const removeAll = async () => m.removeUnusedMedia(await m.findUnusedMedia(space), space);
  return { m, now, space, removeAll };
}
const store = (library: object) => put("library.json", JSON.stringify(library));

beforeEach(async () => { desktop.is = false; tabs = 1; fs = new MemoryFilesystem(); local = stubLocalStorage(); vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("what goes", () => {
  it("every file of a deleted item and of a deleted exhibit, and nothing else", async () => {
    const library = lib(item("K", { thumbnail: "/assets-thumb/K-p.jpg", provenance: { originalName: "K-p.heic" } }));
    await store(library);
    const kept = ["a/assets/K-p.jpg", "a/assets-thumb/K-p.jpg", "a/assets-original/K-p.heic", "a/assets-peaks/K-p.jpg.json"].map((p) => `exhibits/${p}`);
    const gone = ["a/assets/D-p.jpg", "a/assets-thumb/D-p.jpg", "a/assets-original/D-p.heic", "b/assets/E-p.mp3", "b/assets-peaks/E-p.mp3.json"].map((p) => `exhibits/${p}`);
    for (const path of [...kept, ...gone, "exhibits/b/keep.txt", "own/assets/D-p.jpg"]) await put(path, "12345");
    const { m, space } = await page(library);
    const offer = await m.findUnusedMedia(space);
    expect(offer).toMatchObject({ bytes: 25 });
    expect(offer.files.size).toBe(5);
    for (const path of gone) expect(await has(path), path).toBe(true); // a look removes nothing
    expect(await m.removeUnusedMedia(offer, space)).toEqual({ removed: 25 });
    expect(space.endUndo).toHaveBeenCalledOnce();
    for (const path of gone) expect(await has(path), path).toBe(false);
    for (const path of [...kept, "exhibits/b/keep.txt", "own/assets/D-p.jpg", "library.json"]) expect(await has(path), path).toBe(true);
  });
});

describe("a file stays when its name is anywhere", () => {
  const F = "exhibits/a/assets/D-p.jpg";
  const stored: Record<string, [path: string, text: string]> = {
    "in a note of an exhibit that is not open": ["exhibits/z/annotations/history/n.json", JSON.stringify({ body: { value: "See ![](https://me.org/a/assets/D-p.jpg)" } })],
    "in the text of a section": ["exhibits/z/structure/history/s.json", JSON.stringify({ prose: "![x](/assets/D-p.jpg) and more" })],
    "in the notes of the first exhibit there was": ["annotations/history/n.json", JSON.stringify({ v: "D-p.jpg" })],
    "in a note that waits for its place": ["pending-notes.json", JSON.stringify({ a: [{ comment: "/assets/D-p.jpg" }] })],
    "in words that nobody finished": ["typing.json", JSON.stringify([{ text: "D-p.jpg" }])],
    "in the copy from before the ids changed": ["pre-migration/library.json", JSON.stringify(lib(item("D")))],
    "in a file that Archie does not know": ["exhibits/a/readme.txt", "uses D-p.jpg"],
    "encoded, in another case, and with a fragment": ["x.json", JSON.stringify({ s: "/assets/d%2Dp%2EJPG#xywh=1,2,3,4" })],
    "with escaped signs": ["x.json", `{"s":"\\/assets\\/D\\u002dp\\\\.jpg"}`],
    "with another ending, as a master beside its original": ["x.json", JSON.stringify({ originalName: "D-p.heic" })],
  };
  for (const [where, [path, text]] of Object.entries(stored)) it(where, async () => {
    await store(lib());
    await put(F);
    await put(path, text);
    const { removeAll, space } = await page(lib());
    expect(await removeAll()).toEqual({ removed: 0 });
    expect(await has(F)).toBe(true);
    expect(space.endUndo).not.toHaveBeenCalled();
  });
  it("on the screen, and not stored yet", async () => {
    await store(lib());
    await put(F);
    expect(await (await page(lib(item("D")))).removeAll()).toEqual({ removed: 0 });
  });
  it("in what a closing page parked", async () => {
    await store(lib());
    await put(F);
    local.set("archie.parkedLibrary", JSON.stringify({ over: ["an older text"], library: lib(item("D")) }));
    expect(await (await page(lib())).removeAll()).toEqual({ removed: 0 });
  });
  it("and a name that Archie would not give is never offered: it can be written in too many ways", async () => {
    await store(lib());
    await put("exhibits/a/assets/café 1.jpg");
    expect(await (await page(lib())).removeAll()).toEqual({ removed: 0 });
  });
  it("in any field of an item for a stored file", async () => {
    // Add a field here when an item gets one. The poster of a recording has the name of the recording.
    const full = item("V", { source: "/assets/V-talk.mp4", mediaType: "video", thumbnail: "/assets-thumb/V-talk.mp4", originalName: "V-talk.mov", provenance: { originalName: "V-raw.mov" } });
    await store(lib(full));
    for (const p of ["assets/V-talk.mp4", "assets-thumb/V-talk.mp4", "assets-original/V-talk.mov", "assets-original/V-raw.mov", "assets-peaks/V-talk.mp4.json", "assets-peaks/V.json"]) await put(`exhibits/a/${p}`);
    expect(await (await page(lib(full))).removeAll()).toEqual({ removed: 0 });
  });
});

it("the list of current notes that an older Archie left stops nothing, also when it is empty or torn", async () => {
  const D = "exhibits/a/assets/D-p.jpg";
  for (const old of ["", "{", '{"items":[{"body":"D-p.jpg"}]}']) {
    await store(lib());
    await put(D);
    await put("exhibits/a/annotations/heads.json", old);
    await put("annotations/heads.json", old); // of the first exhibit there was
    expect((await (await page(lib())).removeAll())).toEqual({ removed: 1 });
    expect(await has(D)).toBe(false);
  }
});

describe("nothing is offered when a part of the library cannot be read", () => {
  const D = "exhibits/a/assets/D-p.jpg";
  const damage: Record<string, () => Promise<void>> = {
    "a torn note of another exhibit": () => put("exhibits/z/annotations/history/n.json", `{"body":"D-`),
    "a torn library.json": () => put("library.json", `{"exhibits":[`),
    "an empty page that a failed write left": () => put("exhibits/z/annotations/history/n.json", ""),
    "a file of that name in another place": () => put("exhibits/z/heads.json", ""),
    "a damaged copy that Archie did not make": () => put("exhibits/z/x.json.corrupt", "{"),
    "a torn library.json beside a damaged copy, which can help to repair it": async () => { await put("library.json.corrupt", "{"); await put("library.json", "{"); },
    "no library.json": async () => { const [dir] = await at("library.json"); await dir.remove("library.json"); },
  };
  for (const [what, harm] of Object.entries(damage)) it(what, async () => {
    await store(lib());
    await put(D);
    await harm();
    const { m, space } = await page(lib());
    await expect(m.findUnusedMedia(space)).rejects.toThrow("couldn't read a part of your library");
    expect(await has(D)).toBe(true);
  });
  it("a file that the browser does not give", async () => {
    await store(lib());
    await put(D);
    await put("exhibits/z/annotations/n.json", "{}");
    const root = await fs.root();
    const failing = (dir: FsDirectory): FsDirectory => ({ ...dir, entries: () => dir.entries(), remove: (n) => dir.remove(n), getDirectory: async (n, o) => failing(await dir.getDirectory(n, o)),
      getFile: async (n, o) => { if (n === "n.json") throw new DOMException("no", "NotReadableError"); return dir.getFile(n, o); } });
    const { m, space } = await page(lib(), {}, { root: async () => failing(root) });
    await expect(m.findUnusedMedia(space)).rejects.toThrow("couldn't read a part of your library");
  });
  it("and it is looked at again at the removal", async () => {
    await store(lib());
    await put(D);
    const { m, space } = await page(lib());
    const offer = await m.findUnusedMedia(space);
    await put("exhibits/z/annotations/n.json", "{");
    await expect(m.removeUnusedMedia(offer, space)).rejects.toThrow("couldn't read a part of your library");
    expect(await has(D)).toBe(true);
    expect(space.endUndo).not.toHaveBeenCalled();
  });
});

describe("between the offer and the answer", () => {
  const D = "exhibits/a/assets/D-p.jpg", E = "exhibits/a/assets/E-p.jpg";
  beforeEach(async () => { await store(lib()); await put(D, "123"); await put(E, "12345"); });

  it("a file that is used again stays, on the screen or in the store", async () => {
    const shown = [lib()];
    const { m, space } = await page(lib(), { onScreen: () => shown });
    const offer = await m.findUnusedMedia(space);
    shown[0] = lib(item("D"));
    expect(await m.removeUnusedMedia(offer, space)).toEqual({ removed: 5 });
    expect([await has(D), await has(E)]).toEqual([true, false]);
  });
  it("a file that was not in the offer stays", async () => {
    const { m, space } = await page(lib());
    const offer = await m.findUnusedMedia(space);
    await put("exhibits/a/assets/N-p.jpg");
    await m.removeUnusedMedia(offer, space);
    expect([await has(D), await has("exhibits/a/assets/N-p.jpg")]).toEqual([false, true]);
  });
  it("an item that comes while the files are read is seen", async () => {
    let shown: object = lib();
    const { m, space } = await page(lib(), { onScreen: () => [shown] });
    const offer = await m.findUnusedMedia(space);
    const removing = m.removeUnusedMedia(offer, space);
    await Promise.resolve();
    shown = lib(item("D"), item("E"));
    expect(await removing).toEqual({ removed: 0 });
    expect([await has(D), await has(E)]).toEqual([true, true]);
  });
  for (const [what, word] of [["readOnly", "read-only"], ["tookOver", "took over"], ["importing", "import"], ["copying", "making a copy"], ["busy", "folder"]] as const) {
    it(`it refuses while the page is ${what}, also when that begins during the look`, async () => {
      for (const late of [false, true]) {
        const { m, now, space } = await page(lib());
        const offer = await m.findUnusedMedia(space);
        if (!late) now[what] = true;
        const removing = m.removeUnusedMedia(offer, space);
        await Promise.resolve();
        now[what] = true;
        const answer = await removing;
        expect("refused" in answer && answer.refused).toContain(word);
        expect([await has(D), await has(E), space.endUndo.mock.calls.length]).toEqual([true, true, 0]);
      }
    });
  }
  it("it refuses while another tab is open, and where the browser cannot tell", async () => {
    for (const open of [2, 0]) for (const late of [false, true]) {
      tabs = 1;
      const { m, space } = await page(lib());
      const offer = await m.findUnusedMedia(space);
      if (!late) tabs = open;
      const removing = m.removeUnusedMedia(offer, { ...space, store: async () => { tabs = open; } });
      const answer = await removing;
      expect("refused" in answer && answer.refused).toContain("in another tab");
      expect([await has(D), space.endUndo.mock.calls.length]).toEqual([true, 0]);
    }
  });
  it("it refuses while a note of an exhibit that is not open could not be stored, and not for what is on the screen", async () => {
    const { m, space } = await page(lib());
    const { enqueueSave } = await import("./save-queue.svelte.js");
    const offer = await m.findUnusedMedia(space);
    const fail = async () => { throw new DOMException("full", "QuotaExceededError"); };
    await enqueueSave("ann:z", "Notes", fail);
    const answer = await m.removeUnusedMedia(offer, space);
    expect("refused" in answer && answer.refused).toContain("Open “Two” first, or choose “Try again”");
    expect(await has(D)).toBe(true);
    await enqueueSave("ann:z", "Notes", async () => {});
    await enqueueSave("ann:a", "Notes", fail);
    await enqueueSave("library-meta", "", fail);
    await enqueueSave("typing", "", fail);
    expect(await m.removeUnusedMedia(offer, space)).toEqual({ removed: 8 });
  });
  it("a file that is named in words that could not be stored stays", async () => {
    const { removeAll } = await page(lib());
    const { held } = await import("./typing-draft.svelte.js");
    held.live = [{ slug: "z", item: "K", field: "note:n:text", over: [], text: "![](/assets/D-p.jpg)", left: true, written: false }];
    expect(await removeAll()).toEqual({ removed: 5 });
    expect([await has(D), await has(E)]).toEqual([true, false]);
  });
  it("it waits for a note of another exhibit that is on its way to the store", async () => {
    const { m, space } = await page(lib());
    const { enqueueSave } = await import("./save-queue.svelte.js");
    const offer = await m.findUnusedMedia(space);
    void enqueueSave("ann:z", "Notes", async () => { await new Promise((r) => setTimeout(r, 50)); await put("exhibits/z/annotations/n.json", JSON.stringify("D-p.jpg")); });
    expect(await m.removeUnusedMedia(offer, space)).toEqual({ removed: 5 });
    expect([await has(D), await has(E)]).toEqual([true, false]);
  });
  it("it refuses when another library has been opened", async () => {
    const { m, space } = await page(lib());
    const offer = await m.findUnusedMedia(space);
    (await import("./open-library.js")).openedLibrary("lib-other");
    expect(await m.removeUnusedMedia(offer, space)).toHaveProperty("refused");
    expect(await has(D)).toBe(true);
  });
  it("it waits for the store of an import and of an Undo that runs", async () => {
    const { m, space } = await page(lib());
    const { enqueueSave } = await import("./save-queue.svelte.js");
    const offer = await m.findUnusedMedia(space);
    let end!: () => void;
    const undo = enqueueSave("undo-delete", "", () => new Promise<void>((r) => { end = r; })).then(() => { space.onScreen = () => [lib(item("D"))]; });
    const removing = m.removeUnusedMedia(offer, space);
    await new Promise((r) => setTimeout(r, 50)); // time enough to go wrong
    expect([await has(D), await has(E)]).toEqual([true, true]);
    end();
    await undo;
    await removing;
    expect([await has(D), await has(E)]).toEqual([true, false]);
  });
  it("a removal that fails half-way says how much went", async () => {
    let removals = 0;
    const { m, space } = await page(lib(), {}, watchedFs(fs, (change) => { if (change.startsWith("remove") && ++removals === 2) throw new Error("gone wrong"); }));
    const answer = await m.removeUnusedMedia(await m.findUnusedMedia(space), space);
    expect(answer).toMatchObject({ stopped: true });
    expect([await has(D), await has(E)].filter(Boolean)).toHaveLength(1);
  });
});

describe("a damaged file that a save set aside", () => {
  const D = "exhibits/a/assets/D-p.jpg", COPY = "library.json.corrupt";
  const TORN = `{"exhibits":[{"slug":"a","objects":[{"source":"/assets/D-p.jpg"`;
  const read = async (path: string) => { const [dir, leaf] = await at(path); return new TextDecoder().decode(await (await dir.getFile(leaf)).readable()); };
  const saved = async (file: string) => {
    const s = await import("./store.js");
    await (file === "library.json" ? s.saveLibraryMeta({ exhibits: [] }) : s.savePendingNotes({}));
  };
  /** A page with a damaged copy, and what a look finds. */
  async function look(over: object = {}, store_: Filesystem = fs) {
    const p = await page(lib(), over, store_);
    const { damaged, ...offer } = await p.m.findUnusedMedia(p.space);
    return { ...p, offer, damaged: damaged!, remove: () => p.m.removeDamagedCopy(damaged!, p.space) };
  }
  beforeEach(async () => { vi.spyOn(console, "warn").mockImplementation(() => {}); await store(lib()); await put(D, "123"); });

  for (const file of ["library.json", "pending-notes.json"]) {
    it(`${file}: an empty one is not set aside in the first moment of a first visit`, async () => {
      fs = new MemoryFilesystem();
      await put("id-scheme.json", `{"idScheme":2}`); // all that is stored by then
      await page(lib());
      await put(file, "");
      await saved(file);
      expect(JSON.parse(await read(file))).toBeTruthy();
      expect(await has(`${file}.corrupt`)).toBe(false);
    });
    for (const [what, path] of [["a picture", D], ["a note", "exhibits/z/annotations/history/n.json"], ["a note of the first exhibit there was", "annotations/history/n.json"], ["a section", "exhibits/z/structure/history/s.json"], ["unfinished words", "typing.json"], ["a file that Archie does not know", "exhibits/z/x"]] as const) {
      it(`${file}: an empty one is set aside when the library has ${what}: a power cut can have emptied it`, async () => {
        fs = new MemoryFilesystem();
        await page(lib());
        await put(path);
        await put(file, "");
        await saved(file);
        expect(await read(`${file}.corrupt`)).toBe("");
      });
    }
    it(`${file}: one without text takes no place of a copy with text`, async () => {
      await page(lib());
      await put(`${file}.corrupt`, TORN);
      for (const text of ["", "\0\0", " "]) {
        await put(file, text);
        await saved(file);
        expect(await read(`${file}.corrupt`)).toBe(TORN);
      }
    });
    // Archie never writes these. They say that a library with text was here, so its pictures are not "unused".
    for (const [what, text] of [["zero bytes", "\0\0\0"], ["spaces", " \n"], ["half a text", TORN]] as const) it(`${file}: one with ${what} is set aside`, async () => {
      await page(lib());
      await put(file, text);
      await saved(file);
      expect(await read(`${file}.corrupt`)).toBe(text);
    });
  }
  it("an empty copy closes the offer too, and a person can remove it", async () => {
    await put(COPY, "");
    const { offer, damaged, remove, m, space } = await look();
    expect([offer.bytes, damaged.place, damaged.bytes.byteLength]).toEqual([0, COPY, 0]);
    await put(COPY, TORN);
    expect(((await remove()) as { refused: string }).refused).toContain("changed");
    await put(COPY, "");
    expect(await remove()).toEqual({ removed: true, more: false });
    expect(await m.findUnusedMedia(space)).toMatchObject({ bytes: 3, damaged: null });
  });
  for (const place of [COPY, "pending-notes.json.corrupt", `pre-migration/${COPY}`, "pre-migration/pending-notes.json.corrupt"]) {
    it(`${place}: a person gets its bytes, removes it, and then the pictures that only it names are offered`, async () => {
      await put(place, TORN);
      const { offer, damaged, remove, m, space } = await look();
      expect([offer.bytes, offer.files.size]).toEqual([0, 0]);
      expect(damaged.place).toBe(place);
      expect(new TextDecoder().decode(damaged.bytes)).toBe(TORN);
      expect(await has(place)).toBe(true); // a look removes nothing
      expect(await remove()).toEqual({ removed: true, more: false });
      expect([await has(place), await has(D), await has("library.json"), space.endUndo.mock.calls.length]).toEqual([false, true, true, 0]);
      expect(await m.findUnusedMedia(space)).toMatchObject({ bytes: 3, damaged: null });
    });
  }
  it("two copies go one by one", async () => {
    await put(COPY, TORN);
    await put("pending-notes.json.corrupt", "{");
    expect(await (await look()).remove()).toEqual({ removed: true, more: true });
    const second = await look();
    expect(second.damaged.place).toBe("pending-notes.json.corrupt");
    expect(await second.remove()).toEqual({ removed: true, more: false });
  });
  it("one that comes after an offer of unused media keeps them", async () => {
    const { m, space } = await page(lib());
    const offer = await m.findUnusedMedia(space);
    await put(COPY, TORN);
    await expect(m.removeUnusedMedia(offer, space)).rejects.toThrow("couldn't read a part of your library");
    expect(await has(D)).toBe(true);
  });

  const stays = async (answer: unknown, word: string, text = TORN) => {
    expect((answer as { refused: string }).refused).toContain(word);
    expect(await read(COPY)).toBe(text);
  };
  it("it stays when it is another one than the person was told of", async () => {
    await put(COPY, TORN);
    const { remove } = await look();
    const other = TORN.replace("D-p", "E-p"); // of the same length
    await put(COPY, other);
    await stays(await remove(), "changed", other);
  });
  it("it stays when a save that waits sets another one aside", async () => {
    await put(COPY, TORN);
    const { remove } = await look();
    const { enqueueSave } = await import("./save-queue.svelte.js");
    void enqueueSave("library-meta", "", async () => { await new Promise((r) => setTimeout(r, 30)); await put("library.json", "{ new"); await saved("library.json"); });
    await stays(await remove(), "changed", "{ new");
  });
  it("a save that comes during the removal waits for it, so a new copy is not removed", async () => {
    await put(COPY, TORN);
    let late: Promise<unknown> | undefined;
    const root = await fs.root();
    const slow = (dir: FsDirectory): FsDirectory => ({ entries: () => dir.entries(), getFile: (n, o) => dir.getFile(n, o), getDirectory: async (n, o) => slow(await dir.getDirectory(n, o)),
      remove: async (n) => {
        late = queue.enqueueSave("library-meta", "", async () => { await put("library.json", "{ new"); await saved("library.json"); });
        await new Promise((r) => setTimeout(r, 30));
        await dir.remove(n);
      } });
    const { remove } = await look({}, { root: async () => slow(root) });
    const queue = await import("./save-queue.svelte.js");
    expect(await remove()).toEqual({ removed: true, more: false });
    await late;
    expect(await read(COPY)).toBe("{ new");
  });
  it("on a full disk the damaged file stays where it is, and an empty copy says so later", async () => {
    await put("library.json", TORN);
    const { m, space } = await page(lib(), {}, watchedFs(fs, (change) => { if (change.includes("fill")) throw new DOMException("full", "QuotaExceededError"); }));
    await expect(saved("library.json")).rejects.toThrow("full");
    expect([await read("library.json"), await read(COPY)]).toEqual([TORN, ""]);
    await expect(m.findUnusedMedia(space)).rejects.toThrow("couldn't read a part of your library");
    await store(lib());
    expect(await m.findUnusedMedia(space)).toMatchObject({ bytes: 0, damaged: { place: COPY } });
  });
  it("it says so when it is gone already", async () => {
    await put(COPY, TORN);
    const { remove } = await look();
    const [dir] = await at(COPY);
    await dir.remove(COPY);
    expect(((await remove()) as { refused: string }).refused).toContain("not there");
  });
  for (const [what, word] of [["readOnly", "read-only"], ["tookOver", "took over"], ["importing", "import"], ["copying", "making a copy"], ["busy", "folder"]] as const) {
    it(`it stays while the page is ${what}, also when that begins during the look`, async () => {
      await put(COPY, TORN);
      for (const late of [false, true]) {
        const { now, space, m, damaged } = await look();
        if (!late) now[what] = true;
        await stays(await m.removeDamagedCopy(damaged, { ...space, store: async () => { now[what] = true; } }), word);
      }
    });
  }
  it("it stays while another tab is open, and where the browser cannot tell", async () => {
    await put(COPY, TORN);
    for (const open of [2, 0]) for (const late of [false, true]) {
      tabs = 1;
      const { space, m, damaged } = await look();
      if (!late) tabs = open;
      await stays(await m.removeDamagedCopy(damaged, { ...space, store: async () => { tabs = open; } }), "in another tab");
    }
  });
  it("it stays when another library has been opened", async () => {
    await put(COPY, TORN);
    const { remove } = await look();
    (await import("./open-library.js")).openedLibrary("lib-other");
    await stays(await remove(), "Another library");
  });
  it("it stays when something else of the library cannot be read by now", async () => {
    await put(COPY, TORN);
    const { remove } = await look();
    await put("library.json", "{");
    await expect(remove()).rejects.toThrow("couldn't read a part of your library");
    expect(await read(COPY)).toBe(TORN);
  });
  it("a removal that fails says so, unless the file is gone", async () => {
    await put(COPY, TORN);
    const failing = await look({}, watchedFs(fs, (change) => { if (change.startsWith("remove")) throw new Error("gone wrong"); }));
    await expect(failing.remove()).rejects.toThrow("gone wrong");
    expect(await read(COPY)).toBe(TORN);
    const root = await fs.root();
    const late = (dir: FsDirectory): FsDirectory => ({ entries: () => dir.entries(), getFile: (n, o) => dir.getFile(n, o), getDirectory: async (n, o) => late(await dir.getDirectory(n, o)),
      remove: async (n) => { await dir.remove(n); throw new Error("too late"); } });
    expect(await (await look({}, { root: async () => late(root) })).remove()).toEqual({ removed: true, more: false });
    expect(await has(COPY)).toBe(false);
  });
  it("it says when an earlier library goes with it, because the next start then removes that one", async () => {
    await put(COPY, TORN);
    expect((await look()).damaged.earlierLibrary).toBe(false);
    await put("lib-old/library.json", "{}");
    expect((await look()).damaged.earlierLibrary).toBe(true);
    await put("lib-old/library.json.corrupt", "{"); // that keeps it
    expect((await look()).damaged.earlierLibrary).toBe(false);
    const [dir] = await at(COPY);
    await dir.remove(COPY);
    await put("pending-notes.json.corrupt", "{");
    expect((await look()).damaged.earlierLibrary).toBe(false); // it is not what keeps a library
  });
  it("a copy of another library is not offered, and not in the way", async () => {
    await put(`lib-old/${COPY}`, TORN);
    expect(await look()).toMatchObject({ damaged: null, offer: { bytes: 3 } });
  });
});

describe("in the desktop app, whose store is a folder where others can put files", () => {
  const ID = "01MB2WDC6PFRV7XDWAYAYYJSJ9", KEPT = "01MB2WDC6PFRV7XDWAYAYYJSJA", LATER = "01MB2WDC8HMGG6KT661EF3VF1J";
  const own = (id: string) => item(id, { source: `/assets/${id}-p.jpg`, thumbnail: `/assets-thumb/${id}-p.jpg`, provenance: { originalName: `${id}-p.heic` } });
  const filesOf = (id: string) => [`exhibits/a/assets/${id}-p.jpg`, `exhibits/a/assets-thumb/${id}-p.jpg`, `exhibits/a/assets-original/${id}-p.heic`];
  const inRoot = (path: string, text?: string) => put(path, text, "");
  const LIST = "dropped-media.json";
  /** A page that opens with `first` and then has `then` on the screen. */
  async function visit(first: object, ...then: object[]) {
    let shown = first;
    await inRoot("library.json", JSON.stringify(first));
    const it = await page(first, { onScreen: () => [shown] });
    const { noteItems } = await import("./dropped-media.js"), { savesEnded } = await import("./save-queue.svelte.js");
    const show = async (library: object) => { shown = library; await inRoot("library.json", JSON.stringify(library)); noteItems(library as never); await savesEnded(); };
    noteItems(first as never);
    for (const library of then) await show(library);
    return { ...it, show, offered: async () => [...(await it.m.findUnusedMedia(it.space)).files.keys()].sort() };
  }
  beforeEach(async () => {
    desktop.is = true;
    for (const path of [...filesOf(ID), ...filesOf(KEPT), ...filesOf(LATER)]) await inRoot(path, "12345");
  });

  it("offers the files of a deleted item at the next start, and removes only those", async () => {
    const before = lib(own(ID), own(KEPT)), after = lib(own(KEPT));
    const first = await visit(before, after);
    expect(await first.offered()).toEqual([]); // Undo can bring it back
    expect(await first.removeAll()).toEqual({ removed: 0 });
    const next = await visit(after), offer = await next.m.findUnusedMedia(next.space);
    expect(offer).toMatchObject({ bytes: 15, damaged: null });
    expect([...offer.files.keys()].sort()).toEqual(filesOf(ID).sort());
    expect(await next.m.removeUnusedMedia(offer, next.space)).toEqual({ removed: 15 });
    expect(next.space.endUndo).not.toHaveBeenCalled(); // it needs none of them
    for (const path of filesOf(ID)) expect(await has(path, ""), path).toBe(false);
    for (const path of [...filesOf(KEPT), ...filesOf(LATER)]) expect(await has(path, ""), path).toBe(true);
    await (await import("./save-queue.svelte.js")).savesEnded();
    expect(await has(LIST, "")).toBe(false);
  });
  it("a stranger's file with a name like ours stays: no item ever named it, or it is not the file that the item had", async () => {
    await visit(lib(own(ID)), lib());
    await inRoot(filesOf(ID)[0]!, "another picture"); // put in the place of ours
    const next = await visit(lib());
    expect(await next.offered()).toEqual(filesOf(ID).slice(1).sort()); // and nothing of LATER
    await next.removeAll();
    for (const path of [filesOf(ID)[0]!, ...filesOf(LATER)]) expect(await has(path, ""), path).toBe(true);
  });
  it("a file that is changed between the question and the answer stays", async () => {
    await visit(lib(own(ID)), lib());
    const next = await visit(lib()), offer = await next.m.findUnusedMedia(next.space);
    await inRoot(filesOf(ID)[1]!, "another picture");
    expect(await next.m.removeUnusedMedia(offer, next.space)).toEqual({ removed: 10 });
    expect(await has(filesOf(ID)[1]!, "")).toBe(true);
  });
  it("a file whose name Archie did not make stays, also when an item named it", async () => {
    const odd = item("old", { source: "/assets/holiday.jpg" });
    await inRoot("exhibits/a/assets/holiday.jpg");
    await visit(lib(odd), lib());
    expect(await (await visit(lib())).offered()).toEqual([]);
  });
  it("what the library uses again stays: by Undo, by a kept original, by an earlier version of a note, by a turn that stopped", async () => {
    await visit(lib(own(ID)), lib(), lib(own(ID)));
    expect(await (await visit(lib(own(ID)))).offered()).toEqual([]);
    await visit(lib(own(ID)), lib());
    expect(await (await visit(lib({ id: "new", label: "", source: "/assets/new.jpg", provenance: { originalName: `${ID}-p.heic` } }))).offered()).toEqual([]);
    await inRoot("exhibits/z/annotations/history/n.json", JSON.stringify({ body: { value: `![](/assets/${ID}-p.jpg)` } }));
    expect(await (await visit(lib())).offered()).toEqual([]);
    await inRoot("exhibits/z/annotations/history/n.json", "{}");
    await inRoot("turning.json", JSON.stringify([{ before: { source: `/assets/${ID}-p.jpg` } }]));
    expect(await (await visit(lib())).offered()).toEqual([]);
    await inRoot("turning.json", "[]");
    expect(await (await visit(lib())).offered()).toHaveLength(3);
  });
  it("what Undo can bring back in this visit stays: an item, its earlier picture, an exhibit with all its files, a text", async () => {
    await visit(lib(own(ID)), lib());
    const text = { ...lib(), summary: `![](/assets/${ID}-p.jpg)` };
    const shown = await visit(text, lib());
    expect(await shown.offered()).toEqual([]);
    const exhibit = await visit(lib(own(KEPT)), { exhibits: [] }); // a note that went with it can show ID
    expect(await exhibit.offered()).toEqual([]);
    const other = await visit(lib(own(KEPT)), lib({ ...own(KEPT), source: `/assets/${LATER}-p.jpg` }));
    expect(await other.offered()).toEqual(filesOf(ID).sort());
  });
  it("a copy that is being written, and one that was cut off, stay", async () => {
    await visit(lib(own(ID)), lib());
    await inRoot(`${filesOf(ID)[0]}.tmp-1798616022112000`, "12");
    const next = await visit(lib());
    next.now.importing = true;
    expect(await next.m.whyNoOffer(next.space)).toMatch(/import/);
    next.now.importing = false;
    await next.removeAll();
    expect(await has(`${filesOf(ID)[0]}.tmp-1798616022112000`, "")).toBe(true);
  });
  const parts: Record<string, [string, string]> = {
    "a torn note": ["exhibits/z/annotations/history/n.json", "{"], "a damaged copy": ["library.json.corrupt", "{"],
    "a file too large to know what it names": ["backup.zip", "x".repeat(16 * 1024 * 1024 + 1)],
  };
  for (const [what, [path, text]] of Object.entries(parts)) it(`nothing is offered beside ${what}`, async () => {
    await visit(lib(own(ID)), lib());
    const next = await visit(lib()), offer = await next.m.findUnusedMedia(next.space);
    await inRoot(path, text);
    await expect(next.m.findUnusedMedia(next.space)).rejects.toThrow("couldn't read a part of your library");
    await expect(next.m.removeUnusedMedia(offer, next.space)).rejects.toThrow("couldn't read a part of your library");
    expect(await has(filesOf(ID)[0]!, "")).toBe(true);
  });
  it("a torn list, or a visit that nobody noted, offers nothing", async () => {
    await visit(lib(own(ID)), lib());
    const { m, space } = await page(lib());
    expect((await m.findUnusedMedia(space)).files.size).toBe(0);
    await inRoot(LIST, "[{");
    expect(await (await visit(lib())).offered()).toEqual([]);
  });
  it("a damaged copy is the person's to remove", async () => {
    await inRoot("library.json", JSON.stringify(lib()));
    await inRoot("library.json.corrupt", "{");
    const { m, space } = await page(lib());
    const copy = { place: "library.json.corrupt", bytes: new TextEncoder().encode("{").buffer as ArrayBuffer, library: null, earlierLibrary: false };
    expect(await m.removeDamagedCopy(copy, space)).toHaveProperty("refused");
    expect(await has("library.json.corrupt", "")).toBe(true);
  });
});
