// What the open page does around a move (moves.svelte.ts), over the real library, save queue and store.
import { beforeEach, expect, it, vi } from "vitest";
import { MemoryFilesystem, asClientId } from "@render/core";
import { createLibraryStore } from "./library-meta.svelte.js";
import { createMoves, type MovesDeps } from "./moves.svelte.js";
import { forgetLibraryForTests } from "./open-library.js";
import { resetSaveQueueForTests } from "./save-queue.svelte.js";
import type { ExhibitMeta } from "./store.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore } from "./stub-store.js";
import type { Act } from "./undo-line.svelte.js";

const item = (id: string) => ({ id, source: `https://example.org/${id}.jpg`, label: id });
const exhibit = (slug: string, ...items: string[]): ExhibitMeta => ({ id: `ex-${slug}`, slug, title: slug.toUpperCase(), objects: items.map(item) });
const body = { inert: false };

beforeEach(() => {
  resetSaveQueueForTests();
  forgetLibraryForTests();
  stubLocalStorage();
  stubStore(new MemoryFilesystem());
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("document", { body });
});

async function page(over: Partial<MovesDeps> = {}) {
  const lib = createLibraryStore({ exhibits: [exhibit("a", "one", "two"), exhibit("b", "three")] });
  await lib.persist();
  const acts: Act[] = [], folder: string[] = [], told: (string | null)[] = [];
  const state = { readOnly: false, tookOver: false, importing: false, copying: false, busy: false };
  const mark = (what: string) => (...of: unknown[]) => { folder.push([what, ...of.filter((o) => o !== undefined)].join(" ")); };
  const moves = createMoves({
    lib, author: () => asClientId("ada"), state: () => state,
    folder: () => ({ markExhibitRemoved: mark("gone"), markObjectRemoved: mark("gone"), markAssetsDirty: mark("media"), markExhibitDirty: mark("texts"), autosaveToFolder: async () => {}, namesInFolder: async () => (name) => name === "holiday" }),
    pause: () => () => {}, store: async () => true, forget: () => {}, follow: () => {}, reopen: async () => {},
    offer: (act) => { if (!acts.includes(act)) acts.push(act); }, show: () => {}, tell: (message) => { told.push(message); },
    create: async (title) => { const slug = title.toLowerCase(); await lib.addExhibit({ id: `ex-${slug}`, slug, title, objects: [] }); return slug; },
    remove: (slug) => lib.removeExhibits([slug]),
    ...over,
  });
  const now = () => Object.fromEntries(lib.meta.exhibits.map((e) => [e.slug, e.objects.map((o) => o.id).join()]));
  return { lib, moves, acts, folder, told, state, now };
}

it("an old address leads to the exhibit, in this visit and in a later one, and an item is found where it is", async () => {
  const { moves, lib } = await page();
  expect(await moves.rename("a", "c")).toBeNull();
  expect(await moves.rename("c", "d")).toBeNull();
  for (const slug of ["a", "c", "d"]) expect(moves.placeNow({ kind: "about", slug })).toEqual({ kind: "about", slug: "d" });
  expect(moves.placeNow({ kind: "editor", slug: "b", objectId: "one" })).toMatchObject({ slug: "d" });
  expect(moves.placeNow({ kind: "overview", slug: "never" })).toEqual({ kind: "overview", slug: "never" });
  const later = createMoves({ lib } as unknown as MovesDeps);
  expect(later.placeNow({ kind: "about", slug: "a" })).toEqual({ kind: "about", slug: "d" });
});

it("tells the linked folder, and refuses a name that the folder has", async () => {
  const { moves, folder } = await page();
  expect(await moves.rename("a", "holiday")).toContain("other files at this address");
  expect(folder).toEqual([]);
  await moves.rename("a", "c");
  expect(folder).toEqual(["gone a", "texts c", "media c"]);
});

it.each(["readOnly", "importing"] as const)("moves nothing while the page is %s, and makes no exhibit for it", async (why) => {
  const { moves, state, now } = await page(), before = now();
  state[why] = true;
  expect(await moves.moveItems([{ slug: "a", objectId: "one" }], { title: "New" })).toBeTruthy();
  expect(await moves.rename("a", "c")).toBeTruthy();
  expect(now()).toEqual(before);
});

