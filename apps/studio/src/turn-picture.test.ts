// A picture is turned with all that has a place on it. Real stores over a store in memory; only the drawing is not real.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AnnotationSession, MemoryFilesystem, asClientId, canvasIdFor, publishLibrary, workingToLibrary, type FsDirectory, type LogicalId } from "@render/core";
import type { TurnHereDeps } from "./turn-picture.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore, watchedFs } from "./stub-store.js";

const BASE = "https://x.example/", CANVAS = canvasIdFor(BASE, "a", "o1");
const me = asClientId("me");
const box = (x: number, y: number, w: number, h: number, canvas = CANVAS) => ({ type: "SpecificResource" as const, source: canvas, selector: { type: "FragmentSelector" as const, value: `xywh=pixel:${x},${y},${w},${h}` } });
const item = { id: "o1", label: "Scan", source: "/assets/o1-scan.png", width: 400, height: 300, thumbnail: "/assets-thumb/o1-scan.png" };
const library = () => ({ exhibits: [{ id: "ex-a", slug: "a", title: "A", objects: [{ ...item }, { ...item, id: "o2", source: "/assets/o2-other.png", thumbnail: "/assets-thumb/o2-other.png" }],
  sections: [{ id: "s1", title: "One", objectId: "o1", start: "xywh=pixel:10,20,50,40" }, { id: "s2", title: "Two", objectId: "o2", start: "xywh=pixel:10,20,50,40" }] }] });

let fs: MemoryFilesystem, local: Map<string, string>;
beforeEach(() => { fs = new MemoryFilesystem(); local = stubLocalStorage(); vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); });

/** A drawn picture says what it was drawn from, and has its size swapped. */
const draw = vi.fn(async (file: Blob, how: { rotate?: number }) => {
  const [w, h] = how.rotate! % 180 ? [300, 400] : [400, 300];
  return { blob: new Blob([`${await file.text()} turned ${how.rotate}`]), width: w, height: h, thumb: new Blob(["small"]) };
});

/** A page that opened the library, with exhibit A open. `on` hears of each change of the store before it happens. */
async function page(on: (change: string) => void = () => {}) {
  vi.resetModules();
  stubStore(watchedFs(fs, on));
  const queue = await import("./save-queue.svelte.js");
  const store = await import("./store.js");
  const { createLibraryStore } = await import("./library-meta.svelte.js");
  const { createExhibitSession } = await import("./exhibit-session.svelte.js");
  const { createStructureSession } = await import("./structure-session.svelte.js");
  const { createUndoWire } = await import("./undo-wire.js");
  const turns = await import("./turn-picture.js");
  const meta = (await store.loadLibraryMeta()) ?? library();
  const lib = createLibraryStore(meta as never);
  const structure = createStructureSession({ author: () => me, openStructDir: store.openExhibitStructureDir, enqueue: queue.enqueueSave, isTemplate: () => false, enabled: () => true });
  const core = { baseUrl: BASE, author: () => me, lib, structure };
  const session = createExhibitSession({ baseUrl: BASE, author: () => me, isTemplate: () => false, seedFor: () => null, markExhibitDirty: () => {}, autosaveToFolder: () => {}, touchBinding: () => {} });
  const wire = createUndoWire(() => session.session, () => session.markDirty());
  const acts: Parameters<TurnHereDeps["offerUndo"]>[0][] = [], told: string[] = [], gone: string[] = [];
  const open = async () => {
    await session.open("", { slug: "a", resolveAssets: async () => {} });
    const ex = lib.meta.exhibits[0]!;
    await structure.ensureLoaded("a", ex.id, ex.sections ?? []);
    await structure.flush("a");
  };
  const { turn } = turns.createPictureTurns({ ...core, session, wire, offerUndo: (act) => acts.push(act), tell: (m) => told.push(m), setPlate: () => {}, fileGone: (_s, _i, name) => gone.push(name), draw: draw as never });
  const boxes = () => wire.notes().filter((r) => !r.deleted).map((r) => (r.target as { selector?: { value: string } }).selector?.value ?? "whole");
  return { lib, session, wire, structure, store, acts, told, gone, open, turn, boxes, finish: () => turns.finishTurns(core), now: () => lib.meta.exhibits[0]!.objects[0]! };
}
type Page = Awaited<ReturnType<typeof page>>;
const put = async (path: string, text: string) => {
  const names = ["archie-demo-project", ...path.split("/")], leaf = names.pop()!;
  let dir: FsDirectory = await fs.root();
  for (const n of names) dir = await dir.getDirectory(n, { create: true });
  const w = await (await dir.getFile(leaf, { create: true })).writable();
  await w.write(text); await w.close();
};
/** Every media file and what is in it. */
async function files(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const sub of ["assets", "assets-thumb", "assets-original"]) {
    let dir: FsDirectory = await fs.root();
    try { for (const n of ["archie-demo-project", "exhibits", "a", sub]) dir = await dir.getDirectory(n); } catch { continue; }
    for await (const e of dir.entries()) out[`${sub}/${e.name.replace(/[0-9a-f]{8}\./, "#.")}`] = new TextDecoder().decode(await (await dir.getFile(e.name)).readable());
  }
  return out;
}
/** What is stored: the picture of the item, its boxes, and the part that the section shows, in both of its places. */
async function stored(p: Page) {
  const meta = (await p.store.loadLibraryMeta())!.exhibits[0]!, dir = (await p.store.openExhibitAnnotationsDir("a"))!;
  const notes = (await AnnotationSession.load(dir, () => me)).notes().map((r) => (r.target as { selector?: { value: string } }).selector?.value ?? "whole");
  await p.structure.ensureLoaded("a", meta.id, meta.sections ?? []);
  const o = meta.objects[0]!;
  return { size: `${o.width} × ${o.height}`, turned: o.source !== item.source, notes: notes.sort(), section: meta.sections![0]!.start, log: p.structure.openLog("a")!.filter((r) => r.title === "One").at(-1)!.start };
}
const OLD = { size: "400 × 300", turned: false, notes: ["whole", "xywh=pixel:10,20,50,40", "xywh=pixel:100,0,10,10"], section: "xywh=pixel:10,20,50,40", log: "xywh=pixel:10,20,50,40" };
const NEW = { size: "300 × 400", turned: true, notes: ["whole", "xywh=pixel:240,10,40,50", "xywh=pixel:290,100,10,10"], section: "xywh=pixel:240,10,40,50", log: "xywh=pixel:240,10,40,50" };

