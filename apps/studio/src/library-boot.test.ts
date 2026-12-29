// What a start does to the stored library, over the real store. App.svelte claims the writer role first.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { saveLastBinding } from "./binding.js";
import { render } from "svelte/server";
import LostLibraryStrip from "./LostLibrary.svelte";
import { forgetLostLibrary, lostLibrary, noteLibrary } from "./had-library.js";
import { bootLibrary, startWith } from "./library-boot.js";
import { resetSaveQueueForTests, setWriterGate } from "./save-queue.svelte.js";
import { saveLibraryMeta, type ExhibitMeta, type LibraryMeta } from "./store.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubOpfs } from "./stub-opfs.js";
import { examplesOf } from "./stub-examples.js";

const LIBRARY = "archie-demo-project/library.json";
const exhibit = (slug: string, seedVersion: number | null, objectId: string) =>
  ({ id: `ex-${slug}`, slug, title: slug, ...(seedVersion === null ? {} : { seedVersion }), objects: [{ id: objectId, source: "/m.png", label: "m", width: 4, height: 4 }] }) as unknown as ExhibitMeta;
const EXAMPLE = exhibit("example", 2, "ex-example.o1");
/** Written before object ids named their exhibit, and with an older version of the bundled example. */
const OLD: LibraryMeta = { exhibits: [exhibit("example", 1, "o1"), exhibit("mine", null, "o1")] };

let opfs: ReturnType<typeof stubOpfs>;
let shown: LibraryMeta | undefined;
const moved = vi.fn();
const boot = () => bootLibrary({
  examples: examplesOf(EXAMPLE),
  install: (meta) => { shown = meta; },
  persist: async () => { await saveLibraryMeta(shown ?? { exhibits: [EXAMPLE] }); },
  moved,
});

beforeEach(() => { opfs = stubOpfs(); stubLocalStorage(); shown = undefined; });
afterEach(() => { resetSaveQueueForTests(); vi.unstubAllGlobals(); });

it("a read-only tab starts over an old library and changes no byte of it", async () => {
  opfs.put(LIBRARY, JSON.stringify(OLD));
  const before = opfs.dump();
  setWriterGate(() => false);
  expect(await boot()).toBeNull();
  expect(opfs.dump()).toBe(before);
  expect(shown!.exhibits.map((e) => e.slug)).toEqual(["example", "mine"]);
});

it("a library from a newer Archie is refused with its own message, in a read-only tab too, and not changed", async () => {
  opfs.put(LIBRARY, JSON.stringify(OLD));
  opfs.put("archie-demo-project/id-scheme.json", '{"idScheme":3}');
  const before = opfs.dump();
  for (const writer of [true, false]) {
    setWriterGate(() => writer);
    expect(await boot()).toMatch(/^A newer version of Archie saved this library/);
  }
  expect(shown).toBeUndefined();
  expect(opfs.dump()).toBe(before);
});

it("the writing tab brings the same library up to date", async () => {
  opfs.put(LIBRARY, JSON.stringify(OLD));
  expect(await boot()).toBeNull();
  const stored = JSON.parse(opfs.text(LIBRARY)!) as LibraryMeta;
  expect(stored.exhibits.map((e) => [e.slug, e.objects[0]!.id, e.seedVersion])).toEqual([["example", "ex-example.o1", 2], ["mine", "ex-mine.o1", undefined]]);
});

it("a tab that loses the role while it migrates starts read-only and reports no failure", async () => {
  opfs.put(LIBRARY, JSON.stringify(OLD));
  // The other tab steals the role at the first write. Every write from then on is refused.
  let writer = true;
  setWriterGate(() => writer);
  const getDirectory = navigator.storage.getDirectory;
  let reads = 0;
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => { if (++reads === 1) { writer = false; throw new Error("refused"); } return getDirectory(); } } });
  expect(await boot()).toBeNull();
  expect(shown!.exhibits).toHaveLength(2);
});

/** The library after a first start, so that what a later start changes is its own doing. */
async function storedAfterStart(exhibits: ExhibitMeta[]): Promise<LibraryMeta> {
  opfs.put(LIBRARY, JSON.stringify({ title: "L", exhibits }));
  expect(await boot()).toBeNull();
  return JSON.parse(opfs.text(LIBRARY)!) as LibraryMeta;
}

it("an empty store where a library was is no first visit, at each start until the person has seen it", async () => {
  noteLibrary(true);
  saveLastBinding({ kind: "folder", name: "Letters", handleKey: "k" });
  await boot();
  expect(lostLibrary()).toEqual({ lost: true, savedTo: { kind: "folder", name: "Letters", id: "k" } });
  noteLibrary(false); // the empty library that this start stored
  await boot();
  expect(lostLibrary()).toMatchObject({ lost: true });
  forgetLostLibrary();
  await boot();
  expect(lostLibrary()).toBeNull();
});

