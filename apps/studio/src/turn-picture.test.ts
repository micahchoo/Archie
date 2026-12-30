// A picture is turned with all that has a place on it. Real stores over a store in memory; only the drawing is not real.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnnotationSession, MemoryFilesystem, asClientId, canvasIdFor, publishLibrary, workingToLibrary, type FsDirectory, type LogicalId } from "@render/core";
import type { TurnHereDeps } from "./turn-picture.js";
import { stubPictures } from "./fake-tauri-disk.js";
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
  const { turn, replace, idle } = turns.createPictureTurns({ ...core, session, wire, offerUndo: (act) => acts.push(act), tell: (m) => told.push(m), setPlate: () => {}, fileGone: (left) => gone.push(left.assetName!), draw: draw as never });
  const boxes = () => wire.notes().filter((r) => !r.deleted).map((r) => (r.target as { selector?: { value: string } }).selector?.value ?? "whole");
  return { lib, session, wire, structure, store, acts, told, gone, open, turn, replace, idle, boxes, finish: () => turns.finishTurns(core), now: () => lib.meta.exhibits[0]!.objects[0]! };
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
/** The record that a turn leaves for the next start. */
async function record(): Promise<{ done?: boolean }[] | null> {
  try { return JSON.parse(new TextDecoder().decode(await (await (await (await fs.root()).getDirectory("archie-demo-project")).getFile("turning.json")).readable())); } catch { return null; }
}
/** What is stored: the picture of the item, its boxes, and the part that the section shows, in both of its places. */
async function stored(p: Page) {
  const meta = (await p.store.loadLibraryMeta())!.exhibits[0]!, dir = (await p.store.openExhibitAnnotationsDir("a"))!;
  const session = await AnnotationSession.load(dir, () => me), placeOf = (r: { target: unknown }) => (r.target as { selector?: { value: string } }).selector?.value ?? "whole";
  await p.structure.ensureLoaded("a", meta.id, meta.sections ?? []);
  const o = meta.objects[0]!;
  return { size: `${o.width} × ${o.height}`, turned: o.source !== item.source, notes: session.notes().map(placeOf).sort(), versions: session.entries.map(placeOf).sort(), section: meta.sections![0]!.start, log: p.structure.openLog("a")!.filter((r) => r.objectId === "o1").map((r) => r.start) };
}
const OLD = { size: "400 × 300", turned: false, notes: ["whole", "xywh=pixel:10,20,50,40", "xywh=pixel:100,0,10,10"], versions: ["whole", "xywh=pixel:0,0,20,30", "xywh=pixel:0,0,20,30", "xywh=pixel:10,20,50,40", "xywh=pixel:100,0,10,10", "xywh=pixel:5,6,7,8"], section: "xywh=pixel:10,20,50,40", log: ["xywh=pixel:5,6,7,8", "xywh=pixel:10,20,50,40"] };
const NEW = { size: "300 × 400", turned: true, notes: ["whole", "xywh=pixel:240,10,40,50", "xywh=pixel:290,100,10,10"], versions: ["whole", "xywh=pixel:240,10,40,50", "xywh=pixel:270,0,30,20", "xywh=pixel:270,0,30,20", "xywh=pixel:286,5,8,7", "xywh=pixel:290,100,10,10"], section: "xywh=pixel:240,10,40,50", log: ["xywh=pixel:286,5,8,7", "xywh=pixel:240,10,40,50"] };

/** The library with three notes on the scan, stored. A note and a section had another place before, and one note is deleted. */
async function begin(): Promise<void> {
  const before = library();
  before.exhibits[0]!.sections[0]!.start = "xywh=pixel:5,6,7,8";
  await put("library.json", JSON.stringify(before));
  await put("exhibits/a/assets/o1-scan.png", "scan");
  await put("exhibits/a/assets-thumb/o1-scan.png", "small scan");
  const p = await page();
  await p.open();
  const red = p.wire.createNote({ target: box(5, 6, 7, 8), body: [{ type: "TextualBody", value: "red" }] });
  p.wire.editNote(red, { target: box(10, 20, 50, 40) });
  p.wire.createNote({ target: box(100, 0, 10, 10) });
  p.wire.createNote({ target: CANVAS });
  p.wire.deleteNote(p.wire.createNote({ target: box(0, 0, 20, 30) }));
  const { sections } = library().exhibits[0]!;
  p.structure.apply("a", "ex-a", sections);
  await p.structure.flush("a");
  await p.session.save("a");
  p.session.cancelPendingSave();
  await put("library.json", JSON.stringify(library()));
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
    expect(await record()).toBeNull();
    expect(await stored(p)).toEqual(NEW);
    // And after an Undo there is only the picture as it was.
    await p.open();
    await p.turn("o1", 1);
    await p.acts[0]!.undo();
    await (await page()).finish();
    expect(Object.keys(await files()).sort()).toEqual(["assets-original/o1-scan.png", "assets-thumb/o1-#.scan.png", "assets/o1-#.scan.png"]);
  });
});

