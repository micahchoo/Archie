import { describe, it, expect } from "vitest";
import { appendNew, appendEdit, appendDelete } from "./log.js";
import { writeAnnotations, readAnnotations } from "./persist.js";
import { MemoryFilesystem } from "../fs/memory.js";
import type { FsDirectory } from "../fs/seam.js";
import { asClientId } from "../wadm/brand.js";
import type { AnnotationLog, AnnotationRecord } from "../wadm/types.js";

// Annotation persistence (ADR-0003 / Q-5): write the spine to disk via the Filesystem seam
// (heads page + annotations/history/{logicalId}.json + index.json) and reload the full log.

const alice = asClientId("alice");
const bob = asClientId("bob");
const target = "https://example.org/canvas/1";
const sortByRev = (log: AnnotationLog) => [...log].sort((a, b) => (a.rev < b.rev ? -1 : a.rev > b.rev ? 1 : 0));

function buildLog(): { log: AnnotationLog } {
  const { log: l1, record: v1 } = appendNew([], { target, body: { type: "TextualBody", value: "v1" }, lastEditor: alice, modifiedAt: "t1", now: 1 });
  const { log: l2 } = appendEdit(l1, v1.logicalId, { body: { type: "TextualBody", value: "v2" }, lastEditor: bob, modifiedAt: "t2", now: 2 });
  const { log: l3, record: n2 } = appendNew(l2, { target, body: { type: "TextualBody", value: "n2" }, lastEditor: alice, modifiedAt: "t3", now: 3 });
  const { log } = appendDelete(l3, n2.logicalId, { lastEditor: alice, modifiedAt: "t4", now: 4 });
  return { log };
}

describe("writeAnnotations / readAnnotations — disk round-trip over the Filesystem seam", () => {
  it("round-trips the full log: write -> read == log (DAG reconstructed from history)", async () => {
    const { log } = buildLog();
    const fs = new MemoryFilesystem();
    const root = await fs.root();
    await writeAnnotations(root, "published", log, { baseUrl: "https://u.gh.io/lib/ex/" });
    const reloaded = await readAnnotations(root, "published");
    expect(sortByRev(reloaded)).toEqual(sortByRev(log));
  });

  it("a write that stops between two files keeps the note as soon as it has stored any of it", async () => {
    const { log } = buildLog();
    const { log: next, record } = appendNew(log, { target, body: { type: "TextualBody", value: "the last one" }, lastEditor: alice, modifiedAt: "t5", now: 5 });
    for (const store of ["working", "published"] as const) for (let files = 0; files < 2; files++) {
      const root = await new MemoryFilesystem().root();
      await writeAnnotations(root, store, log);
      let done = 0;
      const dying = (dir: FsDirectory): FsDirectory => ({
        entries: () => dir.entries(), remove: (name) => dir.remove(name),
        getDirectory: async (name, o) => dying(await dir.getDirectory(name, o)),
        getFile: async (name, o) => { const file = await dir.getFile(name, o); return { ...file, writable: async () => { if (done++ >= files) throw new Error("the browser died"); return file.writable(); } }; },
      });
      await expect(writeAnnotations(dying(root), store, next, {}, new Set([record.logicalId]))).rejects.toThrow("died");
      const heads = new TextDecoder().decode(await (await root.getFile("heads.json")).readable());
      const has = (await readAnnotations(root, "working")).some((r) => r.rev === record.rev);
      expect([has, heads.includes("the last one") && !has], `${store}, after ${files} files`).toEqual([files > 0, false]);
    }
  });

  it("writes the consumer heads page + the history dir + index.json", async () => {
    const { log } = buildLog();
    const fs = new MemoryFilesystem();
    const root = await fs.root();
    await writeAnnotations(root, "published", log);
    const top: string[] = [];
    for await (const e of root.entries()) top.push(`${e.kind}:${e.name}`);
    expect(top).toContain("file:heads.json");
    expect(top).toContain("directory:history");
    const hist = await root.getDirectory("history");
    const histEntries: string[] = [];
    for await (const e of hist.entries()) histEntries.push(e.name);
    expect(histEntries).toContain("index.json");
    expect(histEntries.filter((n) => n.endsWith(".json")).length).toBeGreaterThanOrEqual(3); // index + 2 notes
  });

  it("a full device has room for one page at a time: all notes are stored, and only the page of current ones is not", async () => {
    const { log } = buildLog(), root = await new MemoryFilesystem().root();
    let writing = 0;
    const full = () => new DOMException("full", "QuotaExceededError");
    const tight = (dir: FsDirectory): FsDirectory => ({
      getDirectory: async (name, o) => tight(await dir.getDirectory(name, o)), remove: (name) => dir.remove(name), entries: () => dir.entries(),
      getFile: async (name, o) => {
        const file = await dir.getFile(name, o);
        return { readable: () => file.readable(), getFile: () => file.getFile(), size: () => file.size(), writable: async () => {
          const w = await file.writable();
          return {
            write: async (data) => { if (name === "heads.json" || writing > 0) throw full(); writing++; await w.write(data); },
            close: async () => { await w.close(); writing--; },
          };
        } };
      },
    });
    await expect(writeAnnotations(tight(root), "working", log)).rejects.toMatchObject({ name: "QuotaExceededError" });
    expect(sortByRev(await readAnnotations(root, "working"))).toEqual(sortByRev(log));
  });

  it("the persisted heads page omits deleted notes and shows only current versions", async () => {
    const { log } = buildLog(); // note2 was deleted
    const fs = new MemoryFilesystem();
    const root = await fs.root();
    await writeAnnotations(root, "published", log, { baseUrl: "b/" });
    const headsFile = await root.getFile("heads.json");
    const heads = JSON.parse(new TextDecoder().decode(await headsFile.readable())) as { items: Array<{ id: string }> };
    expect(heads.items).toHaveLength(1); // only the (edited, live) first note
    expect(heads.items[0]!.id).toContain("/v2");
  });

  it("re-writing is idempotent (same log -> same reload)", async () => {
    const { log } = buildLog();
    const fs = new MemoryFilesystem();
    const root = await fs.root();
    await writeAnnotations(root, "published", log);
    await writeAnnotations(root, "published", log);
    const reloaded = await readAnnotations(root, "published");
    expect(sortByRev(reloaded)).toEqual(sortByRev(log));
  });
});

