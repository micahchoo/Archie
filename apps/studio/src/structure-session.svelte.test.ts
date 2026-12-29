// structure-session (Archie-42f3): the reactive owner of the section rev-log. Default ON since the
// Archie-b0b1 enact; the flag survives as an emergency kill-switch ("0" → OFF).
// The FIRST describe is the kill-switch PIN (injected `enabled: () => false`): with the rev-log OFF the
// module is inert — it never opens the structure dir, never reads or writes the fs seam, and every read
// surface returns the do-nothing value, so the App's array-only behavior is untouched.
import { describe, it, expect } from "vitest";
import { createStructureSession, type StructureSessionDeps } from "./structure-session.svelte.js";
import { MemoryFilesystem, asClientId, asExhibitId, appendNew, readStructureReport, type AnnotationLog, type FsDirectory, type FsFile, type Section } from "@render/core";

const alice = asClientId("alice");
const sec = (id: string, title: string, objectId = "o1", rest: Partial<Section> = {}): Section => ({ id, title, objectId, ...rest });

/** Deps over a MemoryFilesystem, with call counters for the off-path pin. `flush()` awaits every
 *  enqueued write — schedulePersist is fire-and-forget (the real save queue serializes per key),
 *  so a test must drain the queue before reloading the backing store. */
function makeDeps(over: Partial<StructureSessionDeps> = {}) {
  const fs = new MemoryFilesystem();
  const counters = { openStructDir: 0, enqueue: 0 };
  let queue: Promise<void> = Promise.resolve();
  const deps: StructureSessionDeps = {
    author: () => alice,
    openStructDir: async (slug: string): Promise<FsDirectory | null> => {
      counters.openStructDir++;
      const root = await fs.root();
      return root.getDirectory(`structure-${slug}`, { create: true });
    },
    enqueue: (_key, _label, job) => {
      counters.enqueue++;
      queue = queue.then(job); // serialized, like the real save queue
      return queue.then(() => true);
    },
    isTemplate: () => false,
    enabled: () => true,
    ...over,
  };
  const flush = () => queue;
  return { fs, counters, deps, flush };
}

describe("structure-session — flag OFF is inert (the Archie-42f3 off-path pin)", () => {
  it("never touches the fs seam or the save queue; every surface returns the do-nothing value", async () => {
    const { counters, deps } = makeDeps({ enabled: () => false });
    const s = createStructureSession(deps);

    await s.ensureLoaded("ex", "ex-id", [sec("a", "A")]);
    const applied = s.apply("ex", "ex-id", [sec("a", "A"), sec("b", "B")]);

    expect(applied).toBeNull(); // caller keeps its own array — today's path, untouched
    expect(counters.openStructDir).toBe(0); // no structure/ dir opened or created
    expect(counters.enqueue).toBe(0); // nothing written
    expect(s.conflictedLocalIds("ex").size).toBe(0);
    const ann = appendNew([], { target: { type: "SpecificResource", source: "c", selector: { type: "FragmentSelector", value: "xywh=pixel:0,0,5,5" } }, lastEditor: alice, section: "a" }).log;
    expect(s.hiddenIds("ex", ann).size).toBe(0);
  });
});