it.each(["copying", "busy"] as const)("waits while the page is %s, says so, and goes on by itself, unless the person stops it", async (why) => {
  const { moves, state, now, acts } = await page(), before = now(), told: (string | null)[] = [];
  const stop = new AbortController(), wait = { signal: stop.signal, tell: (what: string | null) => { told.push(what); } };
  state[why] = true;
  const stopped = moves.moveItems([{ slug: "a", objectId: "one" }], { title: "New" }, wait);
  await vi.waitFor(() => expect(told).toEqual([expect.stringContaining("goes on by itself")]));
  expect([now(), moves.running, body.inert]).toEqual([before, false, false]);
  stop.abort();
  expect(await stopped).toBeTruthy();
  state[why] = false;
  expect(now()).toEqual(before);

  state[why] = true;
  const renamed = moves.rename("a", "c", { tell: wait.tell });
  await vi.waitFor(() => expect(told).toHaveLength(2));
  state[why] = false;
  expect(await renamed).toBeNull();
  expect(told.at(-1)).toBeNull(); // it waits no more
  expect(now()).toEqual({ c: "one,two", b: "three" });

  state[why] = true;
  const undone = acts[0]!.undo();
  await new Promise((r) => setTimeout(r, 20));
  expect(now()).toEqual({ c: "one,two", b: "three" });
  state[why] = false;
  expect(await undone).toBe(true);
  expect(now()).toEqual(before);
});
it("a wait ends when the page can move nothing any more", async () => {
  const { moves, state, now } = await page(), before = now();
  state.copying = true;
  const refused = moves.rename("a", "c", { tell: () => {} });
  await new Promise((r) => setTimeout(r, 20));
  state.readOnly = true;
  expect(await refused).toContain("read-only");
  expect(now()).toEqual(before);
});

it("Undo takes the new exhibit away, but not when it got something of its own since", async () => {
  const { moves, acts, now, lib } = await page(), before = now();
  const go = () => moves.moveItems([{ slug: "b", objectId: "three" }, { slug: "a", objectId: "one" }], { title: "New" });
  expect(await go()).toBeNull();
  expect(now()).toEqual({ a: "two", b: "", new: "one,three" });
  expect(acts[0]!.message()).toBe("Moved 2 items to “New”.");
  await acts[0]!.undo();
  expect(now()).toEqual(before);
  expect(acts[0]!.message()).toBeNull();
  await go();
  lib.patchExhibit("new", { summary: "Mine" });
  await lib.persist();
  await acts[1]!.undo();
  expect(now()).toEqual({ ...before, new: "" });
});

it("says that the exhibit which a hidden item left still has the name of its file, and nothing of an item that visitors see", async () => {
  const { moves, acts, lib } = await page();
  lib.setMeta({ ...lib.meta, exhibits: [{ ...exhibit("a"), title: "Letter Elm", objects: [{ ...item("one"), source: "/assets/one-Letter_Elm.jpg", hidden: true }, { ...item("two"), source: "/assets/two-Letter_Elm.jpg" }] }, exhibit("b")] });
  await moves.moveItems([{ slug: "a", objectId: "two" }], { slug: "b" });
  expect(acts[0]!.message()).toBe("Moved “two” to “B”.");
  await moves.moveItems([{ slug: "a", objectId: "one" }], { slug: "b" });
  expect(acts[1]!.message()).toBe("Moved “one” to “B”. The title of “Letter Elm” is still the name of a hidden file. Visitors see it.");
});

it("a move that cannot be made leaves no new exhibit, says why, and gives the page back", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { moves, now, acts } = await page({ store: async () => false }), before = now();
  expect(await moves.moveItems([{ slug: "a", objectId: "one" }], { title: "New" })).toContain("not stored yet");
  expect(now()).toEqual(before);
  expect([acts.length, body.inert, moves.running]).toEqual([0, false, false]);
});

it("says so when the part that moves did not load, and moves nothing", async () => {
  const { moves, lib } = await page();
  vi.doMock("./move-acts.js", () => { throw new Error("offline"); });
  try { expect(await moves.rename("a", "c")).toContain("did not load"); } finally { vi.doUnmock("./move-acts.js"); }
  expect(lib.meta.exhibits.map((e) => e.slug)).toEqual(["a", "b"]);
});
