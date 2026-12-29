// A picture is turned and its item, or its exhibit, moves (ADR-0031, ADR-0033), in both orders, over the real store in memory.
// Only the drawing is not real.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AnnotationSession, MemoryFilesystem, WORKING_IRI_BASE as BASE, asClientId, canvasIdFor, collectFiles, publishLibrary, workingToLibrary, type FsDirectory, type Move, type PublishOptions } from "@render/core";
import type { BootLibraryDeps } from "./library-boot.js";
import type { Moved } from "./move-content.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { limitedFs, sizeOf, stubStore, watchedFs } from "./stub-store.js";
import type { Act } from "./undo-line.svelte.js";
import { examplesOf } from "./stub-examples.js";

const me = asClientId("me");
const scan = { id: "scan", label: "Scan", source: "/assets/scan.png", width: 400, height: 300 };
const RED = "xywh=pixel:10,20,50,40", RED_TURNED = "xywh=pixel:240,10,40,50";
const OLD = "exhibits/a", RENAME: Move[] = [{ from: { slug: "a" }, to: { slug: "post" } }], TO_B: Move[] = [{ from: { slug: "a", objectId: "scan" }, to: { slug: "b" } }];

let fs: MemoryFilesystem;
/** The bytes that this device has for the store. */
let space = Infinity;
beforeEach(async () => {
  space = Infinity;
  fs = new MemoryFilesystem();
  stubLocalStorage();
  vi.spyOn(console, "error").mockImplementation((...a) => { if (process.env.LOUD) console.log(...a); });
  vi.spyOn(console, "warn").mockImplementation((...a) => { if (process.env.LOUD) console.log(...a); });
  await put("library.json", JSON.stringify({ exhibits: [
    { id: "ex-a", slug: "a", title: "A", objects: [scan, { ...scan, id: "stays", source: "/assets/stays.png" }], sections: [{ id: "s", title: "One", objectId: "scan", start: RED }] },
    { id: "ex-b", slug: "b", title: "B", objects: [] },
  ] }));
  await put("id-scheme.json", JSON.stringify({ idScheme: 2 }));
  await put(`${OLD}/assets/scan.png`, "scan");
  await put(`${OLD}/assets/stays.png`, "stays");
  const p = await page();
  await p.open("a");
  p.session.session.createNote({ target: { type: "SpecificResource", source: canvasIdFor(BASE, "a", "scan"), selector: { type: "FragmentSelector", value: RED } }, body: [{ type: "TextualBody", value: "red" }] });
  p.session.markDirty();
  await p.session.save("a");
});

async function place(path: string, create = false): Promise<[FsDirectory, string]> {
  const names = ["archie-demo-project", ...path.split("/")], leaf = names.pop()!;
  let dir: FsDirectory = await fs.root();
  for (const n of names) dir = await dir.getDirectory(n, { create });
  return [dir, leaf];
}
async function put(path: string, text: string): Promise<void> {
  const [dir, leaf] = await place(path, true), w = await (await dir.getFile(leaf, { create: true })).writable();
  await w.write(text); await w.close();
}
const read = async (path: string): Promise<string | null> => { try { const [dir, leaf] = await place(path); return new TextDecoder().decode(await (await dir.getFile(leaf)).readable()); } catch { return null; } };
const media = async (slug: string): Promise<string[]> => { try { const [dir, leaf] = await place(`exhibits/${slug}/assets`), all: string[] = []; for await (const e of (await dir.getDirectory(leaf)).entries()) all.push(e.name.replace(/[0-9a-f]{8}\./, "#.")); return all.sort(); } catch { return []; } };

