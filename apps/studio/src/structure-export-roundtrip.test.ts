// The section history over the real seams: author A publishes to an `.archie.zip`, author B opens it
// (openArchieLibrary, loadLibrary, replaceProjectFrom), and the history of A's sections is there. Then: what a
// publish does with a history that is damaged.
import { describe, it, expect, vi, beforeEach, type MockInstance } from "vitest";
import {
  MemoryFilesystem,
  appendEditSection,
  appendNewSection,
  asClientId,
  asExhibitId,
  libraryToZip,
  loadLibrary,
  openArchieLibrary,
  readStructureReport,
  sectionKey,
  writeStructure,
  asLibraryId,
  asObjectId,
  collectFiles,
  type FsDirectory,
  type Library,
  type SectionLog,
  type WorkingExhibitMeta,
  workingToLibrary,
} from "@render/core";
import { headsNow, workingStructure } from "./structure-reconcile.js";
import { createIngestFlows } from "./ingest-flows.js";
import { replaceCtx } from "./fake-ingest-context.js";
import { forgetLibraryForTests } from "./open-library.js";
import { stubStore } from "./stub-store.js";
import { createPublishFlows, type PublishDeps } from "./publish-flows.svelte.js";

const h = vi.hoisted(() => ({
  /** Non-creating publish-side probe (openExhibitStructureDirIfExists) — null = no persisted log. */
  openStructRO: null as null | ((slug: string) => Promise<unknown>),
}));
vi.mock("./store.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./store.js")>()),
  openExhibitStructureDirIfExists: async (slug: string) => (h.openStructRO ? h.openStructRO(slug) : null),
}));

const alice = asClientId("alice");
const bob = asClientId("bob");
const SLUG = "voynich";
// loadLibrary recovers exhibit ids AS slugs, and on-disk structure pages carry only localIds —
// so the slug-derived id is the ONE id both sides of the merge recompose their SectionKeys under.
const exId = asExhibitId(SLUG);
const k1 = sectionKey(exId, "s1");

/** The shared-history fork: one base section, then A and B edit it CONCURRENTLY. */
function forkedLogs(): { authorA: SectionLog; authorB: SectionLog } {
  const base = appendNewSection([], { key: k1, order: "i", objectId: "o1", title: "Intro", lastEditor: alice, now: 1 }).log;
  return {
    authorA: appendEditSection(base, k1, { title: "Intro (A's take)", lastEditor: alice, now: 2 }).log,
    authorB: appendEditSection(base, k1, { title: "Intro (B's take)", lastEditor: bob, now: 3 }).log,
  };
}

/** Author A's library — same exhibit (slug) both authors hold. */
const libraryA: Library = {
  id: asLibraryId("lib-a"),
  exhibits: [{ id: exId, slug: SLUG, title: "Voynich", objects: [{ id: asObjectId("o1"), source: "https://img/f1.jpg", label: "f1", width: 10, height: 10 }] }],
};

beforeEach(() => {
  h.openStructRO = null;
  forgetLibraryForTests();
  return () => { vi.unstubAllGlobals(); };
});

it("author B opens author A's zip: A's section history lands whole, and none of B's own is mixed into it", async () => {
  stubStore(new MemoryFilesystem());
  const { openExhibitStructureDir } = await vi.importActual<typeof import("./store.js")>("./store.js");
  const { authorA, authorB } = forkedLogs();
  await writeStructure((await openExhibitStructureDir(SLUG))!, "working", authorB); // the same exhibit, edited apart
  const { zip } = await libraryToZip(libraryA, () => [], { getStructure: () => authorA });
  const srcFs = await openArchieLibrary(zip);
  await createIngestFlows(replaceCtx({ author: () => bob })).replaceProjectFrom(await loadLibrary(srcFs), srcFs);

  const landed = await readStructureReport((await openExhibitStructureDir(SLUG))!, "working", exId);
  expect(landed.corrupt).toEqual([]);
  expect(landed.log.map((r) => r.rev).sort()).toEqual(authorA.map((r) => r.rev).sort());
});