describe("structure-session — flag ON: load / seed / apply / persist / reload", () => {
  it("says if a stored history got words that only library.json had; a first history is none, nor is one that has all", async () => {
    const { deps, flush } = makeDeps(), load = async (prose: string) => { const got = await createStructureSession(deps).ensureLoaded("ex", "ex-id", [sec("a", "A", "o1", { prose })]); await flush(); return got; };
    expect([await load("p"), await load("p"), await load("p, and more"), await load("p, and more")]).toEqual([false, false, true, false]);
  });

  it("seeds the log from a pre-revlog working array on first load, persists, and reloads it", async () => {
    const { counters, deps, flush } = makeDeps();
    const seed = [sec("a", "Alpha", "o1", { prose: "p" }), sec("b", "Beta", "o2")];

    const s1 = createStructureSession(deps);
    await s1.ensureLoaded("ex", "ex-id", seed);
    expect(counters.enqueue).toBeGreaterThan(0); // the seed reached disk
    // apply with the same array: idempotent (no growth), projection round-trips.
    const ws = s1.apply("ex", "ex-id", seed);
    expect(ws!.sections).toEqual(seed);
    await flush();

    // A second session over the SAME backing store (a reload) sees the persisted log — and does
    // NOT re-seed from the (possibly stale) array it is handed.
    const s2 = createStructureSession(deps);
    await s2.ensureLoaded("ex", "ex-id", []);
    const ws2 = s2.apply("ex", "ex-id", seed);
    expect(ws2!.sections).toEqual(seed);
  });

  it("apply appends + persists mutations; a reload projects the mutated structure", async () => {
    const { deps, flush } = makeDeps();
    const s1 = createStructureSession(deps);
    await s1.ensureLoaded("ex", "ex-id", [sec("a", "A"), sec("b", "B")]);
    s1.apply("ex", "ex-id", [sec("b", "B"), sec("a", "A retitled")]); // reorder + edit
    s1.apply("ex", "ex-id", [sec("b", "B")]); // delete a
    await flush();

    const s2 = createStructureSession(deps);
    await s2.ensureLoaded("ex", "ex-id", []);
    const ws = s2.apply("ex", "ex-id", [sec("b", "B")]);
    expect(ws!.sections).toEqual([sec("b", "B")]);
    expect(ws!.tombstoned.size).toBe(1); // a's tombstone survived the round trip
  });

  it("flush waits for an in-flight structure write before a caller reads the tree", async () => {
    const { deps, flush } = makeDeps();
    const s = createStructureSession(deps);
    await s.ensureLoaded("ex", "ex-id", [sec("a", "A")]);
    await flush();

    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    deps.enqueue = async (_key, _label, job) => { await gate; await job(); return true; };
    s.apply("ex", "ex-id", [sec("a", "A revised")]);

    let settled = false;
    const waiting = s.flush("ex").then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    release();
    await waiting;
    expect(settled).toBe(true);
  });

  it("reports a rejected structure write to the Save/Publish boundary", async () => {
    const { deps } = makeDeps({ enqueue: async () => false });
    const s = createStructureSession(deps);
    await s.ensureLoaded("ex", "ex-id", [sec("a", "A")]);
    s.apply("ex", "ex-id", [sec("a", "A revised")]);
    await expect(s.flush("ex")).rejects.toThrow("could not be stored");
  });

  it("hide-by-ancestry: notes attributed to a tombstoned section are hidden; others are not", async () => {
    const { deps } = makeDeps();
    const s = createStructureSession(deps);
    await s.ensureLoaded("ex", "ex-id", [sec("a", "A"), sec("b", "B")]);
    s.apply("ex", "ex-id", [sec("b", "B")]); // tombstone a

    const target = { type: "SpecificResource" as const, source: "c", selector: { type: "FragmentSelector" as const, value: "xywh=pixel:0,0,5,5" } };
    let ann: AnnotationLog = [];
    const r1 = appendNew(ann, { target, lastEditor: alice, section: "a" }); // attributed to the tombstoned section
    ann = r1.log;
    const r2 = appendNew(ann, { target, lastEditor: alice, section: "b" }); // live section
    ann = r2.log;
    const r3 = appendNew(ann, { target, lastEditor: alice }); // unattributed
    ann = r3.log;

    const hidden = s.hiddenIds("ex", ann);
    expect(hidden.has(r1.record.logicalId)).toBe(true);
    expect(hidden.has(r2.record.logicalId)).toBe(false);
    expect(hidden.has(r3.record.logicalId)).toBe(false);
  });

  it("a template slug stays in-memory: no dir opened, no writes, but the projection works", async () => {
    const { counters, deps } = makeDeps({ isTemplate: () => true });
    const s = createStructureSession(deps);
    await s.ensureLoaded("tmpl", "tmpl-id", [sec("a", "A")]);
    const ws = s.apply("tmpl", "tmpl-id", [sec("a", "A"), sec("b", "B")]);
    expect(ws!.sections.map((x) => x.id)).toEqual(["a", "b"]);
    expect(counters.openStructDir).toBe(0);
    expect(counters.enqueue).toBe(0);
  });
});

/** Pass-through over a real directory that lists every file written, and can refuse the first `fail` writes. */
interface WriteLog { names: string[]; fail: number }
function recordWrites(dir: FsDirectory, log: WriteLog): FsDirectory {
  const file = (name: string, f: FsFile): FsFile => ({
    readable: () => f.readable(),
    getFile: () => f.getFile(),
    size: () => f.size(),
    writable: async () => {
      if (log.fail > 0) { log.fail--; throw new Error("quota"); }
      log.names.push(name);
      return f.writable();
    },
  });
  return {
    getDirectory: async (name, opts) => recordWrites(await dir.getDirectory(name, opts), log),
    getFile: async (name, opts) => file(name, await dir.getFile(name, opts)),
    remove: (name) => dir.remove(name),
    entries: () => dir.entries(),
  };
}