it("says where a lost library can still be, or that it cannot come back", () => {
  const nothing = () => {};
  const words = (savedTo?: { kind: "folder" | "file"; name: string }, onopenfolder: (() => void) | null = nothing) =>
    render(LostLibraryStrip, { props: { lost: { lost: true, ...(savedTo ? { savedTo } : {}) }, onopenfile: nothing, onopenfolder: onopenfolder ?? undefined, ondismiss: nothing } }).body.replace(/<!--.*?-->/g, "");
  expect(words({ kind: "folder", name: "Letters" })).toMatch(/It was linked to the folder “Letters”, which has it as it was last saved there\. Open that folder to go on\.[^]*Open the folder “Letters”/);
  expect(words({ kind: "file", name: "mine.zip" })).toContain("You saved it to the file “mine.zip”. Open that file to go on. What you did after that save cannot be brought back.");
  expect(words()).toContain("If you saved it to a file or a folder, open that to go on. If you never saved it, Archie cannot bring it back.");
  expect(words(undefined, null)).toContain("If you saved it to a file, open that file to go on. If you never saved it, Archie cannot bring it back.");
});

it("no library is missed by a first visit, by one who only looked, or by one who deleted all exhibits", async () => {
  await boot();
  noteLibrary(false);
  stubOpfs();
  await boot();
  expect(lostLibrary()).toBeNull();
  noteLibrary(true);
  noteLibrary(false);
  stubOpfs();
  await boot();
  expect(lostLibrary()).toBeNull();
});

it("a person who chose a new list in place of a damaged one is not told that a library is gone", async () => {
  const session = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => session.set(k, v), removeItem: (k: string) => session.delete(k) });
  noteLibrary(true);
  opfs.put(LIBRARY, "");
  opfs.put("archie-demo-project/exhibits/mine/annotations/history/N.json", "{}");
  startWith("new");
  expect(await boot()).toBeNull();
  expect(lostLibrary()).toBeNull();
});

it("a tab that may not write says nothing about an empty store", async () => {
  noteLibrary(true);
  setWriterGate(() => false);
  await boot();
  expect(lostLibrary()).toBeNull();
});
const NOTE = "archie-demo-project/exhibits/example/annotations/history/N.json";

it("an author's exhibit with an example's slug stays the author's, with or without notes", async () => {
  const mine = exhibit("example", null, "ex-example.mine");
  expect((await storedAfterStart([mine])).exhibits).toEqual([mine]);
  expect(shown!.exhibits).toEqual([mine]); // the bundled example gives way
  opfs.put(NOTE, "{}");
  const before = opfs.dump();
  expect(await boot()).toBeNull();
  expect(opfs.dump()).toBe(before);
});

it("an old example that holds notes becomes the author's exhibit and keeps them", async () => {
  opfs.put(NOTE, "{}");
  const { seedVersion: _, ...own } = exhibit("example", 1, "ex-example.o1");
  expect((await storedAfterStart([exhibit("example", 1, "ex-example.o1")])).exhibits).toEqual([own]);
  expect(shown!.exhibits).toEqual([own]);
  expect(opfs.text(NOTE)).toBe("{}");
});

it("an example that Archie no longer bundles becomes the author's exhibit", async () => {
  const { seedVersion: _, ...own } = exhibit("retired", 3, "ex-retired.o1");
  expect((await storedAfterStart([EXAMPLE, exhibit("retired", 3, "ex-retired.o1")])).exhibits).toEqual([EXAMPLE, own]);
});

it("an old example without notes is replaced by the bundled one, and a missing one comes back", async () => {
  expect((await storedAfterStart([exhibit("example", 1, "ex-example.o1")])).exhibits).toEqual([EXAMPLE]);
  expect((await storedAfterStart([])).exhibits).toEqual([EXAMPLE]);
});

it("a start with nothing to bring up to date writes nothing", async () => {
  await storedAfterStart([EXAMPLE, exhibit("mine", null, "ex-mine.o1")]);
  const before = opfs.dump();
  expect(await boot()).toBeNull();
  expect(opfs.dump()).toBe(before);
});

it("a read-only tab shows the same owners and stores nothing", async () => {
  await storedAfterStart([EXAMPLE]);
  opfs.put(LIBRARY, JSON.stringify({ exhibits: [exhibit("retired", 3, "ex-retired.o1")] }));
  const before = opfs.dump();
  setWriterGate(() => false);
  expect(await boot()).toBeNull();
  expect(opfs.dump()).toBe(before);
  expect(shown!.exhibits.map((e) => [e.slug, e.seedVersion])).toEqual([["example", 2], ["retired", undefined]]);
});