const TEXT = { type: "SpecificResource" as const, source: CANVAS, selector: { type: "SvgSelector" as const, value: '<svg><text x="1" y="1">a</text></svg>' } };
describe("a turn is no edit (ADR-0033)", () => {
  it("every version keeps its id, its author and its time, and none is added; there and back is the same log", async () => {
    await begin();
    const p = await page();
    await p.open();
    const log = () => p.wire.entries.map(({ target: _, ...r }) => r), was = [log(), p.wire.entries], story = p.structure.openLog("a");
    await p.turn("o1", 1);
    expect(log()).toEqual(was[0]);
    expect(p.structure.openLog("a")!.map(({ start: _, ...r }) => r)).toEqual(story!.map(({ start: _, ...r }) => r));
    await p.acts[0]!.undo();
    expect([p.wire.entries, p.structure.openLog("a")]).toEqual([was[1], story]);
    expect(await stored(await page())).toEqual(OLD);
  });
  it("a note and a section with two versions are turned in both", async () => {
    await begin();
    const p = await page();
    await p.open();
    const note = p.wire.notes()[0]!;
    p.wire.editNote(note.logicalId, { target: box(1, 1, 1, 1) });
    p.wire.importChanges([...p.wire.entries.filter((r) => r.rev === note.rev), { ...note, rev: `${note.rev}x` as never, parent: note.rev, version: note.version + 1, target: box(2, 2, 2, 2) }]);
    expect(await p.turn("o1", 1)).toBeNull();
    expect(p.wire.conflictHeads(note.logicalId).map((r) => (r.target as ReturnType<typeof box>).selector.value).sort()).toEqual(["xywh=pixel:296,2,2,2", "xywh=pixel:298,1,1,1"]);
  });
  it("an Undo of what was done before the turn gives a place on the turned picture, and Redo too", async () => {
    await begin();
    const p = await page();
    await p.open();
    const id = p.wire.notes()[0]!.logicalId, at = () => (p.wire.notes().find((r) => r.logicalId === id)?.target as ReturnType<typeof box> | undefined)?.selector.value;
    const bulk = p.wire.changeNotes([id], () => ({ target: box(1, 2, 3, 4) })); // an act with its own Undo
    p.wire.editNote(id, { target: box(5, 5, 5, 5) });
    p.wire.deleteNote(id);
    await p.turn("o1", 1);
    p.wire.undo();
    expect(at()).toBe("xywh=pixel:290,5,5,5");
    p.wire.undo();
    expect(at()).toBe("xywh=pixel:294,1,4,3");
    p.wire.redo();
    expect(at()).toBe("xywh=pixel:290,5,5,5");
    p.wire.undo();
    bulk.undo();
    expect(at()).toBe("xywh=pixel:240,10,40,50");
  });
  it("a section that comes back after the turn shows the same part", async () => {
    await begin();
    const p = await page();
    await p.open();
    const { createSectionEdits } = await import("./section-edits.js");
    const undo: (() => unknown)[] = [], sections = () => p.lib.meta.exhibits[0]!.sections!;
    const edits = createSectionEdits({ sections, objects: () => p.lib.meta.exhibits[0]!.objects, write: (next) => { p.structure.apply("a", "ex-a", next); p.lib.patchExhibit("a", { sections: next }); }, offerUndo: (act) => undo.push(act.undo), show: () => {} });
    edits.showWhole("s1", "o1");
    edits.remove("s1");
    await p.turn("o1", 1);
    undo.pop()!();
    undo.pop()!();
    expect(sections()[0]!.start).toBe("xywh=pixel:240,10,40,50");
  });
});