/** The library with three notes on the scan, stored. */
async function begin(): Promise<void> {
  await put("library.json", JSON.stringify(library()));
  await put("exhibits/a/assets/o1-scan.png", "scan");
  await put("exhibits/a/assets-thumb/o1-scan.png", "small scan");
  const p = await page();
  await p.open();
  p.wire.createNote({ target: box(10, 20, 50, 40), body: [{ type: "TextualBody", value: "red" }] });
  p.wire.createNote({ target: box(100, 0, 10, 10) });
  p.wire.createNote({ target: CANVAS });
  await p.session.save("a");
  p.session.cancelPendingSave();
}

describe("a turn", () => {
  it("is stored for the picture, its notes and its sections, and leaves the other item", async () => {
    await begin();
    const p = await page();
    await p.open();
    expect(await stored(p)).toEqual(OLD);
    expect(await p.turn("o1", 1)).toBeNull();
    expect(await stored(await page())).toEqual(NEW);
    expect(p.lib.meta.exhibits[0]!.sections![1]!.start).toBe("xywh=pixel:10,20,50,40");
    expect(p.lib.meta.exhibits[0]!.objects[1]!.source).toBe("/assets/o2-other.png");
    expect(p.gone).toEqual(["o1-scan.png"]);
    expect(await files()).toEqual({ "assets/o1-scan.png": "scan", "assets/o1-#.scan.png": "scan turned 90", "assets-thumb/o1-scan.png": "small scan", "assets-thumb/o1-#.scan.png": "small", "assets-original/o1-scan.png": "scan" });
  });

  it("draws each time from the first file, and gives that file itself after four", async () => {
    await begin();
    const p = await page();
    await p.open();
    const made: string[] = [];
    for (let i = 0; i < 4; i++) {
      expect(await p.turn("o1", 1)).toBeNull();
      made.push(await (await p.store.readAssetBlob("a", p.now().source.slice(8)))!.text());
    }
    expect(made).toEqual(["scan turned 90", "scan turned 180", "scan turned 270", "scan"]);
    expect(p.now()).toMatchObject({ width: 400, height: 300 });
    expect(p.now().provenance).toBeUndefined();
    expect((await stored(p)).notes).toEqual(OLD.notes);
  });

  it("starts from the phone photo itself, on top of what its camera says", async () => {
    await begin();
    const p = await page();
    await p.open();
    await p.lib.setObjects("a", [{ ...p.now(), provenance: { exifOrientation: 6, transform: { flipX: false, flipY: false, rotate: 90, swapsAxes: true }, originalName: "o1-phone.jpg" } }]);
    await put("exhibits/a/assets-original/o1-phone.jpg", "phone");
    await p.turn("o1", -1);
    expect((await files())["assets/o1-#.scan.png"]).toBe("phone turned 270"); // the drawing is upright by itself
    expect(p.now().provenance).toEqual({ exifOrientation: 6, transform: { flipX: false, flipY: false, rotate: 0, swapsAxes: false }, originalName: "o1-phone.jpg" });
  });

  it("twice quickly turns twice", async () => {
    await begin();
    const p = await page();
    await p.open();
    expect(await Promise.all([p.turn("o1", 1), p.turn("o1", 1)])).toEqual([null, null]);
    expect(p.boxes()).toEqual(["xywh=pixel:340,240,50,40", "xywh=pixel:290,290,10,10", "whole"]);
  });

  it("Undo turns back all that is there then, also a note that was made or moved since", async () => {
    await begin();
    const p = await page();
    await p.open();
    await p.turn("o1", 1);
    const [first] = p.wire.notes();
    p.wire.editNote(first!.logicalId as LogicalId, { target: box(0, 0, 40, 50) });
    p.wire.createNote({ target: box(240, 10, 40, 50) });
    expect(p.acts[0]!.message()).toBe("Turned “Scan” to the right.");
    expect(await p.acts[0]!.undo()).toBe(true);
    expect(p.acts[0]!.message()).toBeNull();
    expect(p.now()).toEqual(item);
    expect(p.boxes()).toEqual(["xywh=pixel:0,260,50,40", "xywh=pixel:100,0,10,10", "whole", "xywh=pixel:10,20,50,40"]);
    expect((await stored(p)).turned).toBe(false);
  });

  it("the next start removes the picture that nothing shows, and keeps the first file", async () => {
    await begin();
    let p = await page();
    await p.open();
    await p.turn("o1", 1);
    await (p = await page()).finish();
    expect(Object.keys(await files()).sort()).toEqual(["assets-original/o1-scan.png", "assets-thumb/o1-#.scan.png", "assets/o1-#.scan.png"]);
    expect([...local.keys()].filter((k) => k.includes("turn"))).toEqual([]);
    expect(await stored(p)).toEqual(NEW);
    // And after an Undo there is only the picture as it was.
    await p.open();
    await p.turn("o1", 1);
    await p.acts[0]!.undo();
    await (await page()).finish();
    expect(Object.keys(await files()).sort()).toEqual(["assets-original/o1-scan.png", "assets-thumb/o1-#.scan.png", "assets/o1-#.scan.png"]);
  });
});

