// Writing a library again into a folder it is already in: files that the exhibit no longer has must go,
// because the folder may be a public site. The folder is also the author's own, so everything else stays.
import { describe, it, expect } from "vitest";
import { publishLibrary, type PublishOptions } from "./site.js";
import { collectFiles } from "./snapshot.js";
import { MemoryFilesystem } from "../fs/memory.js";
import { seedWritableFs } from "../fs/conformance.js";
import { readText } from "../fs/test-read.js";
import type { Filesystem, FsDirectory } from "../fs/seam.js";
import { appendNewSection, sectionKey, type SectionLog } from "../spine/structure.js";
import { asClientId, asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import type { Exhibit, Library } from "../model/model.js";

const BASE = "https://u.gh.io/lib/";
const plain = (slug: string): Exhibit => ({
  id: asExhibitId(`ex-${slug}`), slug, title: slug,
  objects: [{ id: asObjectId("o1"), source: "https://img/a.jpg", label: "A", width: 10, height: 10 }],
});
/** The same exhibit with a narrative and two readings. */
const rich = (slug: string): Exhibit => ({
  ...plain(slug),
  sections: [{ id: "s1", title: "Withdrawn", objectId: asObjectId("o1"), prose: "WITHDRAWN-WORDS" }],
  readings: [{ id: "keep", name: "Keep" }, { id: "gone", name: "Gone" }],
});
const lib = (...exhibits: Exhibit[]): Library => ({ id: asLibraryId("lib"), title: "Lib", exhibits });
const sectionLog = (slug: string): SectionLog =>
  appendNewSection([], { key: sectionKey(asExhibitId(`ex-${slug}`), "s1"), order: "i", objectId: "o1", title: "Withdrawn", lastEditor: asClientId("a"), now: 1 }).log;

const publish = (fs: Filesystem, library: Library, opts: PublishOptions = {}) => publishLibrary(fs, library, () => [], { baseUrl: BASE, ...opts });
const paths = async (fs: Filesystem) => Object.keys(await collectFiles(await fs.root()));

const NARRATIVE = "a/annotations/narrative.json";
const PAGE = "a/canvas/o1/annotations-gone.json";
const COLLECTION = "a/annotations/readings/gone.json";
const HISTORY = ["a/structure/history/index.json", "a/structure/history/s1.json"];

describe("a second write into the same folder", () => {
  it("leaves the tree a first write would give, when the narrative and every reading are gone", async () => {
    const fs = new MemoryFilesystem();
    await publish(fs, lib(rich("a")));
    expect(await paths(fs)).toEqual(expect.arrayContaining([NARRATIVE, PAGE, COLLECTION]));
    await publish(fs, lib(plain("a")));
    const fresh = new MemoryFilesystem();
    await publish(fresh, lib(plain("a")));
    expect(await collectFiles(await fs.root())).toEqual(await collectFiles(await fresh.root()));
  });

  it("removes one deleted reading and keeps the other", async () => {
    const fs = new MemoryFilesystem();
    await publish(fs, lib(rich("a")));
    await publish(fs, lib({ ...rich("a"), readings: [{ id: "keep", name: "Keep" }] }));
    const after = await paths(fs);
    expect(after).not.toContain(PAGE);
    expect(after).not.toContain(COLLECTION);
    expect(after).toEqual(expect.arrayContaining(["a/canvas/o1/annotations-keep.json", "a/annotations/readings/keep.json", NARRATIVE]));
  });

  it("leaves every file that Archie did not write, beside the ones it removes", async () => {
    const mine = {
      "a/annotations/my-notes.json": "MINE",
      "a/annotations/readings/mine.json": "MINE",
      "a/canvas/o1/annotations-mine.json": "MINE",
      "a/structure/plan.txt": "MINE",
      "a/structure/history/mine.json": "MINE",
    };
    const fs = new MemoryFilesystem();
    await publish(fs, lib(rich("a")), { getStructure: () => sectionLog("a") });
    await seedWritableFs(fs, mine);
    await publish(fs, lib(plain("a")), { getStructure: () => null });
    const after = await paths(fs);
    for (const stale of [NARRATIVE, PAGE, COLLECTION, ...HISTORY]) expect(after).not.toContain(stale);
    for (const path of Object.keys(mine)) expect(await readText(fs, path)).toBe("MINE");
  });

  it("keeps CITATION.cff when the library no longer names a creator", async () => {
    const fs = new MemoryFilesystem();
    await seedWritableFs(fs, { "CITATION.cff": "MINE" });
    await publish(fs, lib(plain("a")));
    expect(await readText(fs, "CITATION.cff")).toBe("MINE");
  });

  it("an incremental write prunes the exhibits it writes and does not touch the ones it skips", async () => {
    const fs = new MemoryFilesystem();
    const getStructure = (_id: string, slug: string) => sectionLog(slug);
    await publish(fs, lib(rich("a"), rich("b")), { getStructure });
    const before = await collectFiles(await fs.root());
    await publish(fs, lib(plain("a"), plain("b")), { getStructure: () => null, incremental: { exhibits: new Set(["a"]), reassets: new Set() } });
    const after = await collectFiles(await fs.root());
    for (const stale of [NARRATIVE, PAGE, COLLECTION, ...HISTORY]) expect(after).not.toHaveProperty([stale]);
    const b = (files: typeof after) => Object.fromEntries(Object.entries(files).filter(([p]) => p.startsWith("b/")));
    expect(b(after)).toEqual(b(before));
  });

  it("removes the reading pages also when the old list of readings cannot be read, and says that it is in the way", async () => {
    const fs = new MemoryFilesystem();
    await publish(fs, lib(rich("a")));
    await seedWritableFs(fs, { "a/readings.json": '[{"id":"go' });
    expect((await publish(fs, lib(plain("a")))).inTheWay).toEqual(["a/readings.json"]);
    expect(await paths(fs)).not.toEqual(expect.arrayContaining([PAGE]));
    expect(await paths(fs)).not.toEqual(expect.arrayContaining([COLLECTION]));
  });

  it("fails when a stale file cannot be deleted: the author must not think that it is gone", async () => {
    const fs = new MemoryFilesystem();
    await publish(fs, lib(rich("a")));
    const refuse = (dir: FsDirectory): FsDirectory => ({
      getDirectory: async (n, o) => refuse(await dir.getDirectory(n, o)),
      getFile: (n, o) => dir.getFile(n, o),
      entries: () => dir.entries(),
      remove: (n) => (n === "annotations-gone.json" ? Promise.reject(new Error("permission denied")) : dir.remove(n)),
    });
    await expect(publish({ root: async () => refuse(await fs.root()) }, lib(plain("a")))).rejects.toThrow("permission denied");
    // The old list is still there, so the next write can finish the job.
    await publish(fs, lib(plain("a")));
    expect(await paths(fs)).not.toContain(PAGE);
  });
});

describe("section history in the folder", () => {
  const written = async () => {
    const fs = new MemoryFilesystem();
    await publish(fs, lib(plain("a")), { getStructure: () => sectionLog("a") });
    expect(await paths(fs)).toEqual(expect.arrayContaining(HISTORY));
    return fs;
  };
  const kept = async (fs: Filesystem, opts: PublishOptions) => {
    await publish(fs, lib(plain("a")), opts);
    return (await paths(fs)).filter((p) => p.startsWith("a/structure/")).sort();
  };

  it("goes when the library has none", async () => {
    expect(await kept(await written(), { getStructure: () => null })).toEqual([]);
  });
  it("stays when the library's copy was unreadable", async () => {
    expect(await kept(await written(), { getStructure: () => [] })).toEqual(HISTORY);
  });
  it("stays when nobody was asked", async () => {
    expect(await kept(await written(), {})).toEqual(HISTORY);
  });
  it("stays when a file in it is torn, or is not Archie's: it may be the only copy", async () => {
    for (const path of HISTORY) for (const text of ["{", '{"mine":true}']) {
      const fs = await written();
      await seedWritableFs(fs, { [path]: text });
      expect(await kept(fs, { getStructure: () => null })).toEqual(HISTORY);
    }
  });
  it("goes on the next write when a removal stopped part-way", async () => {
    const fs = await written();
    const hist = await (await (await (await fs.root()).getDirectory("a")).getDirectory("structure")).getDirectory("history");
    await hist.remove("s1.json");
    expect(await kept(fs, { getStructure: () => null })).toEqual([]);
  });
});