it("path data and a transform do not stop a turn, also when only an earlier or a deleted version has them", async () => {
  await begin();
  const p = await page();
  await p.open();
  const svg = (value: string) => ({ ...TEXT, selector: { type: "SvgSelector" as const, value: `<svg>${value}</svg>` } }), say = (value: string) => [{ type: "TextualBody" as const, value }];
  const path = p.wire.createNote({ target: svg('<path d="M10,20l50,0l0,40z"/>'), body: say("Mirador") }), gone = p.wire.createNote({ target: svg('<rect x="10" y="20" width="50" height="40" transform="rotate(30 35 40)" />'), body: say("at an angle") });
  p.wire.editNote(path, { target: box(1, 1, 1, 1) });
  p.wire.deleteNote(gone);
  expect(await p.turn("o1", 1)).toBeNull();
  p.wire.undo();
  p.wire.undo();
  const at = (id: string) => (p.wire.notes().find((n) => n.logicalId === id)!.target as ReturnType<typeof svg>).selector.value;
  expect(at(path)).toBe('<svg><path d="M 280 10 L 280 60 L 240 60 Z"/></svg>');
  expect(at(gone)).toBe('<svg><rect x="240" y="10" width="40" height="50" transform="rotate(30 260 35)" /></svg>');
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
    expect(await record()).toBeNull();
  };
  it("a shape that cannot be turned", () => same("text", (p) => void p.wire.createNote({ target: TEXT, body: [{ type: "TextualBody", value: "odd one" }] }), "the shape of the note “odd one”. To turn the picture, add it again as a new item."));
  it("a shape that an earlier version had", () => same("old", (p) => {
    const id = p.wire.createNote({ target: TEXT, body: [{ type: "TextualBody", value: "was odd" }] });
    p.wire.editNote(id, { target: box(1, 1, 1, 1) });
  }, "an earlier version of the note “was odd”"));
  it("a shape of a deleted note", () => same("deleted", (p) => { p.wire.deleteNote(p.wire.createNote({ target: TEXT, body: [{ type: "TextualBody", value: "gone" }] })); }, "the deleted note “gone”"));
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
  it("no room for the record that the next start needs", async () => {
    await begin();
    const p = await page((change) => { if (change.startsWith("fill") && change.endsWith("/turning.json")) throw new DOMException("full", "QuotaExceededError"); });
    await p.open();
    expect(await p.turn("o1", 1)).toContain("couldn't be stored");
    expect(await stored(p)).toEqual(OLD);
    expect(Object.keys(await files()).sort()).toEqual(["assets-thumb/o1-scan.png", "assets/o1-scan.png"]);
    expect(await record()).toBeNull();
  });
  it("no room for the record of a second turn, also not for the first one again", async () => {
    await begin();
    let full = false;
    const p = await page((change) => { if (full && change.startsWith("fill") && change.endsWith("/turning.json")) throw new DOMException("full", "QuotaExceededError"); });
    await p.open();
    await p.turn("o1", 1);
    full = true;
    expect(await p.turn("o1", 1)).toContain("couldn't be stored");
    await p.acts[0]!.undo();
    expect(p.told).toEqual([expect.stringContaining("couldn't be stored")]);
    const next = await page();
    await next.finish();
    expect(await stored(next)).toEqual(NEW);
    expect(await next.store.readAssetBlob("a", next.now().source.slice(8))).not.toBeNull();
  });
});

it("a note that comes while the record is written is turned too, and the record knows it", async () => {
  await begin();
  let write: (() => void) | null = null;
  const p = await page((change) => { if (change === "fill archie-demo-project/turning.json") { write?.(); write = null; } });
  await p.open();
  write = () => { p.wire.createNote({ target: box(0, 0, 40, 50) }); };
  expect(await p.turn("o1", 1)).toBeNull();
  expect(p.boxes()).toContain("xywh=pixel:250,0,50,40");
  expect(p.boxes()).not.toContain("xywh=pixel:0,0,40,50");
  expect((await stored(p)).notes).toHaveLength(4);
});

it("the item keeps how many quarters it was turned to the right, for a copy from before the turn", async () => {
  await begin();
  const p = await page();
  await p.open();
  const said: (number | undefined)[] = [];
  for (const quarter of [-1, -1, 1, 1, 1] as const) { await p.turn("o1", quarter); said.push(p.now().turned); }
  expect(said).toEqual([3, 2, 3, undefined, 1]);
  expect("turned" in item).toBe(false);
  await p.acts.at(-1)!.undo();
  expect("turned" in p.now()).toBe(false);
});