/** A page over what is stored. `on` hears of each change of the store before it happens, and can stop it. */
async function page(on: (change: string) => void = () => {}) {
  vi.resetModules();
  stubStore(limitedFs(watchedFs(fs, on), () => space));
  const queue = await import("./save-queue.svelte.js"), store = await import("./store.js"), turnsHere = await import("./turns-on-demand.js"), parts = await import("./move-content.js");
  const { createLibraryStore } = await import("./library-meta.svelte.js"), { createExhibitSession } = await import("./exhibit-session.svelte.js");
  const { createStructureSession } = await import("./structure-session.svelte.js"), { createUndoWire } = await import("./undo-wire.js"), { bootLibrary } = await import("./library-boot.js");
  const lib = createLibraryStore((await store.loadLibraryMeta())!), acts: Act[] = [], told: string[] = [];
  const structure = createStructureSession({ author: () => me, openStructDir: store.openExhibitStructureDir, enqueue: queue.enqueueSave, isTemplate: () => false, enabled: () => true });
  const session = createExhibitSession({ baseUrl: BASE, author: () => me, isTemplate: () => false, seedFor: () => null, markExhibitDirty: () => {}, autosaveToFolder: () => {}, touchBinding: () => {} });
  const wire = createUndoWire(() => session.session, () => session.markDirty());
  const draw = async (file: Blob, how: { rotate?: number }) => ({ blob: new Blob([`${await file.text()} turned ${how.rotate}`]), width: how.rotate! % 180 ? 300 : 400, height: how.rotate! % 180 ? 400 : 300 });
  const turns = turnsHere.turnsOnDemand({ baseUrl: BASE, author: () => me, lib, structure, session, wire, offerUndo: (act) => acts.push(act), tell: (m) => told.push(m), setPlate: () => {}, fileGone: () => {}, draw: draw as never });
  const library = {
    author: () => me, now: () => lib.meta, show: (meta: typeof lib.meta) => lib.setMeta(meta),
    close: async () => { await turns.idle(); if (session.openSlug) await session.save(session.openSlug); session.forgetCurrent(); structure.reset(); turns.forget(); return true; },
  };
  return {
    lib, session, structure, acts, told, turn: turns.turn, failed: queue.failedKeys,
    open: async (slug: string) => {
      await session.open("", { slug, objects: lib.meta.exhibits.find((x) => x.slug === slug)!.objects, resolveAssets: async () => {} });
      const e = lib.meta.exhibits.find((x) => x.slug === slug)!;
      await structure.ensureLoaded(slug, e.id, e.sections ?? []);
      await structure.flush(slug);
    },
    move: (moves: Move[]) => parts.moveContent(moves, library),
    back: (moved: Moved) => parts.moveBack(moved, library),
    /** What App.svelte does at a start. */
    start: async () => {
      const refused = await bootLibrary({ examples: examplesOf(), install: (meta) => lib.setMeta(meta), persist: () => lib.persist() } satisfies BootLibraryDeps);
      return refused ?? ((await turns.finish()).stuck ? "closed" : null);
    },
  };
}
/** Where the item is, which way its picture stands, and the box of its note there. */
async function stored() {
  const { exhibits } = JSON.parse((await read("library.json"))!) as { exhibits: { slug: string; objects: typeof scan[]; sections?: { start?: string }[] }[] };
  const e = exhibits.find((x) => x.objects.some((o) => o.id === "scan"))!, item = e.objects.find((o) => o.id === "scan")!;
  const store = await import("./store.js"), session = await AnnotationSession.load((await store.openExhibitAnnotationsDir(e.slug))!, () => me);
  const [note] = session.notes() as unknown as { target: { source: string; selector: { value: string } } }[];
  expect(session.notes()).toHaveLength(1);
  expect(note!.target.source).toBe(canvasIdFor(BASE, e.slug, "scan"));
  return { at: e.slug, stands: item.height === 400, picture: await read(`exhibits/${e.slug}${item.source}`), box: note!.target.selector.value, part: exhibits.find((x) => x.sections)!.sections![0]!.start };
}
const UPRIGHT = { stands: true, picture: "scan turned 90", box: RED_TURNED, part: RED_TURNED }, FIRST = { stands: false, picture: "scan", box: RED, part: RED };

