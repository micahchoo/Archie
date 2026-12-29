// The migration changes a person's own notes, so it copies them first: always when it will change a file, and
// never when it will not. The page stops at every change of the store in turn, and starts again.
import { describe, expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import { seedWritableFs } from "../fs/conformance.js";
import type { Filesystem, FsDirectory } from "../fs/seam.js";
import { migrateLibraryObjectIds } from "./object-ids.js";

type Tree = Record<string, string>;
const NEW = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const library = (objectId: string, prose = "text") =>
  ({ exhibits: [{ id: "ex-voy", slug: "voy", objects: [{ id: objectId }], sections: [{ id: "s1", objectId: NEW, prose }] }, { id: "ex-sample", slug: "sample", objects: [] }] });
const note = (objectId: string, value = "text") =>
  ({ items: [{ id: "n", target: { type: "SpecificResource", source: `https://archie.demo/voy/canvas/${objectId}` }, body: [{ type: "TextualBody", value }] }] });
const OLD_LINK = "[x](archie:voy/#/o/o3)";
const LIBRARY = "library.json", HEADS = "exhibits/voy/annotations/heads.json", PAGE = "exhibits/voy/annotations/history/b.json";
const SECTIONS = "exhibits/voy/structure/history/s.json", WAITING = "pending-notes.json";

/** Every id in it is of the present scheme. The file that is no JSON must reach the copy too. */
const NOTHING_OLD: Tree = {
  ...Object.fromEntries(Object.entries({
    [LIBRARY]: library(NEW), [HEADS]: note(NEW), "exhibits/voy/annotations/history/a.json": note(NEW), [PAGE]: note(NEW),
    [SECTIONS]: { items: [{ objectId: NEW, prose: "text" }] }, [WAITING]: { voy: [{ id: "p", objectId: NEW }] },
    "annotations/heads.json": note(NEW), "annotations/history/c.json": note(NEW),
  }).map(([path, data]) => [path, JSON.stringify(data)])),
  "exhibits/voy/annotations/history/damaged.json": "{ not json",
};
const withOld = (files: Record<string, unknown>): Tree => ({ ...NOTHING_OLD, ...Object.fromEntries(Object.entries(files).map(([path, data]) => [path, JSON.stringify(data)])) });
/** What is old in the library, and the files that the migration then changes. */
const OLD: [name: string, tree: Tree, changed: string[]][] = [
  ["an item and its notes", withOld({ [LIBRARY]: library("o1"), [HEADS]: note("o1"), [PAGE]: note("o1") }), [HEADS, PAGE, LIBRARY]],
  // In these five, no item in library.json has an old id.
  ["a note on a removed item", withOld({ [PAGE]: note("o3") }), [PAGE]],
  ["a link inside a note", withOld({ [PAGE]: note(NEW, OLD_LINK) }), [PAGE]],
  ["a link inside a section text", withOld({ [LIBRARY]: library(NEW, OLD_LINK) }), [LIBRARY]],
  ["the history of a section", withOld({ [SECTIONS]: { items: [{ objectId: "o3", prose: "text" }] } }), [SECTIONS]],
  ["a waiting note", withOld({ [WAITING]: { voy: [{ id: "p", objectId: "o3" }] } }), [WAITING]],
];

const seed = (tree: Tree) => seedWritableFs(new MemoryFilesystem(), tree);
async function read(fs: Filesystem): Promise<{ live: Tree; copy: Tree; marker: string | undefined }> {
  const live: Tree = {}, copy: Tree = {};
  const walk = async (dir: FsDirectory, at: string): Promise<void> => {
    for await (const e of dir.entries()) {
      if (e.kind === "directory") { await walk(await dir.getDirectory(e.name), `${at}${e.name}/`); continue; }
      const text = new TextDecoder().decode(await (await dir.getFile(e.name)).readable()), path = at + e.name;
      if (path.startsWith("pre-migration/")) copy[path.slice("pre-migration/".length)] = text;
      else live[path] = text;
    }
  };
  await walk(await fs.root(), "");
  const { "id-scheme.json": marker, ...rest } = live;
  return { live: rest, copy, marker };
}
/** `fs`, which asks `on` before each change. Making a file and filling it are two changes, as in a browser. */
function watched(fs: Filesystem, on: (change: string) => unknown): Filesystem {
  const watch = (dir: FsDirectory, at: string): FsDirectory => ({
    entries: () => dir.entries(),
    remove: async (name) => { on(`remove ${at}${name}`); await dir.remove(name); },
    getDirectory: async (name, o) => watch(await dir.getDirectory(name, o), `${at}${name}/`),
    getFile: async (name, o) => {
      if (o?.create && !(await dir.getFile(name).then(() => true, () => false))) on(`create ${at}${name}`);
      const file = await dir.getFile(name, o);
      return {
        readable: () => file.readable(), getFile: () => file.getFile(), size: () => file.size(),
        writable: async () => { const w = await file.writable(); return { write: (data) => w.write(data), close: async () => { await on(`fill ${at}${name}`); await w.close(); } }; },
      };
    },
  });
  return { root: async () => watch(await fs.root(), "") };
}
const migrate = (fs: Filesystem) => migrateLibraryObjectIds(fs, { projectAtRoot: true });
const COMPLETE = "snapshot-complete.json";
const whole = (copy: Tree): Tree => { expect(copy).toHaveProperty([COMPLETE]); const { [COMPLETE]: _, ...rest } = copy; return rest; };

it("with nothing old, the only write is the one that says so", async () => {
  const fs = await seed(NOTHING_OLD), changes: string[] = [];
  const result = await migrate(watched(fs, (c) => changes.push(c)));
  expect(changes).toEqual(["create id-scheme.json", "fill id-scheme.json"]);
  expect(result).toMatchObject({ migrated: true, snapshotCreated: false, corrupt: [{ path: "exhibits/voy/annotations/history/damaged.json" }] });
  expect(await read(fs)).toMatchObject({ live: NOTHING_OLD, copy: {}, marker: expect.stringContaining("2") });
});

describe.each(OLD)("with something old in %s", (_name, tree, changed) => {
  it("copies the whole library before it changes a file", async () => {
    const fs = await seed(tree), changes: string[] = [];
    const result = await migrate(watched(fs, (c) => changes.push(c)));
    const { live, copy } = await read(fs);
    expect(Object.keys(live).filter((path) => live[path] !== tree[path]).sort()).toEqual([...changed].sort());
    expect(whole(copy)).toEqual(tree);
    expect(result.snapshotCreated).toBe(true);
    // The mark that the copy is complete comes after all of the copy and before all else.
    const complete = changes.indexOf(`fill pre-migration/${COMPLETE}`);
    expect(changes.slice(0, complete).every((c) => c.includes(" pre-migration/"))).toBe(true);
    expect(changes.slice(complete + 1).some((c) => c.includes("pre-migration/"))).toBe(false);
  });

  it("stopped at any change and started again, it ends the same, and the copy is of the library before", async () => {
    const calm = await seed(tree);
    let total = 0;
    await migrate(watched(calm, () => { total++; }));
    const { live: end } = await read(calm);
    expect(total).toBeGreaterThan(2 * Object.keys(tree).length); // the copy makes and fills each file

    for (let at = 0; at < total; at++) {
      const fs = await seed(tree);
      let n = 0;
      await expect(migrate(watched(fs, () => { if (n++ >= at) throw new Error("the page is gone"); }))).rejects.toThrow("the page is gone");
      const stopped = await read(fs);
      expect(stopped.marker ?? "", `stopped at ${at}`).toBe(""); // not there, or made and not filled
      if (Object.keys(tree).some((path) => stopped.live[path] !== tree[path])) expect(whole(stopped.copy), `stopped at ${at}`).toEqual(tree);

      await migrate(fs);
      const after = await read(fs);
      expect(after.live, `after a stop at ${at}`).toEqual(end);
      expect(whole(after.copy), `after a stop at ${at}`).toEqual(tree);
      expect(after.marker).toContain("2");
    }
  });
});

describe("many old notes at once", () => {
  const pages = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`exhibits/voy/annotations/history/p${i}.json`, note("o3")]));
  it("share one copy", async () => {
    const tree = withOld(pages), fs = await seed(tree), changes: string[] = [];
    expect((await migrate(watched(fs, (c) => changes.push(c)))).rewrites.annotationTargets).toBe(30);
    expect(changes.filter((c) => c === `fill pre-migration/${COMPLETE}`)).toHaveLength(1);
    expect(changes.filter((c) => c === "fill pre-migration/library.json")).toHaveLength(1);
    expect(whole((await read(fs)).copy)).toEqual(tree);
  });

  it("change nothing when the copy cannot be made", async () => {
    const tree = withOld(pages), fs = await seed(tree);
    await expect(migrate(watched(fs, (c) => { if (c === `fill pre-migration/${PAGE}`) throw new Error("disk full"); }))).rejects.toThrow("disk full");
    expect((await read(fs)).live).toEqual(tree);
  });

  it("write nothing more after the failure is reported", async () => {
    const fs = await seed(withOld(pages));
    let fills = 0;
    // One write fails while the others beside it are still on their way.
    await expect(migrate(watched(fs, async (c) => {
      if (!c.startsWith("fill exhibits")) return;
      if (++fills === 3) throw new Error("disk full");
      await new Promise((r) => setTimeout(r, 5));
    }))).rejects.toThrow("disk full");
    const then = await read(fs);
    await new Promise((r) => setTimeout(r, 30));
    expect(await read(fs)).toEqual(then);
  });
});

describe("a copy that an earlier start made", () => {
  const earlier = { [`pre-migration/${LIBRARY}`]: "of an earlier start", [`pre-migration/${COMPLETE}`]: `{"complete":true}` };
  it.each([["nothing", NOTHING_OLD], ["something", OLD[1]![1]]])("stays as it is, with %s old", async (_name, tree) => {
    const fs = await seed({ ...tree, ...earlier });
    expect((await migrate(fs)).snapshotCreated).toBe(false);
    expect((await read(fs)).copy).toEqual({ [LIBRARY]: "of an earlier start", [COMPLETE]: `{"complete":true}` });
  });
});
