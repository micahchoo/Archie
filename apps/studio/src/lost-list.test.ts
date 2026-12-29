// The list of exhibits (library.json) is damaged or gone, and the work that it names is still stored. The store, the
// start, the copy of an example and the search for unused media are real, over memory.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootLibrary, startWith } from "./library-boot.js";
import type { DamagedList } from "./damaged-list.js";
import { addressesInStore } from "./exhibit-addresses.js";
import { forgetLibraryForTests } from "./open-library.js";
import { removeOldLibraries } from "./library-swap.js";
import { parkNotes } from "./parked-notes.js";
import { resetSaveQueueForTests, setWriterGate } from "./save-queue.svelte.js";
import { saveLibraryMeta, type ExhibitMeta, type LibraryMeta } from "./store.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubOpfs } from "./stub-opfs.js";
import { findUnusedMedia, removeUnusedMedia } from "./unused-media.js";
import { examplesOf } from "./stub-examples.js";

const PROJECT = "archie-demo-project";
const exhibit = (slug: string, seedVersion?: number): ExhibitMeta =>
  ({ id: `ex-${slug}`, slug, title: slug, ...(seedVersion === undefined ? {} : { seedVersion }), objects: [{ id: `ex-${slug}.o1`, source: `/assets/P-${slug}.png`, label: "m", width: 4, height: 4 }] });
const EXAMPLE = exhibit("example", 1);
const MINE: LibraryMeta = { title: "Mine", exhibits: [EXAMPLE, exhibit("mine")] };
const NOTE = "exhibits/mine/annotations/history/N.json", PICTURE = "exhibits/mine/assets/P-mine.png";
const MARKER = '{"idScheme":2,"notesAt":"https://archie.demo/"}';

let opfs: ReturnType<typeof stubOpfs>, local: Map<string, string>;
let shown: LibraryMeta | undefined, saves: number;
const newPage = () => {
  resetSaveQueueForTests();
  forgetLibraryForTests();
  Object.assign(navigator, { locks: { query: async () => ({ held: [{ name: "archie.open-tab" }] }) } });
  shown = undefined;
  saves = 0;
};
const boot = () => {
  newPage();
  return bootLibrary({ examples: examplesOf(EXAMPLE), install: (meta) => { shown = meta; }, persist: async () => { saves++; await saveLibraryMeta(shown ?? { exhibits: [EXAMPLE] }); } });
};
const refused = async (): Promise<DamagedList> => {
  const said = await boot();
  expect(typeof said, `the start said ${JSON.stringify(said)}`).toBe("object");
  expect(said).not.toBeNull();
  return said as DamagedList;
};
const space = (meta: LibraryMeta) => ({
  store: async () => {}, onScreen: () => [meta], openExhibit: () => null, titleOf: () => null, endUndo: () => {},
  state: () => ({ readOnly: false, tookOver: false, importing: false, copying: false, busy: false }),
});

/** `at` is the directory of the library, with a slash at its end. */
let at: string;
const put = (path: string, text: string) => opfs.put(at + path, text);
function storeMine(list: string | null, store: string | null = null) {
  at = store === null ? `${PROJECT}/` : `${PROJECT}/${store}/`;
  if (store !== null) opfs.put(`${PROJECT}/id-scheme.json`, JSON.stringify({ idScheme: 3, store }));
  put("id-scheme.json", MARKER);
  put(NOTE, "{}");
  put(PICTURE, "picture");
  if (list !== null) put("library.json", list);
}