describe("what it does not do changes nothing", () => {
  const same = async (before: string, prepare: (p: Page) => Promise<void> | void, say: string) => {
    await begin();
    const p = await page();
    await p.open();
    await prepare(p);
    await p.session.save("a");
    const was = [await stored(p), await files(), p.boxes()];
    expect(await p.turn("o1", 1), before).toContain(say);
    expect([await stored(p), await files(), p.boxes()]).toEqual(was);
    expect(p.acts).toEqual([]);
    expect([...local.keys()].filter((k) => k.includes("turn"))).toEqual([]);
  };
  it("a shape that cannot be turned", () => same("path", (p) => void p.wire.createNote({ target: { type: "SpecificResource", source: CANVAS, selector: { type: "SvgSelector", value: '<svg><path d="M0 0"/></svg>' } }, body: [{ type: "TextualBody", value: "odd one" }] }), "“odd one”"));
  it("a note with two versions", () => same("two", (p) => {
    const note = p.wire.notes()[0]!;
    p.wire.editNote(note.logicalId, { target: box(1, 1, 1, 1) });
    p.wire.importChanges([...p.wire.entries.filter((r) => r.rev === note.rev), { ...note, rev: `${note.rev}x` as never, parent: note.rev, version: 2, target: box(2, 2, 2, 2) }]);
    expect(p.wire.conflicts()).toHaveLength(1);
  }, "two versions"));
  it("a section that shows a part that Archie cannot read", () => same("start", async (p) => { p.lib.patchExhibit("a", { sections: [{ id: "s1", title: "One", objectId: "o1", start: "xywh=1,2" }] }); await p.lib.persist(); }, "“One”"));
  it("a picture that cannot be drawn", () => same("draw", () => void draw.mockRejectedValueOnce(new Error("damaged")), "couldn't read"));
  it("no room for the picture, or for the kept file", async () => {
    for (const place of ["assets/", "assets-original/"]) {
      fs = new MemoryFilesystem(); local.clear();
      await begin();
      const p = await page((change) => { if (change.startsWith("fill") && change.includes(`/${place}`)) throw new DOMException("full", "QuotaExceededError"); });
      await p.open();
      expect(await p.turn("o1", 1)).toContain("couldn't be stored");
      expect(await stored(p)).toEqual(OLD);
      expect(p.boxes()).toEqual(["xywh=pixel:10,20,50,40", "xywh=pixel:100,0,10,10", "whole"]);
    }
  });
  it("no room for the line that the next start needs", async () => {
    await begin();
    const p = await page();
    await p.open();
    localStorage.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
    expect(await p.turn("o1", 1)).toContain("couldn't be stored");
    expect(await stored(p)).toEqual(OLD);
    expect(Object.keys(await files()).sort()).toEqual(["assets-thumb/o1-scan.png", "assets/o1-scan.png"]);
  });
});

