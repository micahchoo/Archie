// A folder save deletes the folder's section history when this browser has none (prune-stale.test.ts in
// core). So opening a folder must never turn "could not read the history" into "there is none". The ingest
// flow, the store, the publish flow and the writer are real, over folders in memory.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AnnotationSession, MemoryFilesystem, appendNewSection, asClientId, asExhibitId, asLibraryId, asObjectId, collectFiles, loadLibrary,
  publishLibrary, sectionKey, type Filesystem, type FsDirectory, type Library, type SectionLog,
} from "@render/core";

const h = vi.hoisted(() => ({ root: null as null | MemoryFilesystem }));
vi.mock("./resident-store.js", async () => ({
  residentRootFs: async () => h.root,
  residentProjectAtRoot: () => false,
  residentProjectDir: async () => (h.root ? (await h.root.root()).getDirectory("archie-demo-project", { create: true }) : null),
  residentExternallyChanged: async () => false,
  restampResident: async () => {},
}));

import { createIngestFlows } from "./ingest-flows.js";
import { replaceCtx } from "./fake-ingest-context.js";
import { publishDeps } from "./fake-publish-deps.js";
import { createPublishFlows } from "./publish-flows.svelte.js";
import { loadLibraryMeta, openExhibitAnnotationsDir, saveLibraryMeta } from "./store.js";

const alice = asClientId("alice");
const SLUG = "atlas";
const HISTORY = `${SLUG}/structure/history`;
const library: Library = {
  id: asLibraryId("lib"), title: "New library",
  exhibits: [{ id: asExhibitId(SLUG), slug: SLUG, title: "Atlas", objects: [{ id: asObjectId("plate"), source: "https://img/a.jpg", label: "A", width: 10, height: 10 }] }],
};
const history = (): SectionLog => ["s1", "s2"].reduce<SectionLog>((log, id, i) =>
  appendNewSection(log, { key: sectionKey(asExhibitId(SLUG), id), order: `i${i}`, objectId: "plate", title: id, lastEditor: alice, now: i + 1 }).log, []);

const folderWithHistory = async () => {
  const folder = new MemoryFilesystem();
  await publishLibrary(folder, library, () => [], { getStructure: history });
  return folder;
};
const files = async (fs: Filesystem) => collectFiles(await fs.root());
const tear = async (fs: Filesystem, id: string) => {
  let dir = await fs.root();
  for (const part of HISTORY.split("/")) dir = await dir.getDirectory(part);
  const w = await (await dir.getFile(`${id}.json`)).writable();
  await w.write("{ torn");
  await w.close();
};
/** The same folder, whose first read of `path` fails as a disk or a sync tool makes it fail. */
function failsOnce(fs: Filesystem, path: string): Filesystem {
  let armed = true;
  const hit = (at: string) => { if (armed && at === path) { armed = false; throw new DOMException("the disk did not answer", "NotReadableError"); } };
  const wrap = (dir: FsDirectory, at: string): FsDirectory => ({
    getDirectory: async (n, o) => { hit(at + n); return wrap(await dir.getDirectory(n, o), `${at}${n}/`); },
    getFile: async (n, o) => { const f = await dir.getFile(n, o); return { readable: async () => { hit(at + n); return f.readable(); }, writable: () => f.writable(), getFile: () => f.getFile(), size: () => f.size() }; },
    remove: (n) => dir.remove(n),
    entries: () => dir.entries(),
  });
  return { root: async () => wrap(await fs.root(), "") };
}
const saveInto = (folder: Filesystem) => createPublishFlows(publishDeps(() => library)).writeToFolder(folder);

beforeEach(() => {
  h.root = new MemoryFilesystem();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  return () => { vi.restoreAllMocks(); };
});

describe("a read of the folder's section history fails while the folder is opened", () => {
  it.each([
    ["the exhibit's directory", SLUG],
    ["structure/", `${SLUG}/structure`],
    ["history/", HISTORY],
    ["one page", `${HISTORY}/s1.json`],
  ])("%s: the open is refused, and both libraries are as they were", async (_name, path) => {
    // Two exhibits: the open one can be taken back from memory, the other is only in the store.
    const old = ["first", "second"].map((slug) => ({ id: slug, slug, title: slug, objects: [] }));
    for (const { slug } of old) {
      const s = new AnnotationSession(alice);
      s.createNote({ target: "https://example.org/canvas/1", body: { type: "TextualBody", value: `note of ${slug}` } });
      await s.save((await openExhibitAnnotationsDir(slug))!);
    }
    await saveLibraryMeta({ title: "Old library", exhibits: old } as never);
    const ctx = replaceCtx();
    ctx.lib.meta.exhibits = old as never;
    const setMeta = vi.spyOn(ctx.lib, "setMeta"), finish = vi.spyOn(ctx, "finishReplace");
    const folder = await folderWithHistory();
    const storeBefore = await files(h.root!), folderBefore = await files(folder);
    const loaded = await loadLibrary(folder);

    const flaky = failsOnce(folder, path);
    await expect(createIngestFlows(ctx).replaceProjectFrom(loaded, flaky)).rejects.toThrow("the disk did not answer");

    expect(setMeta).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();
    expect((await loadLibraryMeta())!.title).toBe("Old library");
    expect(await files(h.root!)).toEqual(storeBefore);
    expect(await files(folder)).toEqual(folderBefore);

    // The disk answers now: the same open works, and a save keeps the history.
    await createIngestFlows(ctx).replaceProjectFrom(loaded, flaky);
    await saveInto(folder);
    for (const [name, content] of Object.entries(folderBefore)) if (name.startsWith(HISTORY)) expect((await files(folder))[name]).toEqual(content);
  });
});

describe("the folder save after an open that could not take the whole history", () => {
  const historyAfterSave = async (folder: Filesystem) => {
    await createIngestFlows(replaceCtx()).replaceProjectFrom(await loadLibrary(folder), folder);
    const before = await files(folder);
    await saveInto(folder);
    const after = await files(folder);
    return Object.keys(before).filter((p) => p.startsWith(HISTORY)).map((p) => [p.slice(HISTORY.length + 1), JSON.stringify(after[p]) === JSON.stringify(before[p])]);
  };

  it("no storage in this browser: all of it stays", async () => {
    h.root = null;
    expect(Object.fromEntries(await historyAfterSave(await folderWithHistory()))).toEqual({ "index.json": true, "s1.json": true, "s2.json": true });
  });

  it("every page torn: all of it stays", async () => {
    const folder = await folderWithHistory();
    for (const id of ["s1", "s2"]) await tear(folder, id);
    expect(Object.fromEntries(await historyAfterSave(folder))).toEqual({ "index.json": true, "s1.json": true, "s2.json": true });
  });

  it("one page torn: the torn file and the good page stay; the index names the good page only", async () => {
    const folder = await folderWithHistory();
    await tear(folder, "s1");
    expect(Object.fromEntries(await historyAfterSave(folder))).toEqual({ "index.json": false, "s1.json": true, "s2.json": true });
    const index = (await files(folder))[`${HISTORY}/index.json`] as { text: string };
    expect(Object.keys(JSON.parse(index.text))).toEqual(["s2"]);
  });
});
