import { describe, expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import type { FsDirectory } from "../fs/seam.js";
import type { HistoryStore } from "./page-store.js";
import { asClientId, asExhibitId } from "../wadm/brand.js";
import { appendNew } from "./log.js";
import { readAnnotationsReport, writeAnnotations, AnnotationsCorruptError } from "./persist.js";
import { readStructureReport, writeStructure, StructureCorruptError } from "./structure-persist.js";
import { appendNewSection, sectionKey, orderKeyBetween } from "./structure.js";

const editor = asClientId("recovery");
const exhibit = asExhibitId("exhibit");

const stores = [
  {
    name: "annotations", error: AnnotationsCorruptError,
    read: (dir: FsDirectory, kind: HistoryStore) => readAnnotationsReport(dir, kind),
    write: async (dir: FsDirectory, kind: HistoryStore) => {
      const a = appendNew([], { target: "canvas", lastEditor: editor });
      const b = appendNew(a.log, { target: "canvas", lastEditor: editor });
      await writeAnnotations(dir, kind, b.log);
      return { broken: a.record.logicalId, healthy: b.record.logicalId };
    },
  },
  {
    name: "structure", error: StructureCorruptError,
    read: (dir: FsDirectory, kind: HistoryStore) => readStructureReport(dir, kind, exhibit),
    write: async (dir: FsDirectory, kind: HistoryStore) => {
      const a = appendNewSection([], { key: sectionKey(exhibit, "a"), order: orderKeyBetween(null, null), objectId: "object", title: "A", lastEditor: editor });
      const b = appendNewSection(a.log, { key: sectionKey(exhibit, "b"), order: orderKeyBetween(null, null), objectId: "object", title: "B", lastEditor: editor });
      await writeStructure(dir, kind, b.log);
      return { broken: "a", healthy: b.record.logicalId };
    },
  },
];

async function write(dir: FsDirectory, name: string, text: string) {
  const writer = await (await dir.getFile(name, { create: true })).writable();
  await writer.write(text);
  await writer.close();
}
const replace = (dir: FsDirectory, name: string, value: unknown) => write(dir, name, JSON.stringify(value));

const kinds: HistoryStore[] = ["working", "published"];

for (const store of stores) for (const kind of kinds) describe(`${store.name}, ${kind}: classified recovery`, () => {
  it.each([{}, null, [], { items: {} }, { type: "unrelated", items: [] }])("wrong page schema %j reports one failure and retains healthy siblings", async (value) => {
    const dir = await new MemoryFilesystem().root();
    const { broken, healthy } = await store.write(dir, kind);
    await replace(await dir.getDirectory("history"), `${broken}.json`, value);
    const result = await store.read(dir, kind);
    expect(result.corrupt).toHaveLength(1);
    expect(result.corrupt[0]?.reason).toMatch(/history page/);
    expect(result.log.map((r) => r.logicalId)).toEqual([healthy]);
  });

  it.each([new DOMException("denied", "NotAllowedError"), new Error("disk I/O failed")])("directory failure %s remains a failure", async (failure) => {
    const inner = await new MemoryFilesystem().root();
    const dir: FsDirectory = {
      getDirectory: async () => { throw failure; },
      getFile: (name, opts) => inner.getFile(name, opts),
      entries: () => inner.entries(), remove: (name) => inner.remove(name),
    };
    await expect(store.read(dir, kind)).rejects.toBe(failure);
  });

  it("classified directory absence is clean and empty", async () => {
    expect(await store.read(await new MemoryFilesystem().root(), kind)).toEqual({ log: [], corrupt: [] });
  });
});

for (const store of stores) describe(`${store.name}: a published tree is found through its index`, () => {
  it.each([null, [], "index", { note: 4 }])("wrong index schema %j refuses the store", async (value) => {
    const dir = await new MemoryFilesystem().root();
    await store.write(dir, "published");
    await replace(await dir.getDirectory("history"), "index.json", value);
    await expect(store.read(dir, "published")).rejects.toThrow(store.error);
  });
});

for (const store of stores) describe(`${store.name}: the working store is its pages`, () => {
  it("writes no index, and ignores the temporary files of a write in progress", async () => {
    const dir = await new MemoryFilesystem().root();
    const { broken } = await store.write(dir, "working");
    const hist = await dir.getDirectory("history");
    await expect(hist.getFile("index.json")).rejects.toThrow(/no such file/);
    await write(hist, `${broken}.json.crswap`, "{");
    await write(hist, `${broken}.json.tmp-1`, "{");
    const { log, corrupt } = await store.read(dir, "working");
    expect(corrupt).toEqual([]);
    expect(log).toHaveLength(2);
  });

  // What an older version left behind: the browser creates a file before it fills it, so a page closed in
  // between leaves 0 bytes. The other two are an index from before the last pages landed, and a damaged one.
  it.each(["", "{}", "not JSON"])("an old index holding %j hides no page and stops no read", async (index) => {
    const dir = await new MemoryFilesystem().root();
    await store.write(dir, "working");
    await write(await dir.getDirectory("history"), "index.json", index);
    const { log, corrupt } = await store.read(dir, "working");
    expect(corrupt).toEqual([]);
    expect(log).toHaveLength(2);
  });

  it("a page whose first write never ended is not there yet, and is not damage", async () => {
    const dir = await new MemoryFilesystem().root();
    const { broken, healthy } = await store.write(dir, "working");
    await write(await dir.getDirectory("history"), `${broken}.json`, "");
    const { log, corrupt } = await store.read(dir, "working");
    expect(corrupt).toEqual([]);
    expect(log.map((r) => r.logicalId)).toEqual([healthy]);
  });

  it("reads the pages in one order, whatever order the browser lists them in", async () => {
    const dir = await new MemoryFilesystem().root();
    await store.write(dir, "working");
    const reversed: FsDirectory = {
      getFile: (name, opts) => dir.getFile(name, opts), entries: () => dir.entries(), remove: (name) => dir.remove(name),
      getDirectory: async (name) => {
        const hist = await dir.getDirectory(name);
        return {
          getFile: (n, opts) => hist.getFile(n, opts), getDirectory: (n, opts) => hist.getDirectory(n, opts), remove: (n) => hist.remove(n),
          async *entries() { const all = []; for await (const e of hist.entries()) all.push(e); yield* all.reverse(); },
        };
      },
    };
    expect(await store.read(reversed, "working")).toEqual(await store.read(dir, "working"));
  });
});