// Torn structure store at publish time (Archie-aef4 review finding). Posture = PARITY with the
// annotation publish path (loadAllLogs → AnnotationSession.load → readAnnotationsReport →
// `.entries` ships the readable subset, `loadCorruption` never consulted at publish): publish
// exports what READS. Partial-corrupt → the readable pages ship, with a warn. ALL-corrupt → the
// export carries NO structure at all (the published artifact reads as "never authored" — the
// rule-2 collapse, accepted for consistency, made loud), with a distinct NOT-exported warn.
// The local store is never touched by publishing (getStructure is read-only + non-creating).
describe("publish with a torn structure store — parity with the annotation ship-what-reads posture", () => {
  function publishDeps(): PublishDeps {
    return {
      publishBase: () => "https://u.gh.io/lib/",
      flushExhibit: async () => {},
      loadAllLogs: async () => ({}),
      buildFullLibrary: () => libraryA,
      canFolder: () => false,
      currentZipName: () => "lib.archie.zip",
      isLinkedFolder: async () => false,
      tell: () => {},
    };
  }
  /** A two-section persisted store, with the given pages then clobbered to garbage in place. */
  async function tornStore(corruptIds: string[]): Promise<FsDirectory> {
    const k2 = sectionKey(exId, "s2");
    let log = appendNewSection([], { key: k1, order: "i", objectId: "o1", title: "Intro", lastEditor: alice, now: 1 }).log;
    log = appendNewSection(log, { key: k2, order: "m", objectId: "o1", title: "Map", lastEditor: alice, now: 2 }).log;
    const dir = await (await new MemoryFilesystem().root()).getDirectory("structure", { create: true });
    await writeStructure(dir, "working", log);
    const hist = await dir.getDirectory("history");
    for (const id of corruptIds) {
      const w = await (await hist.getFile(`${id}.json`)).writable();
      await w.write("not json{");
      await w.close();
    }
    return dir;
  }
  const structureWarns = (spy: MockInstance<typeof console.warn>) =>
    spy.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("structure") || m.includes("section history"));

  it("PARTIAL-corrupt: the readable pages ship, the torn page is skipped, and the publish warns", async () => {
    const dir = await tornStore(["s2"]);
    h.openStructRO = async () => dir;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const out = new MemoryFilesystem();
      await createPublishFlows(publishDeps()).writeToFolder(out);
      const files = await collectFiles(await out.root());
      expect(Object.keys(files)).toContain("voynich/structure/history/s1.json"); // readable history ships
      expect(Object.keys(files)).not.toContain("voynich/structure/history/s2.json"); // torn page skipped
      const index = JSON.parse((files["voynich/structure/history/index.json"] as { text: string }).text) as Record<string, string>;
      expect(Object.keys(index)).toEqual(["s1"]); // the EXPORT's index only names what it carries
      const warns = structureWarns(warn);
      expect(warns.length).toBe(1);
      expect(warns[0]).toContain("1 unreadable structure history page(s)");
    } finally {
      warn.mockRestore();
    }
  });

  it("ALL-corrupt: nothing ships (reads as never-authored — the accepted parity collapse) and the warn says NOT exported", async () => {
    const dir = await tornStore(["s1", "s2"]);
    h.openStructRO = async () => dir;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const out = new MemoryFilesystem();
      await createPublishFlows(publishDeps()).writeToFolder(out);
      const files = await collectFiles(await out.root());
      expect(Object.keys(files).some((p) => p.includes("structure"))).toBe(false); // no structure/ at all
      const warns = structureWarns(warn);
      expect(warns.length).toBe(1);
      expect(warns[0]).toContain("NOT exported"); // distinct from the partial-corrupt advisory
      expect(warns[0]).toContain('"voynich"'); // exhibit named
    } finally {
      warn.mockRestore();
    }
  });

  it("a folder save deletes the folder's section history only when the library has none, not when it cannot be read", async () => {
    const out = new MemoryFilesystem();
    const save = async (open: () => Promise<unknown>) => {
      h.openStructRO = open;
      await createPublishFlows(publishDeps()).writeToFolder(out);
      return Object.keys(await collectFiles(await out.root())).filter((p) => p.includes("/structure/")).length;
    };
    const good = await tornStore([]);
    const torn = await tornStore(["s1", "s2"]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await save(async () => good)).toBe(3); // two sections and the index
      expect(await save(async () => torn)).toBe(3);
      expect(await save(async () => { throw new Error("the disk did not answer"); })).toBe(3);
      expect(structureWarns(warn)).toHaveLength(2); // one for each store that could not be read
      expect(await save(async () => null)).toBe(0);
    } finally {
      warn.mockRestore();
    }
  });

  // Archie-a690 remaining scope: the console warns above are pre-publish-time, invisible to a curator.
  // These pin that the SAME findings ride into the flows' `corruptLogs` state (what the Publish dialog
  // renders as its advisory) — BEFORE the artifact ships — for both log families, with the all-corrupt
  // vs partial distinction preserved.
  it("structure PARTIAL-corrupt → a 'sections' advisory finding (allCorrupt:false, readable subset ships)", async () => {
    const dir = await tornStore(["s2"]);
    h.openStructRO = async () => dir;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const flows = createPublishFlows(publishDeps());
      await flows.projectSiteFs();
      expect(flows.corruptLogs).toEqual([{ slug: "voynich", family: "sections", corruptCount: 1, allCorrupt: false }]);
    } finally {
      warn.mockRestore();
    }
  });

  it("structure ALL-corrupt → the advisory marks it allCorrupt:true (reads as never-authored)", async () => {
    const dir = await tornStore(["s1", "s2"]);
    h.openStructRO = async () => dir;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const flows = createPublishFlows(publishDeps());
      await flows.projectSiteFs();
      expect(flows.corruptLogs).toEqual([{ slug: "voynich", family: "sections", corruptCount: 2, allCorrupt: true }]);
    } finally {
      warn.mockRestore();
    }
  });

  it("annotation findings (from the loadAllLogs pass) ride into the SAME advisory list", async () => {
    // No structure store here (openStructRO stays null) — the advisory carries the annotation side alone,
    // proving both families feed one list via deps.annotationCorruption.
    const annFinding = { slug: "herbal", family: "annotations" as const, corruptCount: 2, allCorrupt: true };
    const flows = createPublishFlows({ ...publishDeps(), annotationCorruption: () => [annFinding] });
    await flows.projectSiteFs();
    expect(flows.corruptLogs).toEqual([annFinding]);
  });
});