describe("incremental writeAnnotations (only) — the write-amplification fix", () => {
  it("rewrites just the named page; reload stays complete and correct", async () => {
    const { log: l1, record: a } = appendNew([], { target, body: { type: "TextualBody", value: "a1" }, lastEditor: alice, modifiedAt: "t1", now: 1 });
    const { log: l2 } = appendNew(l1, { target, body: { type: "TextualBody", value: "b1" }, lastEditor: alice, modifiedAt: "t2", now: 2 });
    const fs = new MemoryFilesystem();
    const root = await fs.root();
    await writeAnnotations(root, "published", l2); // full write of both notes
    const { log: l3 } = appendEdit(l2, a.logicalId, { body: { type: "TextualBody", value: "a2" }, lastEditor: bob, modifiedAt: "t3", now: 3 });
    await writeAnnotations(root, "published", l3, {}, new Set([a.logicalId])); // INCREMENTAL: only note A's page
    expect(sortByRev(await readAnnotations(root, "published"))).toEqual(sortByRev(l3)); // A edited, B intact, both present
  });

  it("does NOT rewrite un-named pages — a stale `only` leaves them at their on-disk version (incrementality proof)", async () => {
    const { log: l1, record: a } = appendNew([], { target, body: { type: "TextualBody", value: "a1" }, lastEditor: alice, modifiedAt: "t1", now: 1 });
    const { log: l2, record: b } = appendNew(l1, { target, body: { type: "TextualBody", value: "b1" }, lastEditor: alice, modifiedAt: "t2", now: 2 });
    const fs = new MemoryFilesystem();
    const root = await fs.root();
    await writeAnnotations(root, "published", l2); // disk: A=a1, B=b1
    const { log: l3 } = appendEdit(l2, a.logicalId, { body: { type: "TextualBody", value: "a2" }, lastEditor: bob, modifiedAt: "t3", now: 3 });
    const { log: l4 } = appendEdit(l3, b.logicalId, { body: { type: "TextualBody", value: "b2" }, lastEditor: bob, modifiedAt: "t4", now: 4 });
    await writeAnnotations(root, "published", l4, {}, new Set([a.logicalId])); // only A — B's new version (b2) must NOT hit disk
    // Reload reflects A's edited chain but B's page is untouched (still b1) → equals l3, NOT l4.
    expect(sortByRev(await readAnnotations(root, "published"))).toEqual(sortByRev(l3));
  });
});