describe("structure-session — opening an exhibit writes only what the open created", () => {
  const seed = [sec("a", "Alpha", "o1", { prose: "p" }), sec("b", "Beta", "o2")];

  /** One stored exhibit. Each `open` is a new page load: a new session over the same files. */
  async function store() {
    const raw = await (await new MemoryFilesystem().root()).getDirectory("structure", { create: true });
    async function open(sections: Section[], fail = 0): Promise<string[]> {
      const log: WriteLog = { names: [], fail };
      const s = createStructureSession({
        author: () => alice,
        openStructDir: async () => recordWrites(raw, log),
        enqueue: (_key, _label, job) => job().then(() => true, () => false), // never rejects, like the save queue
        isTemplate: () => false,
        enabled: () => true,
      });
      await s.ensureLoaded("ex", "ex-id", sections);
      await s.flush("ex").catch(() => {}); // a refused write is the case under test, not a test failure
      return log.names.sort();
    }
    const history = () => raw.getDirectory("history");
    const readText = async (name: string) => new TextDecoder().decode(await (await (await history()).getFile(name)).readable());
    async function writeText(name: string, text: string) {
      const w = await (await (await history()).getFile(name)).writable();
      await w.write(text);
      await w.close();
    }
    const titles = async () => (await readStructureReport(raw, "working", asExhibitId("ex-id"))).log.map((r) => r.title).sort();
    return { open, raw, readText, writeText, titles };
  }

  it("a first open writes the seed once: one page per section", async () => {
    const { open, titles } = await store();
    expect(await open(seed)).toEqual(["a.json", "b.json"]);
    expect(await titles()).toEqual(["Alpha", "Beta"]);
  });

  it("a later open of the stored history writes nothing", async () => {
    const { open } = await store();
    await open(seed);
    expect(await open(seed)).toEqual([]);
  });

  it("an item and a field this version cannot read are still in the file after an open", async () => {
    const { open, readText, writeText } = await store();
    await open(seed);
    const page = JSON.parse(await readText("a.json"));
    page.items[0].caption = "from a newer Archie";
    page.items.push({ localId: "a", rev: "newer", version: "a shape this version skips" });
    const newer = JSON.stringify(page, null, 2); // the layout writeStructure uses, so only lost data can differ
    await writeText("a.json", newer);

    await open(seed);
    expect(await readText("a.json")).toBe(newer);
  });

  it("a seed that was stored in part is completed by the next open", async () => {
    const { open, titles } = await store();
    await open(seed, 1); // the first page is refused
    expect(await titles()).toEqual(["Beta"]);

    await open(seed);
    expect(await titles()).toEqual(["Alpha", "Beta"]);
    expect(await open(seed)).toEqual([]);
  });

  it("words that a page put in the array only, when it closed, are in the history after an open, and a choice in Review keeps them", async () => {
    const { deps, flush } = makeDeps(), first = createStructureSession(deps);
    await first.ensureLoaded("ex", "ex-id", [sec("a", "A", "o1", { prose: "p" })]);
    await flush();
    const typed = [sec("a", "A", "o1", { prose: "p and more" })], next = createStructureSession(deps);
    await next.ensureLoaded("ex", "ex-id", typed);
    await flush();
    expect(next.change("ex", (log) => [...log])).toEqual(typed);
    const again = createStructureSession(deps);
    await again.ensureLoaded("ex", "ex-id", typed);
    expect(again.openLog("ex")!.map((v) => v.prose)).toEqual(["p", "p and more"]);
  });
  it("a deleted section is not taken for one that was never stored", async () => {
    const { open, raw, titles } = await store();
    await open(seed);
    const s = createStructureSession({
      author: () => alice, openStructDir: async () => raw, isTemplate: () => false, enabled: () => true,
      enqueue: (_key, _label, job) => job().then(() => true, () => false),
    });
    await s.ensureLoaded("ex", "ex-id", seed);
    s.apply("ex", "ex-id", [seed[1]!]);
    await s.flush("ex");
    // library.json is written apart from the log, so an open can still bring the older array.
    expect(await open(seed)).toEqual([]);
    expect(await titles()).toEqual(["Alpha", "Alpha", "Beta"]);
  });

  it("a store with no readable page is neither seeded over nor written", async () => {
    const { open, readText, writeText } = await store();
    await open(seed);
    await writeText("a.json", "{ torn");
    await writeText("b.json", "{ torn");

    expect(await open(seed)).toEqual([]);
    expect(await readText("a.json")).toBe("{ torn");
  });
});