it("a move that an earlier page did not end is ended before the library is read, and told for the linked folder", async () => {
  const mine = { ...exhibit("mine", null, "ex-mine.o1"), slug: "post" };
  opfs.put(LIBRARY, JSON.stringify({ exhibits: [mine] }));
  opfs.put("archie-demo-project/id-scheme.json", '{"idScheme":2}');
  opfs.put("archie-demo-project/exhibits/mine/assets/m.png", "old");
  opfs.put("archie-demo-project/exhibits/post/assets/m.png", "old");
  opfs.put("archie-demo-project/moving.json", JSON.stringify({
    moves: [{ from: { slug: "mine" }, to: { slug: "post" } }], arrives: [{ slug: "post", exhibit: "ex-mine" }],
    made: ["exhibits/post/assets/m.png"], gone: ["exhibits/mine/assets/m.png"], notes: {}, items: {}, readings: {}, unread: {}, order: {}, covers: {}, mixed: {},
  }));
  expect(await boot()).toBeNull();
  expect(moved).toHaveBeenCalledWith(expect.objectContaining({ left: [{ slug: "mine" }], filled: ["post"] }));
  expect(opfs.dump()).not.toContain("moving.json");
  expect([opfs.text("archie-demo-project/exhibits/mine/assets/m.png"), opfs.text("archie-demo-project/exhibits/post/assets/m.png")]).toEqual([undefined, "old"]);
});

/** Only the import fails, as after a lost connection. */
it.each([
  ["a move", "moving.json", '{"moves":[', "./move-content.js"],
  ["a turn", "turning.json", "[]", "./turn-picture.js"],
  ["a join", "joining-media.json", "[]", "./join-store.js"],
])("a library in the middle of %s does not open when the part that ends it cannot load", async (_, file, record, part) => {
  await storedAfterStart([EXAMPLE]);
  opfs.put(`archie-demo-project/${file}`, record);
  shown = undefined;
  const before = opfs.dump();
  vi.resetModules();
  vi.doMock(part, () => { throw new Error("Failed to fetch dynamically imported module"); });
  try {
    expect(await boot()).toMatch(/didn't load, so your library was not opened\. Nothing is lost\./);
    expect(shown).toBeUndefined();
    expect(opfs.dump()).toBe(before);
    // A tab that only reads ends nothing, so it needs no such part.
    setWriterGate(() => false);
    expect(await boot()).toBeNull();
  } finally { vi.doUnmock(part); }
});

it("asks for the examples themselves only when it stores them, and starts with the old ones when they do not load", async () => {
  const load = vi.fn(async (): Promise<ExhibitMeta[]> => [EXAMPLE]), start = () => bootLibrary({
    examples: { ...examplesOf(EXAMPLE), load }, install: (meta) => { shown = meta; }, persist: async () => { await saveLibraryMeta(shown!); },
  });
  expect(await start()).toBeNull(); // the first start
  expect(shown!.exhibits).toEqual([EXAMPLE]);
  expect(await start()).toBeNull();
  expect(load).toHaveBeenCalledTimes(1);

  await saveLibraryMeta({ exhibits: [exhibit("example", 1, "ex-example.o1"), exhibit("mine", null, "ex-mine.o1")] });
  load.mockRejectedValueOnce(new Error("offline"));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(await start()).toBeNull();
  expect(shown!.exhibits.map((e) => [e.slug, e.seedVersion])).toEqual([["example", 1], ["mine", undefined]]);
  expect(await start()).toBeNull();
  expect(shown!.exhibits.map((e) => [e.slug, e.seedVersion])).toEqual([["example", 2], ["mine", undefined]]);
});

/** The part that a start fetches is lost once, and comes at the next start. */
const NOT_LOADED = /^Part of Archie didn't load, so your library was not opened\. Nothing is lost\./;
it("an old library stays as it was when the change of its ids does not load, and is changed whole at the next start", async () => {
  opfs.put(LIBRARY, JSON.stringify(OLD));
  const before = opfs.dump();
  vi.resetModules();
  vi.doMock("./migrate-ids.js", () => { throw new Error("Failed to fetch dynamically imported module"); });
  try {
    expect(await boot()).toMatch(NOT_LOADED);
    expect(shown).toBeUndefined();
    expect(opfs.dump()).toBe(before);
  } finally { vi.doUnmock("./migrate-ids.js"); }
  vi.resetModules();
  expect(await boot()).toBeNull();
  expect((JSON.parse(opfs.text(LIBRARY)!) as LibraryMeta).exhibits.map((e) => e.objects[0]!.id)).toEqual(["ex-example.o1", "ex-mine.o1"]);
});

it("a first start without the examples stores nothing, and the answer “new” waits for them", async () => {
  const session = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => void session.set(k, v), removeItem: (k: string) => void session.delete(k) });
  const start = (load: () => Promise<ExhibitMeta[]>) => bootLibrary({
    examples: { ...examplesOf(EXAMPLE), load }, install: (meta) => { shown = meta; }, persist: async () => { await saveLibraryMeta(shown!); },
  });
  const lost = async () => { throw new Error("offline"); }, here = async () => [EXAMPLE];
  expect(await start(lost)).toMatch(NOT_LOADED);
  expect(shown).toBeUndefined();
  expect(opfs.dump()).not.toContain("library.json");
  expect(await start(here)).toBeNull();
  expect(shown!.exhibits).toEqual([EXAMPLE]);

  opfs.put(LIBRARY, "");
  const damaged = opfs.dump();
  shown = undefined;
  startWith("new");
  expect(await start(lost)).toMatch(NOT_LOADED);
  expect(opfs.dump()).toBe(damaged);
  expect(await start(here)).toBeNull(); // the person is not asked again
  expect(shown!.exhibits).toEqual([EXAMPLE]);
});