beforeEach(() => {
  opfs = stubOpfs();
  local = stubLocalStorage();
  const session = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => void session.set(k, v), removeItem: (k: string) => void session.delete(k) });
  for (const level of ["warn", "error", "info"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => { resetSaveQueueForTests(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const WHOLE = JSON.stringify(MINE, null, 2);
const DAMAGE: [string, string | null][] = [
  ["empty", ""], ["torn", WHOLE.slice(0, -20)], ["filled with NULs", "\0".repeat(WHOLE.length)],
  ["null", "null"], ["an object without exhibits", "{}"], ["an array", "[]"], ["absent", null],
];

describe.each([["the first layout", null], ["a library that was opened over another one", "lib-1a"]])("%s", (_name, store) => {
  it.each(DAMAGE)("a list that is %s: the start refuses, and nothing that is stored changes", async (_how, list) => {
    storeMine(list, store);
    local.set("archie.parkedLibrary", JSON.stringify({ over: ["x"], library: MINE }));
    local.set(`archie.parkedNotes.${store ? `${store}.` : ""}mine.R1`, "{}");
    local.set("archie.home.first-library", "{}");
    const before = opfs.dump(), kept = JSON.stringify([...local]);
    for (const writer of [true, false]) {
      newPage();
      setWriterGate(() => writer);
      const said = await bootLibrary({ examples: examplesOf(EXAMPLE), install: (m) => { shown = m; }, persist: async () => { saves++; } }) as DamagedList;
      expect(said).toMatchObject({ mayStartNew: writer });
      expect(said.message).toMatch(/still stored/);
      expect(said.bytes === null ? null : new TextDecoder().decode(said.bytes)).toBe(list);
      expect([shown, saves]).toEqual([undefined, 0]);
      expect(opfs.dump()).toBe(before);
      expect(JSON.stringify([...local])).toBe(kept);
    }
    put("library.json", WHOLE); // a repair
    expect(await boot()).toBeNull();
    expect(shown!.exhibits.map((e) => e.slug)).toEqual(["example", "mine"]);
  });

  it.each(DAMAGE)("a list that is %s: a new list keeps the file, the note and the picture, and no media are offered", async (_how, list) => {
    storeMine(list, store);
    await refused();
    startWith("new");
    expect(await boot()).toBeNull();
    expect(saves).toBe(1);
    expect((JSON.parse(opfs.text(`${at}library.json`)!) as LibraryMeta).exhibits.map((e) => e.slug)).toEqual(["example"]);
    expect(opfs.text(`${at}library.json.corrupt`)).toBe(list ?? "");
    await removeOldLibraries();
    for (let start = 0; start < 2; start++) {
      expect([opfs.text(at + NOTE), opfs.text(at + PICTURE)]).toEqual(["{}", "picture"]);
      expect(await findUnusedMedia(space(MINE))).toMatchObject({ bytes: 0, damaged: { place: "library.json.corrupt" } });
      expect(await boot()).toBeNull();
      expect(saves).toBe(0);
    }
  });
});

describe("a list that another tab saves at this moment", () => {
  /** The first `times` reads of the list fail. Chromium does that while another tab closes its write. */
  const busy = (times: number, name: string) => {
    const { getDirectory } = navigator.storage as unknown as { getDirectory: () => Promise<any> };
    vi.stubGlobal("navigator", { storage: { getDirectory: async () => {
      const root = await getDirectory();
      return { ...root, getDirectoryHandle: async (n: string, o: object) => {
        const project = await root.getDirectoryHandle(n, o);
        return { ...project, getFileHandle: async (file: string, how: object) => {
          const handle = await project.getFileHandle(file, how);
          return file !== "library.json" ? handle : { ...handle, getFile: async () => { if (times-- > 0) throw new DOMException("gone", name); return handle.getFile(); } };
        } };
      } };
    } } });
  };
  it.each(["NotFoundError", "NotReadableError"])("%s on the first reads: the library opens, and nothing is saved", async (name) => {
    storeMine(WHOLE);
    const before = opfs.dump();
    busy(4, name);
    expect(await boot()).toBeNull();
    expect(shown!.title).toBe("Mine");
    expect(saves).toBe(0);
    expect(opfs.dump()).toBe(before);
  });
  it("a library of web addresses only, with no file beside its list, is not taken for a first visit", async () => {
    at = `${PROJECT}/`;
    put("library.json", WHOLE);
    put("id-scheme.json", MARKER);
    busy(4, "NotFoundError");
    expect(await boot()).toBeNull();
    expect([shown!.title, saves]).toEqual(["Mine", 0]);
  });
  it("ids of the first scheme are still brought up to date", async () => {
    storeMine(JSON.stringify({ ...MINE, exhibits: [{ ...exhibit("mine"), objects: [{ ...exhibit("mine").objects[0]!, id: "o1" }] }] }));
    put("id-scheme.json", '{"idScheme":1}');
    busy(2, "NotFoundError");
    expect(await boot()).toBeNull();
    expect(shown!.exhibits.find((e) => e.slug === "mine")!.objects[0]!.id).toBe("ex-mine.o1");
  });
});

describe("a first visit", () => {
  beforeEach(() => { at = `${PROJECT}/`; });
  it.each<[string, () => void]>([
    ["an empty store", () => {}],
    ["an empty file that a stopped first visit left", () => put("library.json", "")],
    ["that, and directories without files", () => { put("library.json", ""); put("exhibits/example/annotations/x", "");}],
    ["only examples, whose list was lost", () => put("id-scheme.json", MARKER)],
    ["no notes that wait for a place", () => { put("id-scheme.json", MARKER); put("pending-notes.json", "{}"); }],
    ["the waveform of an example", () => { put("id-scheme.json", MARKER); put("exhibits/example/assets-peaks/a.json", "[]"); }],
  ])("%s: starts as always", async (what, prepare) => {
    prepare();
    if (what.includes("directories")) await (await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle(PROJECT)).getDirectoryHandle("exhibits")).getDirectoryHandle("example")).getDirectoryHandle("annotations").then((d) => d.removeEntry("x"));
    expect(await boot()).toBeNull();
    expect(saves).toBe(1);
    expect(opfs.text(`${PROJECT}/library.json.corrupt`)).toBeUndefined();
  });
  it.each(["annotations/history/n.json", "exhibits/a/structure/history/s.json", "exhibits/a/assets/m.png"])("but not with %s", async (path) => {
    put(path, "x");
    await refused();
  });
  it("nor with an imported note that waits for its place", async () => {
    put("pending-notes.json", '{"a":[{"id":"p"}]}');
    await refused();
  });
  it("nor with a torn list alone: it can be of exhibits that are all on the web", async () => {
    put("library.json", WHOLE.slice(0, 40));
    await refused();
  });
});

describe("a library that is also saved in a folder", () => {
  const LINK = "archie.activeBinding.v1";
  const link = () => local.set(LINK, JSON.stringify({ kind: "folder", name: "picked", handleKey: "k", mirrorToken: "t" }));
  it("a refused start names the folder and keeps the link; a new list ends it before the first save", async () => {
    storeMine(WHOLE.slice(0, 40));
    link();
    local.set("archie.recentProjects.v1", JSON.stringify([{ id: "k", kind: "folder", name: "picked", openedAt: 1, reopenable: true }]));
    const kept = JSON.stringify([...local]);
    expect((await refused()).savedTo).toEqual({ kind: "folder", name: "picked" });
    expect(JSON.stringify([...local])).toBe(kept);
    startWith("new");
    newPage();
    expect(await bootLibrary({ examples: examplesOf(EXAMPLE), install: () => {}, persist: async () => { expect(local.has(LINK)).toBe(false); saves++; } })).toBeNull();
    expect(saves).toBe(1);
    expect(local.get("archie.recentProjects.v1")).toContain("picked"); // it still opens from there
  });
  it("is not a first visit, also when all of its media are on the web and its list is gone", async () => {
    at = `${PROJECT}/`;
    put("id-scheme.json", MARKER);
    link();
    expect((await refused()).savedTo).toMatchObject({ name: "picked" });
  });
  it("an empty store is a first visit, and is not saved over that folder", async () => {
    link();
    expect(await boot()).toBeNull();
    expect([saves, local.has(LINK)]).toEqual([1, false]);
  });
  it("the link of another library is not named", async () => {
    storeMine("", "lib-1a");
    link();
    expect((await refused()).savedTo).toBeNull();
  });
});

it("the answer of a person counts for one start, and only in the tab that may write", async () => {
  storeMine("");
  const before = opfs.dump();
  startWith("new");
  newPage();
  setWriterGate(() => false);
  expect(await bootLibrary({ examples: examplesOf(), install: () => {}, persist: async () => { saves++; } })).toMatchObject({ mayStartNew: false });
  await refused(); // the answer is used up
  expect(opfs.dump()).toBe(before);
});

it("a new list on a full device changes nothing, and says so", async () => {
  storeMine(WHOLE.slice(0, 40));
  startWith("new");
  opfs.full(true);
  expect(await refused()).toMatchObject({ problem: expect.stringMatching(/space/) });
  expect(saves).toBe(0);
  expect(opfs.text(`${at}library.json`)).toBe(WHOLE.slice(0, 40));
});

it("a repaired list is opened, although the person asked for a new one", async () => {
  storeMine(WHOLE);
  startWith("new");
  expect(await boot()).toBeNull();
  expect([shown!.title, saves]).toEqual(["Mine", 0]);
});

describe("the address of a new exhibit", () => {
  const free = async (base: string) => { const taken = await addressesInStore(base); return !taken(base); };
  beforeEach(() => { storeMine(WHOLE); newPage(); });
  it("is taken while notes, sections, pictures or waiting notes are stored under it", async () => {
    put("exhibits/noted-copy/annotations/history/N.json", "{}");
    put("exhibits/told/structure/history/S.json", "{}");
    put("exhibits/seen/assets/m.png", "x");
    put("pending-notes.json", '{"waiting":[{"id":"p"}],"empty":[]}');
    parkNotes("parked", [{ rev: "R", logicalId: "L" } as never]);
    for (const base of ["noted-copy", "told", "seen", "waiting", "parked", "mine"]) expect(await free(base), base).toBe(false);
    for (const base of ["empty", "new", "noted", "see"]) expect(await free(base), base).toBe(true);
  });
  it("is asked for each numbered name too", async () => {
    put("exhibits/mine-2/assets/m.png", "x");
    const taken = await addressesInStore("mine");
    expect(["mine", "mine-2", "mine-3"].map(taken)).toEqual([true, true, false]);
  });
  it("is not known when the store cannot be read, and the person is told", async () => {
    vi.stubGlobal("navigator", { storage: { getDirectory: async () => { throw new DOMException("no", "NotReadableError"); } } });
    await expect(addressesInStore("mine")).rejects.toThrow(/wasn't created.*try again/);
  });
  it("is free in a store that has no exhibit yet", async () => {
    opfs = stubOpfs();
    newPage();
    expect(await free("mine")).toBe(true);
  });
});

it("a start does not clear notes that are stored under the address of an example that the list does not name", async () => {
  storeMine(JSON.stringify({ exhibits: [exhibit("mine")] }));
  put("exhibits/example/annotations/history/N.json", "{}");
  expect(await boot()).toBeNull();
  expect(opfs.text(`${at}exhibits/example/annotations/history/N.json`)).toBe("{}");
});

describe("a list that was lost before Archie refused to start over it", () => {
  const NOW: LibraryMeta = { exhibits: [EXAMPLE] };
  beforeEach(() => { storeMine(JSON.stringify(NOW)); newPage(); });
  it("the media of an exhibit with notes that the list does not name are not offered, and it is named", async () => {
    put("exhibits/deleted/assets/D-1.png", "12345"); // a deletion clears the notes and leaves the media
    const offer = await findUnusedMedia(space(NOW));
    expect([...offer.files.keys()]).toEqual(["exhibits/deleted/assets/D-1.png"]);
    expect(offer.lost).toEqual(["mine"]);
    expect(await removeUnusedMedia({ ...offer, files: new Map([...offer.files, [at.slice(PROJECT.length + 1) + PICTURE, 7]]) }, space(NOW))).toEqual({ removed: 5 });
    expect(opfs.text(at + PICTURE)).toBe("picture");
  });
  it.each(["exhibits/s/structure/history/S.json", "pending-notes.json"])("sections and waiting notes count too: %s", async (path) => {
    put(path, path.startsWith("p") ? '{"s":[{"id":"p"}]}' : "{}");
    put("exhibits/s/assets/S-1.png", "x");
    expect((await findUnusedMedia(space(NOW))).lost).toEqual(["mine", "s"]);
  });
  it("an exhibit that is on the screen and in no list yet is not lost", async () => {
    expect((await findUnusedMedia(space(MINE))).lost).toEqual([]);
  });
});