it("an item that was turned moves as it stands, and Undo of the move brings it back turned", async () => {
  const p = await page();
  await p.open("a");
  expect(await p.turn("scan", 1)).toBeNull();
  const moved = await p.move(TO_B);
  expect(await stored()).toEqual({ at: "b", ...UPRIGHT });
  expect(await media("b")).toEqual(["scan-#.scan.png"]); // not the picture that nothing shows
  await p.back(moved);
  expect(await stored()).toEqual({ at: "a", ...UPRIGHT });
  await p.open("a");
  expect(await p.turn("scan", -1)).toBeNull(); // from the first file, which came back too
  expect(await stored()).toEqual({ at: "a", ...FIRST });
  expect(await (await page()).start()).toBeNull();
  expect(await media("a")).toEqual(["scan-#.scan.png", "stays.png"]);
});

it("an item that was moved turns where it is; Undo of the turn, and of the move, in this order and in the other", async () => {
  let p = await page();
  let moved = await p.move(TO_B);
  await p.open("b");
  expect(await p.turn("scan", 1)).toBeNull();
  // The section of A shows a part of an item that is not in A. It is not what this turn is about.
  expect(await stored()).toEqual({ at: "b", ...UPRIGHT, part: (await stored()).part });
  await p.acts[0]!.undo();
  expect(await stored()).toMatchObject({ at: "b", stands: false, picture: "scan", box: RED });
  await p.back(moved);
  expect(await stored()).toEqual({ at: "a", ...FIRST });

  p = await page();
  moved = await p.move(TO_B);
  await p.open("b");
  expect(await p.turn("scan", 1)).toBeNull();
  await p.back(moved);
  expect(await stored()).toMatchObject({ at: "a", stands: true, picture: "scan turned 90", box: RED_TURNED });
  expect(p.acts[0]!.message()).toBeNull(); // its item is not there now
  expect(await (await page()).start()).toBeNull();
  expect(await media("b")).toEqual([]);
});

it("the first picture of a turn goes at the next start, also when its exhibit has another address since", async () => {
  const p = await page();
  await p.open("a");
  await p.turn("scan", 1);
  await p.move(RENAME);
  expect(await media("post")).toHaveLength(3);
  expect(await (await page()).start()).toBeNull();
  expect(await stored()).toEqual({ at: "post", ...UPRIGHT });
  expect(await media("post")).toEqual(["scan-#.scan.png", "stays.png"]);
  expect(await read("turning.json")).toBeNull();
});

// The file name is what a list of details is matched by. A cast, because the item has the field only from the other branch on.
it("a turn and a move, and the way back of both, keep the name that the file had on disk; no copy for others has it", async () => {
  const FILE = "Brücke, 1. Mai.PNG";
  const nameIt = JSON.parse((await read("library.json"))!) as { exhibits: { objects: object[] }[] };
  Object.assign(nameIt.exhibits[0]!.objects[0]!, { fileName: FILE });
  await put("library.json", JSON.stringify(nameIt));
  const nameNow = async () => (JSON.parse((await read("library.json"))!) as { exhibits: { slug: string; objects: { id: string; fileName?: string }[] }[] }).exhibits.flatMap((e) => e.objects.flatMap((o) => (o.id === "scan" ? [e.slug, o.fileName] : [])));
  const copy = async (more: PublishOptions) => {
    const out = new MemoryFilesystem();
    await publishLibrary(out, workingToLibrary(JSON.parse((await read("library.json"))!) as never), () => [], { baseUrl: BASE, getAsset: async () => new Blob(["x"]), ...more });
    return JSON.stringify(await collectFiles(await out.root()));
  };
  const p = await page();
  await p.open("a");
  await p.turn("scan", 1);
  expect(await nameNow()).toEqual(["a", FILE]);
  const toB = await p.move(TO_B);
  expect(await nameNow()).toEqual(["b", FILE]);
  await p.open("b");
  await p.turn("scan", 1);
  expect(await nameNow()).toEqual(["b", FILE]);
  expect(await copy({ presentOnly: true })).not.toContain(FILE);
  await p.acts.at(-1)!.undo();
  await p.back(toB);
  expect(await nameNow()).toEqual(["a", FILE]);
  await p.move(RENAME);
  expect(await nameNow()).toEqual(["post", FILE]);
  expect(await (await page()).start()).toBeNull(); // the next start ends the turns
  expect(await nameNow()).toEqual(["post", FILE]);
});