it.each([false, true])("a page that goes at any moment leaves all of the old or all of the new; an older Archie left its list of notes: %s", async (old) => {
  await begin();
  if (old) await put("exhibits/a/annotations/heads.json", "");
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
    await p.turn("o1", 1).catch(() => {});
    if (parks) p.session.parkUnstored(); // a page that is closed can still do this; one that crashed cannot
    p.session.cancelPendingSave();
    if (!parks) local.clear(); // a browser that is killed loses its last seconds of localStorage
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
    expect(await record()).toBeNull();
    const { clearStopped } = await import("./storing.js");
    Object.assign(navigator, { locks: { query: async () => ({ held: [{ name: "archie.open-tab" }] }) } });
    await clearStopped(() => next.lib.meta);
    expect(Object.keys(await files()).sort(), `stopped before change ${stop}, parked: ${parks}`).toEqual(is.turned // no picture that nothing shows
      ? ["assets-original/o1-scan.png", "assets-thumb/o1-#.scan.png", "assets/o1-#.scan.png"] : ["assets-thumb/o1-scan.png", "assets/o1-scan.png"]);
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

describe("another file for an item", () => {
  /** As a browser: a picture of text "800x600 what". */
  beforeEach(() => stubPictures());
  afterEach(() => { vi.unstubAllGlobals(); });
  const scan = (text: string, name = "better scan.png", type = "image/png") => new File([text], name, { type });
  const never = vi.fn(async () => true);
  const large = "800x600 better";
  const LARGE = { size: "800 × 600", turned: true, notes: ["whole", "xywh=pixel:20,40,100,80", "xywh=pixel:200,0,20,20"], versions: ["whole", "xywh=pixel:0,0,40,60", "xywh=pixel:0,0,40,60", "xywh=pixel:10,12,14,16", "xywh=pixel:20,40,100,80", "xywh=pixel:200,0,20,20"], section: "xywh=pixel:20,40,100,80", log: ["xywh=pixel:10,12,14,16", "xywh=pixel:20,40,100,80"] };
  const opened = async () => { await begin(); const p = await page(); await p.open(); never.mockClear(); return p; };

  it("of the same shape: the item stays what it is, and every place keeps its share, without a question", async () => {
    const p = await opened(), before = { ...p.now(), label: "Cape", metadata: [{ property: "dcterms:date", label: "Date", value: "1890" }], requiredStatement: { label: "Credit", value: "A museum" }, fileName: "bad.png" };
    await p.lib.setObjects("a", [before, p.lib.meta.exhibits[0]!.objects[1]!]);
    expect(await p.replace("o1", scan(large), never)).toBeNull();
    expect(never).not.toHaveBeenCalled();
    expect(await stored(await page())).toEqual(LARGE);
    const { source, thumbnail: _t, width: _w, height: _h, fileName, replaced, asAdded, ...same } = p.now(), { source: _s, thumbnail: _tt, width: _ww, height: _hh, fileName: _f, ...was } = before;
    expect(same).toEqual(was);
    expect(fileName).toBe("better scan.png");
    expect(asAdded).toEqual({ width: 800, height: 600, type: "image/png", kept: true });
    expect(source).toBe(`/assets/o1-${replaced}.better_scan.png`);
    expect(p.lib.meta.exhibits[0]!.objects.map((o) => o.id)).toEqual(["o1", "o2"]);
    expect(p.lib.meta.exhibits[0]!.objects[1]!.source).toBe("/assets/o2-other.png");
    expect(p.gone).toEqual(["o1-scan.png"]);
    expect(p.wire.notes()).toHaveLength(3); // no new version of a note, so no conflict with a colleague's
  });

  it("Undo gives every place exactly as it was, Redo the new one, and a note from between comes along", async () => {
    const p = await opened();
    expect(await p.replace("o1", scan("333x250 odd"), never)).toBeNull();
    const there = await stored(p), [act] = p.acts;
    expect(act!.message()).toBe("Replaced the picture of “Scan”.");
    expect(await act!.undo()).toBe(true);
    expect(await stored(p)).toEqual(OLD);
    expect(act!.message()).toBeNull();
    act!.redo!();
    expect(act!.message()).toBe("Replaced the picture of “Scan”.");
    await p.idle();
    expect(await stored(p)).toEqual(there);
    p.wire.createNote({ target: box(33, 25, 100, 50) });
    expect(await act!.undo()).toBe(true);
    expect((await stored(p)).notes).toEqual([...OLD.notes, "xywh=pixel:40,30,120,60"].sort());
    expect((await files())["assets/o1-scan.png"]).toBe("scan");
    expect(Object.keys(await files()).filter((f) => f.startsWith("assets/"))).toHaveLength(2); // both, as long as Undo and Redo need them
  });

  it("the next start removes the file that no Undo can bring back", async () => {
    const p = await opened();
    await p.replace("o1", scan(large), never);
    const next = await page();
    await next.finish();
    const left = Object.keys(await files());
    expect(left).toContain("assets/o1-#.better_scan.png");
    expect(left.filter((name) => name.endsWith("/o1-scan.png"))).toEqual([]);
  });

  it("of another shape: says how many marks may need a correction, and a no changes nothing", async () => {
    const p = await opened(), asked: unknown[] = [], answer = (yes: boolean) => async (about: unknown) => { asked.push(about); return yes; }, before = await files();
    expect(await p.replace("o1", scan("400x600 tall"), answer(false))).toBeNull();
    expect(asked).toEqual([{ marks: 3, late: 0 }]); // two notes and a section: a note on all of it has no mark
    expect([await stored(p), await files(), p.acts.length]).toEqual([OLD, before, 0]);
    expect(await p.replace("o1", scan("400x600 tall"), answer(true))).toBeNull();
    expect((await stored(p)).notes).toEqual(["whole", "xywh=pixel:10,40,50,80", "xywh=pixel:100,0,10,20"]);
  });

  it.each([["a damaged file", scan("no picture"), /can't be read.*Nothing was changed/], ["a film", scan("x", "a.mp4", "video/mp4"), /is not a picture, so nothing was changed/]])("%s changes nothing", async (_, file, why) => {
    const p = await opened(), before = await files();
    expect(await p.replace("o1", file, never)).toMatch(why);
    expect([await stored(p), await files(), p.acts.length]).toEqual([OLD, before, 0]);
  });

  it("the turn of the old picture does not go on the new file, and a turn after it does", async () => {
    const p = await opened();
    await p.turn("o1", 1);
    expect(await p.replace("o1", scan("600x800 better"), never)).toBeNull();
    expect(p.now()).toMatchObject({ width: 600, height: 800, turned: 1 }); // how the places stand to those in a colleague's copy
    expect(p.now().provenance).toBeUndefined();
    expect(await (await p.store.readAssetBlob("a", p.now().source.slice(8)))!.text()).toBe("600x800 better");
    expect((await stored(p)).notes).toEqual(["whole", "xywh=pixel:480,20,80,100", "xywh=pixel:580,200,20,20"]);
  });

  it("a shorter recording: says which marks begin after its end, and no time changes", async () => {
    vi.doMock("./av-probe.js", () => ({ probeAvFile: async () => ({ duration: 5 }) }));
    const p = await opened(), asked: unknown[] = [], { width: _w, height: _h, thumbnail: _t, ...first } = p.now(), at = (value: string) => ({ type: "SpecificResource" as const, source: canvasIdFor(BASE, "a", "o2"), selector: { type: "FragmentSelector" as const, value } });
    await p.lib.setObjects("a", [p.now(), { ...first, id: "o2", source: "/assets/o2-other.wav", mediaType: "sound", duration: 10 }]);
    p.lib.patchExhibit("a", { sections: [] }); // the one on this item shows a box
    p.wire.createNote({ target: at("t=1,2") });
    p.wire.createNote({ target: at("t=8,9") });
    expect(await p.replace("o2", new File(["cut"], "cut.wav", { type: "audio/wav" }), async (about) => { asked.push(about); return true; })).toBeNull();
    expect(asked).toEqual([{ marks: 0, late: 1 }]);
    expect(p.lib.meta.exhibits[0]!.objects[1]).toMatchObject({ mediaType: "sound", duration: 5, fileName: "cut.wav" });
    expect(p.boxes()).toEqual(expect.arrayContaining(["t=1,2", "t=8,9"]));
    vi.doUnmock("./av-probe.js");
  });

  it("a page that stops in the middle: the next start ends it", async () => {
    await begin();
    let stops = 0;
    const p = await page((change) => { if (/library\.json/.test(change) && stops++ > 0) throw new Error("the page is gone"); });
    await p.open();
    void p.replace("o1", scan(large), never);
    await vi.waitFor(async () => expect((await record())?.length).toBe(1));
    await vi.waitFor(() => expect(stops).toBeGreaterThan(0));
    const next = await page();
    await next.finish();
    await next.open();
    const { size, notes, section } = await stored(next);
    expect([[LARGE.size, LARGE.notes, LARGE.section], [OLD.size, OLD.notes, OLD.section]]).toContainEqual([size, notes, section]);
  });
});