it("a copy has the words that only library.json has, also earlier ones, and no mark", async () => {
  const { authorA } = forkedLogs(), dir = await (await new MemoryFilesystem().root()).getDirectory("structure", { create: true });
  await writeStructure(dir, "working", authorA);
  h.openStructRO = async () => dir;
  const meta: WorkingExhibitMeta = { id: exId, slug: SLUG, title: "Voynich", objects: [{ id: "o1", source: "https://img/f1.jpg", label: "f1", width: 10, height: 10 }], sections: [{ id: "s1", title: "Intro", objectId: "o1" }], sectionsFrom: headsNow(authorA) };
  const out = new MemoryFilesystem();
  await createPublishFlows({
    publishBase: () => "https://u.gh.io/lib/", flushExhibit: async () => {}, loadAllLogs: async () => ({}), buildFullLibrary: () => workingToLibrary({ exhibits: [meta] }), storedExhibit: () => meta, author: () => alice,
    canFolder: () => false, currentZipName: () => "lib.archie.zip", isLinkedFolder: async () => false, tell: () => {},
  }).writeToFolder(out);
  const files = await collectFiles(await out.root()), root = await out.root();
  const { log } = await readStructureReport(await (await root.getDirectory(SLUG)).getDirectory("structure"), "published", exId);
  expect(log).toHaveLength(3);
  expect(workingStructure(log, new Set()).sections).toEqual(meta.sections);
  expect(JSON.stringify(files)).not.toContain("sectionsFrom");
});