/** A page that goes when this change of the store comes: nothing is written after it. */
async function stopAt(what: RegExp, act: (p: Awaited<ReturnType<typeof page>>) => Promise<unknown>, slug = "a"): Promise<void> {
  let ready = false, gone = false;
  const p = await page((change) => { if (gone || (gone = ready && what.test(change))) throw new Error("the page is gone"); });
  await p.open(slug);
  ready = true;
  await act(p).catch(() => {});
  expect(gone).toBe(true);
}
/** The picture is turned in library.json, and its notes are not, or the other way round. */
const halfTurned = (slug = "a") => stopAt(/annotations\//, (p) => p.turn("scan", 1), slug);
const openRecords = async () => [JSON.parse(await read("turning.json") ?? "[]").filter((t: { done?: true }) => !t.done).length, await read("moving.json") === null ? 0 : 1];

it("when both are open, the move ends first and takes the turn along; then the turn ends at the new address", async () => {
  await halfTurned();
  await stopAt(/remove .*exhibits\/a\//, (p) => p.move(RENAME)); // library.json has the new address, and the end of the move does not come
  expect(await openRecords()).toEqual([1, 1]);
  expect(await (await page()).start()).toBeNull();
  expect(await stored()).toEqual({ at: "post", ...UPRIGHT });
  await (await page()).start();
  expect([await read("turning.json"), await read("moving.json"), await media("a")]).toEqual([null, null, []]);
});

it("an item with a turn in the middle does not move, and no picture turns while a move is in the middle", async () => {
  await halfTurned();
  const before = await read("library.json");
  await expect((await page()).move(TO_B)).rejects.toThrow("not turned to the end, so nothing was moved");
  expect(await read("library.json")).toBe(before);
  await (await page()).start();
  await stopAt(/remove .*exhibits\/a\//, (p) => p.move(RENAME));
  const p = await page();
  await p.open("post");
  expect(await p.turn("scan", 1)).toContain("An earlier move in this library is not finished");
  expect(await stored()).toMatchObject({ at: "post", ...UPRIGHT });
});

it("the pass that brings all ids up to date waits until a move and a turn have ended", async () => {
  const scheme = async () => (JSON.parse((await read("id-scheme.json"))!) as { idScheme: number }).idScheme;
  await put("id-scheme.json", JSON.stringify({ idScheme: 1 }));
  await stopAt(/remove .*exhibits\/a\//, (p) => p.move(RENAME));
  // The end of the move fails at this start too.
  const stuck = await page((change) => { if (/remove .*exhibits\/a\//.test(change)) throw new Error("in use"); });
  expect(await stuck.start()).toBeNull();
  expect([await scheme(), (await openRecords())[1]]).toEqual([1, 1]);
  await (await page()).start(); // now it ends, and before the pass
  expect([await scheme(), (await openRecords())[1]]).toEqual([2, 0]);

  await put("id-scheme.json", JSON.stringify({ idScheme: 1 }));
  await halfTurned("post");
  expect((await openRecords())[0]).toBe(1);
  await (await page()).start(); // the turn ends after the library is read, so after the place of the pass
  expect([await scheme(), (await openRecords())[0]]).toEqual([1, 0]);
  await (await page()).start();
  expect(await scheme()).toBe(2);
});

/** A website of somebody, or a library of another tool, was opened: its notes have the addresses of there. */
const LIB = "https://example.org/lib/";
describe.each([["all notes have the address of another place", true], ["some notes have it, and some the working one", false]])("a library in which %s", (_, all) => {
  const AWAY = `${LIB}a/canvas/not-in-the-library`, ELSEWHERE = "https://elsewhere.example/a/canvas/scan-of-them";
  beforeEach(async () => {
    const p = await page();
    await p.open("a");
    const { session } = p.session, note = (value: string, target: string | object) => session.createNote({ target: target as never, body: [{ type: "TextualBody", value }] });
    const box = (value: string) => ({ type: "SpecificResource", source: canvasIdFor(BASE, "a", "scan"), selector: { type: "FragmentSelector", value } });
    session.editNote(note("first", box("xywh=pixel:0,0,20,30")), { target: box(RED) as never, body: [{ type: "TextualBody", value: "second" }] });
    note("whole", canvasIdFor(BASE, "a", "scan"));
    session.deleteNote(note("deleted", box(RED)));
    note("stays", canvasIdFor(BASE, "a", "stays"));
    note("away", AWAY);
    note("elsewhere", ELSEWHERE);
    p.session.markDirty();
    await p.session.save("a");
    const [dir, leaf] = await place(`${OLD}/annotations/history`);
    for await (const { name } of (await dir.getDirectory(leaf)).entries()) {
      const text = (await read(`${OLD}/annotations/history/${name}`))!;
      if (all || /"(second|deleted)"/.test(text)) await put(`${OLD}/annotations/history/${name}`, text.replaceAll(BASE, LIB));
    }
  });
  /** The place of each version that is stored, as it is in the file. */
  async function places(): Promise<string[]> {
    const found: string[] = [];
    for (const slug of ["a", "b", "post"]) {
      let dir: FsDirectory;
      try { const [parent, leaf] = await place(`exhibits/${slug}/annotations/history`); dir = await parent.getDirectory(leaf); } catch { continue; }
      for await (const { name } of dir.entries()) {
        const { items } = JSON.parse(new TextDecoder().decode(await (await dir.getFile(name)).readable())) as { items?: { target?: string | { source: string; selector: { value: string } } }[] };
        for (const { target } of items ?? []) if (target) found.push(`${slug}: ${typeof target === "string" ? target : `${target.source} ${target.selector.value}`}`);
      }
    }
    // Its item and its exhibit are the same after a turn or a move of the other item, so any later reading can correct it.
    return found.map((at) => at.replace(`a: ${LIB}a/canvas/stays`, `a: ${BASE}a/canvas/stays`)).sort();
  }
  /** What has to be stored: the scan's notes at `slug`, and the others where `rest` is. */
  const right = (slug: string, rest: string, red = RED, first = "xywh=pixel:0,0,20,30") => {
    const scan = `${slug}: ${BASE}${slug}/canvas/scan`;
    return [...[red, first, red, red, red].map((box) => `${scan} ${box}`), scan, `${rest}: ${BASE}${rest}/canvas/stays`, `${rest}: ${AWAY}`, `${rest}: ${ELSEWHERE}`].sort();
  };

  it("is stored like that", async () => { // of its own, because a failure here would look like the ones that are expected below
    expect((await places()).filter((at) => at.includes(LIB))).toHaveLength(all ? 7 : 5);
  });
  it("an item takes all of its notes to another exhibit, and Undo brings them back", async () => {
    const p = await page(), moved = await p.move(TO_B);
    expect(await places()).toEqual(right("b", "a"));
    await p.back(moved);
    expect(await places()).toEqual(right("a", "a"));
  });
  it("an exhibit gets another address with all of its notes, and Undo gives the first one back", async () => {
    const p = await page(), moved = await p.move(RENAME);
    expect(await places()).toEqual(right("post", "post"));
    await p.back(moved);
    expect(await places()).toEqual(right("a", "a"));
  });
  it("a picture turns with all of its notes, and Undo turns them back", async () => {
    const p = await page();
    await p.open("a");
    expect(await p.turn("scan", 1)).toBeNull();
    expect(await places()).toEqual(right("a", "a", RED_TURNED, "xywh=pixel:270,0,30,20"));
    expect(await p.acts[0]!.undo()).toBe(true);
    expect(await places()).toEqual(right("a", "a"));
  });
  it("the next start ends a turn for all of the notes", async () => {
    let gone = false;
    const p = await page((change) => { if (gone || change.includes("library.json") || change.includes("annotations")) { gone = true; throw new Error("the page is gone"); } });
    await p.open("a");
    await p.turn("scan", 1);
    expect(gone).toBe(true);
    expect(await (await page()).start()).toBeNull();
    expect(await places()).toEqual(right("a", "a", RED_TURNED, "xywh=pixel:270,0,30,20"));
  });
});

describe("a full device", () => {
  const TURNED = { stands: true, box: RED_TURNED, part: RED_TURNED }, AS_BEFORE = { stands: false, box: RED, part: RED };
  /** What a person sees in the exhibit: the picture that is there, its note, and its section. */
  async function seen(p: Awaited<ReturnType<typeof page>>) {
    if (p.session.openSlug !== "a") await p.open("a"); // else it is what the page shows now
    const e = p.lib.meta.exhibits.find((x) => x.slug === "a")!, item = e.objects.find((o) => o.id === "scan")!;
    expect(await read(`exhibits/a${item.source}`)).toMatch(item.height === 400 ? /^scan *turned 90/ : /^scan *$/);
    const boxes = new Set(p.session.session.entries.map((r) => (r.target as { selector: { value: string } }).selector.value));
    expect(boxes.size).toBe(1);
    return { stands: item.height === 400, box: [...boxes][0], part: e.sections![0]!.start };
  }
  async function begin(heavy = true) {
    const p = await page();
    await p.open("a");
    for (let i = 0; i < 6; i++) p.session.session.createNote({ target: { type: "SpecificResource", source: canvasIdFor(BASE, "a", "scan"), selector: { type: "FragmentSelector", value: RED } }, body: [{ type: "TextualBody", value: `more ${i}` }] });
    p.session.markDirty();
    await p.session.save("a");
    const [dir, name] = await place(`exhibits/a${scan.source}`), w = await (await dir.getFile(name)).writable();
    await w.write("scan" + " ".repeat(heavy ? 6000 : 0));
    await w.close();
    return copyOf(fs);
  }
  /** Close the page as a browser does: what is not stored is parked. */
  const leave = (p: Awaited<ReturnType<typeof page>>) => { p.lib.parkUnsaved(); p.session.parkUnstored(); p.session.cancelPendingSave(); };

  it("a turn that finds no room is taken back, and says so; the starts after it, still without room, show one state", async () => {
    const first = await begin(), used = await sizeOf(first), results = new Set<string>();
    for (let room = 0; room < 34_000; room += 450) {
      fs = await copyOf(first); stubLocalStorage(); space = Infinity;
      let p = await page();
      await p.open("a");
      space = used + room;
      const said = await p.turn("scan", 1);
      if (said !== null) expect(said).toContain("couldn't be stored");
      const now = said === null ? TURNED : AS_BEFORE;
      expect(await seen(p), `room ${room}`).toEqual(now);
      results.add(String(said === null));
      leave(p);
      for (let starts = 0; starts < 2; starts++) {
        p = await page();
        expect(await p.start(), `room ${room}`).toBeNull();
        expect(await seen(p), `room ${room}, a start`).toEqual(now);
        leave(p);
      }
      space = Infinity;
      expect(await (p = await page()).start()).toBeNull();
      expect(await seen(p)).toEqual(now);
      expect(await stored7()).toEqual(now);
      expect(await read("turning.json")).toBeNull();
    }
    expect([...results].sort()).toEqual(["false", "true"]);
  }, 120_000);

  it("no status says that notes are not stored when a turn is taken back and the store has them", async () => {
    const first = await begin(false), used = await sizeOf(first);
    let refused = 0, looked = 0;
    for (let room = 0; room < 12_000; room += 150) {
      fs = await copyOf(first); stubLocalStorage(); space = Infinity;
      const p = await page();
      await p.open("a");
      space = used + room;
      const look = p.session.isStoredAnyway; // App saves by itself, so a save can come in the moment when the turn looks at the store
      p.session.isStoredAnyway = (slug) => { looked++; void p.session.save(slug); return look(slug); };
      if (await p.turn("scan", 1) === null) continue;
      refused++;
      await p.session.save("a");
      expect(p.failed().filter((key) => key.startsWith("ann:")), `room ${room}`).toEqual([]);
      expect(p.session.dirty).toBe(false);
    }
    expect(refused).toBeGreaterThan(5);
    expect(looked).toBeGreaterThan(0);
  }, 60_000);

  it("the same for its Undo", async () => {
    const first = await begin();
    for (let room = 0; room < 12_000; room += 400) {
      fs = await copyOf(first); stubLocalStorage(); space = Infinity;
      let p = await page();
      await p.open("a");
      expect(await p.turn("scan", 1)).toBeNull();
      space = await sizeOf(fs) + room;
      const did = await p.acts[0]!.undo(), now = did ? AS_BEFORE : TURNED;
      expect(p.told.length).toBe(did ? 0 : 1);
      expect(await seen(p), `room ${room}`).toEqual(now);
      leave(p);
      p = await page();
      expect(await p.start(), `room ${room}`).toBeNull();
      expect(await seen(p), `room ${room}, a start`).toEqual(now);
    }
  }, 120_000);

  it("a picture that is too small to make room by its removal: what did not change needs no room", async () => {
    const first = await begin(false);
    for (let room = 0; room < 9_000; room += 150) {
      fs = await copyOf(first); stubLocalStorage(); space = Infinity;
      let p = await page();
      await p.open("a");
      expect(await p.turn("scan", 1)).toBeNull();
      space = await sizeOf(fs) + room;
      const did = await p.acts[0]!.undo(), now = did ? AS_BEFORE : TURNED;
      expect(await seen(p), `room ${room}`).toEqual(now);
      leave(p);
      for (let starts = 0; starts < 2; starts++) {
        expect(await (p = await page()).start(), `room ${room}`).toBeNull();
        expect(await seen(p), `room ${room}, a start`).toEqual(now);
        leave(p);
      }
      space = Infinity;
      expect(await (p = await page()).start()).toBeNull();
      expect(await seen(p), `room ${room}, with room`).toEqual(now);
    }
  }, 120_000);

  it("a page that goes at any moment of a turn without room: the next start shows one state, or does not open", async () => {
    const first = await begin(), used = await sizeOf(first);
    for (const room of [6_900, 8_200, 9_500, 12_000, 30_000]) for (const parks of [false, true]) for (let stop = 1, dead = true; dead; stop++) {
      fs = await copyOf(first); stubLocalStorage(); space = Infinity;
      let n = -Infinity;
      dead = false;
      let p = await page(() => { if (dead || ++n >= stop) { dead = true; throw new Error("the page is gone"); } });
      await p.open("a");
      space = used + room; n = 0;
      await p.turn("scan", 1).catch(() => {});
      if (parks) leave(p); else { p.session.cancelPendingSave(); stubLocalStorage(); }
      const at = `room ${room}, before change ${stop}, parks ${parks}`;
      for (let starts = 0; starts < 2; starts++) {
        p = await page();
        const refused = await p.start();
        if (refused === null) expect([TURNED, AS_BEFORE], at).toContainEqual(await seen(p));
        else expect(refused, at).toBe("closed");
        leave(p);
      }
      space = Infinity;
      expect(await (p = await page()).start()).toBeNull();
      expect([TURNED, AS_BEFORE], at).toContainEqual(await seen(p));
      expect(await stored7()).toEqual(await seen(p));
    }
  }, 240_000);

  it.each([["a move", TO_B, "b"], ["another address", RENAME, "post"]] as const)("%s, with a title that is not stored: the item, its picture and its notes are at one place at each start, and the title stays", async (_, moves, to) => {
    const first = await begin(), used = await sizeOf(first), ends = new Set<string>();
    /** Where the item is; its picture and all of its notes have to be there too, as the page finds them. */
    async function at(p: Awaited<ReturnType<typeof page>>) {
      const e = p.lib.meta.exhibits.find((x) => x.objects.some((o) => o.id === "scan"))!, item = e.objects.find((o) => o.id === "scan")!;
      await p.open(e.slug);
      expect(await read(`exhibits/${e.slug}${item.source}`)).toMatch(/^scan *$/);
      const canvas = canvasIdFor(BASE, e.slug, "scan");
      return { slug: e.slug, notes: p.session.session.entries.filter((r) => (r.target as { source: string }).source === canvas).length, title: p.lib.meta.title };
    }
    for (let room = 0; room < 22_000; room += 500) for (const stop of [Infinity, 4, 9, 14, 19, 24]) {
      fs = await copyOf(first); stubLocalStorage(); space = Infinity;
      let n = -Infinity, dead = false;
      let p = await page(() => { if (dead || ++n >= stop) { dead = true; throw new Error("the page is gone"); } });
      await p.open("a");
      space = used + room; n = 0;
      p.lib.patchLibrary({ title: "Typed" });
      const said = await p.move([...moves]).then(() => null, (e: Error) => e.message);
      const about = `room ${room}, before change ${stop}`;
      if (!dead) { ends.add(String(said)); expect((await at(p)).slug, about).toBe(said === null ? to : "a"); }
      leave(p);
      const slugs = new Set<string>();
      for (const more of [0, 0, Infinity]) {
        space = more || space;
        expect(await (p = await page()).start(), about).toBeNull();
        const now = await at(p);
        expect(now, about).toEqual({ slug: now.slug, notes: 7, title: "Typed" });
        slugs.add(now.slug);
        leave(p);
      }
      expect(slugs.size, about).toBe(1);
    }
    expect([...ends].sort()).toEqual([expect.stringContaining("Nothing was changed"), "null"]);
  }, 240_000);

  async function stored7() {
    const { exhibits } = JSON.parse((await read("library.json"))!) as { exhibits: { slug: string; objects: typeof scan[]; sections: { start: string }[] }[] };
    const [dir, leaf] = await place(`${OLD}/annotations/history`), boxes = new Set<string>();
    for await (const { name } of (await dir.getDirectory(leaf)).entries()) for (const box of (await read(`${OLD}/annotations/history/${name}`))!.match(/xywh=pixel:[\d,]+/g) ?? []) boxes.add(box);
    expect(boxes.size).toBe(1);
    return { stands: exhibits[0]!.objects[0]!.height === 400, box: [...boxes][0], part: exhibits[0]!.sections[0]!.start };
  }
});
async function copyOf(from: MemoryFilesystem): Promise<MemoryFilesystem> {
  const to = new MemoryFilesystem();
  const walk = async (a: FsDirectory, b: FsDirectory): Promise<void> => {
    for await (const { name, kind } of a.entries()) {
      if (kind === "directory") { await walk(await a.getDirectory(name), await b.getDirectory(name, { create: true })); continue; }
      const w = await (await b.getFile(name, { create: true })).writable();
      await w.write(await (await a.getFile(name)).readable()); await w.close();
    }
  };
  await walk(await from.root(), await to.root());
  return to;
}
