import { describe, expect, it, vi } from "vitest";
import { AnnotationSession, MemoryFilesystem, asClientId, selectorBBox, selectorOf, type FsDirectory, type W3CTarget } from "@render/core";
import { loadAllLogs } from "./all-logs.js";

const alice = asClientId("alice");
const TARGET: W3CTarget = { type: "SpecificResource", source: "c", selector: { type: "FragmentSelector", value: "xywh=pixel:0,0,5,5" } };

/** A stored exhibit with `notes` notes. `damaged` leaves none of its history readable. */
async function storedNotes(notes: number, damaged = false): Promise<{ dir: FsDirectory; ids: string[] }> {
  const dir = await new MemoryFilesystem().root();
  const session = new AnnotationSession(alice);
  const ids = Array.from({ length: notes }, () => session.createNote({ target: TARGET }) as string);
  await session.save(dir, { baseUrl: "/" });
  if (damaged) {
    const history = await dir.getDirectory("history");
    const names: string[] = [];
    for await (const e of history.entries()) names.push(e.name);
    for (const name of names) {
      const w = await (await history.getFile(name)).writable();
      await w.write("{ torn");
      await w.close();
    }
  }
  return { dir, ids };
}
const library = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `id-${i}`, slug: `ex-${i}` }));
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe("loadAllLogs — the notes of every exhibit", () => {
  it("reads several exhibits at once, and never more than 8", async () => {
    const { dir } = await storedNotes(1);
    let reading = 0, most = 0;
    const { byId } = await loadAllLogs({
      exhibits: library(30), author: alice, openSession: () => null,
      openDir: async () => { reading += 1; most = Math.max(most, reading); await tick(); reading -= 1; return dir; },
    });
    expect(most).toBe(8);
    expect(Object.keys(byId)).toHaveLength(30);
  });

  it("gives each exhibit its own notes, whichever is read first", async () => {
    const stores = await Promise.all([1, 2, 3].map((n) => storedNotes(n)));
    const { byId } = await loadAllLogs({
      exhibits: library(3), author: alice, openSession: () => null,
      openDir: async (slug) => { const i = Number(slug.slice(3)); for (let t = i; t < 3; t++) await tick(); return stores[i]!.dir; },
    });
    for (const [i, store] of stores.entries()) expect(byId[`id-${i}`]!.map((r) => r.logicalId).sort()).toEqual(store.ids.sort());
  });

  it("knows where a shape from another program stands, which no start loads", async () => {
    const dir = await new MemoryFilesystem().root(), session = new AnnotationSession(alice);
    session.createNote({ target: { type: "SpecificResource", source: "c", selector: { type: "SvgSelector", value: '<svg><path d="m 10 20 h 30 v 40 z"/></svg>' } } });
    await session.save(dir, { baseUrl: "/" });
    const place = selectorOf(session.entries[0])!;
    expect(selectorBBox(place)).toBeNull();
    await loadAllLogs({ exhibits: library(1), author: alice, openSession: () => null, openDir: async () => dir });
    expect(selectorBBox(place)).toEqual({ x: 10, y: 20, w: 30, h: 40 });
  });

  it("takes the open exhibit's notes from its session, with the ones not stored yet", async () => {
    const { dir } = await storedNotes(1);
    const live = new AnnotationSession(alice);
    const unsaved = live.createNote({ target: TARGET });
    const opened: string[] = [];
    const { byId } = await loadAllLogs({
      exhibits: library(2), author: alice, openSession: (slug) => (slug === "ex-1" ? live : null),
      openDir: async (slug) => { opened.push(slug); return dir; },
    });
    expect(byId["id-1"]!.map((r) => r.logicalId)).toEqual([unsaved]);
    expect(opened).toEqual(["ex-0"]);
  });

  it("an exhibit without storage has no notes", async () => {
    const { byId } = await loadAllLogs({ exhibits: library(1), author: alice, openSession: () => null, openDir: async () => null });
    expect(byId).toEqual({ "id-0": [] });
  });

  it("lists damaged exhibits in library order, also when the first one is read last", async () => {
    const [bad, good] = await Promise.all([storedNotes(2, true), storedNotes(1)]);
    const finished: string[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { damaged } = await loadAllLogs({
      exhibits: library(4), author: alice, openSession: () => null, forPublish: true,
      openDir: async (slug) => {
        if (slug === "ex-0") await vi.waitFor(() => expect(finished).toHaveLength(3));
        finished.push(slug);
        return slug === "ex-1" ? good.dir : bad.dir;
      },
    });
    expect(finished.at(-1)).toBe("ex-0");
    expect(damaged.map((f) => f.slug)).toEqual(["ex-0", "ex-2", "ex-3"]);
    expect(warn.mock.calls.map(([text]) => /"(ex-\d)"/.exec(String(text))![1])).toEqual(["ex-0", "ex-2", "ex-3"]);
    warn.mockRestore();
  });

  it("says nothing about publishing when nothing is published", async () => {
    const { dir } = await storedNotes(1, true);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { damaged } = await loadAllLogs({ exhibits: library(1), author: alice, openSession: () => null, openDir: async () => dir });
    expect(damaged).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