it("a page that goes at any moment leaves all of the old or all of the new", async () => {
  await begin();
  const start = fs, seen = new Set<string>();
  let changes = 0;
  {
    fs = await copy(start);
    const p = await page(() => { changes++; });
    await p.open();
    changes = 0;
    await p.turn("o1", 1);
  }
  expect(changes).toBeGreaterThan(8);
  for (let stop = 1; stop <= changes + 1; stop++) for (const parks of [false, true]) {
    fs = await copy(start);
    local.clear();
    let n = -Infinity, dead = false;
    const p = await page(() => { if (dead || ++n >= stop) { dead = true; throw new Error("the page is gone"); } });
    await p.open();
    n = 0;
    await p.turn("o1", 1);
    if (parks) p.session.parkUnstored(); // a page that is closed can still do this; one that crashed cannot
    p.session.cancelPendingSave();
    // The next start, as App does it: what was parked first.
    const next = await page();
    const { restoreParkedNotes } = await import("./parked-notes.js");
    await restoreParkedNotes("a", (await next.store.openExhibitAnnotationsDir("a"))!, () => me, BASE);
    await next.finish();
    const is = await stored(next);
    expect([OLD, NEW], `stopped before change ${stop}, parked: ${parks}`).toContainEqual(is);
    seen.add(is.size);
    const { source } = next.now(); // and the picture that the item shows is there
    expect(await next.store.readAssetBlob("a", source.slice(8))).not.toBeNull();
    await next.open();
    expect(next.wire.conflicts()).toEqual([]);
  }
  expect([...seen].sort()).toEqual([NEW.size, OLD.size]);
}, 60_000);
async function copy(from: MemoryFilesystem): Promise<MemoryFilesystem> {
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

it("the first file is in no copy for others, not even by name", async () => {
  await begin();
  const p = await page();
  await p.open();
  await p.turn("o1", 1);
  const out = new MemoryFilesystem();
  await publishLibrary(out, workingToLibrary(p.lib.meta as never), () => p.wire.entries, { baseUrl: BASE, getAsset: async (_s, name) => p.store.readAssetBlob("a", name) });
  const all: string[] = [];
  const walk = async (dir: FsDirectory, at: string): Promise<void> => {
    for await (const { name, kind } of dir.entries()) {
      if (kind === "directory") await walk(await dir.getDirectory(name), `${at}${name}/`);
      else all.push(`${at}${name}`, new TextDecoder().decode(await (await dir.getFile(name)).readable()));
    }
  };
  await walk(await out.root(), "");
  expect(all.join("\n")).toContain("scan turned 90");
  expect(all.join("\n")).not.toContain("assets-original");
  expect(all.join("\n")).not.toContain("o1-scan.png");
});
