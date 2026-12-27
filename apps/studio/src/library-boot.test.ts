// What a start does to the stored library, over the real store. App.svelte claims the writer role first.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bootLibrary } from "./library-boot.js";
import { resetSaveQueueForTests, setWriterGate } from "./save-queue.svelte.js";
import { saveLibraryMeta, type ExhibitMeta, type LibraryMeta } from "./store.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubOpfs } from "./stub-opfs.js";

const LIBRARY = "archie-demo-project/library.json";
const exhibit = (slug: string, seedVersion: number, objectId: string) =>
  ({ id: `ex-${slug}`, slug, title: slug, seedVersion, objects: [{ id: objectId, source: "/m.png", label: "m", width: 4, height: 4 }] }) as unknown as ExhibitMeta;
const EXAMPLE = exhibit("example", 2, "ex-example.o1");
/** Written before object ids named their exhibit, and with an older version of the bundled example. */
const OLD: LibraryMeta = { exhibits: [exhibit("example", 1, "o1"), exhibit("mine", 0, "o1")] };

let opfs: ReturnType<typeof stubOpfs>;
let shown: LibraryMeta | undefined;
const boot = () => bootLibrary({
  defaults: [EXAMPLE],
  install: (meta) => { shown = meta; },
  persist: async () => { await saveLibraryMeta(shown ?? { exhibits: [EXAMPLE] }); },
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
  expect(stored.exhibits.map((e) => [e.slug, e.objects[0]!.id, e.seedVersion])).toEqual([["example", "ex-example.o1", 2], ["mine", "ex-mine.o1", 0]]);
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
