// The reader must not show a half move or a half turn (whole-library.ts), beside a running Studio and after a crash.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryFilesystem, WORKING_PROJECT, type FsDirectory } from "@render/core";
import { StudioHasToFinishError } from "@render/reader/library";
import { readWhole } from "./whole-library.js";

let fs: MemoryFilesystem, project: FsDirectory;
async function put(name: string, data: unknown) {
  const w = await (await project.getFile(name, { create: true })).writable();
  await w.write(JSON.stringify(data));
  await w.close();
}
const library = (slug: string, ...items: string[]) => ({ exhibits: [{ id: "ex-a", slug, objects: items.map((id) => ({ id, source: `/assets/${id}.jpg`, width: 4 })) }] });

beforeEach(async () => {
  vi.useFakeTimers();
  fs = new MemoryFilesystem();
  project = await (await fs.root()).getDirectory(WORKING_PROJECT, { create: true });
  await put("library.json", library("a", "one"));
});
afterEach(() => { vi.useRealTimers(); });
/** Resolves with what it gives, or with the error. */
async function read(what: () => Promise<unknown>) {
  const done = readWhole(async () => project, what).catch((e: unknown) => e);
  await vi.runAllTimersAsync();
  return done;
}

it("a library at rest is read once", async () => {
  const look = vi.fn(async () => "all");
  expect(await read(look)).toBe("all");
  expect(look).toHaveBeenCalledTimes(1);
});

it.each([["moving.json", {}], ["turning.json", [{ done: true }, {}]]])("a page that stopped in the middle leaves %s, and the reader says to open Studio", async (record, says) => {
  await put(record, says);
  const look = vi.fn();
  expect(await read(look)).toBeInstanceOf(StudioHasToFinishError);
  expect(look).not.toHaveBeenCalled();
});

it("a turn that has ended leaves its record too, and nothing waits for it", async () => {
  await put("turning.json", [{ done: true }]);
  expect(await read(async () => "all")).toBe("all");
});

it("waits for a move that ends", async () => {
  await put("moving.json", {});
  setTimeout(() => void project.remove("moving.json"), 1000);
  expect(await read(async () => "new")).toBe("new");
});

it("reads again when a whole move went through the read, also when that made the read fail", async () => {
  let reads = 0;
  expect(await read(async () => {
    reads += 1;
    if (reads === 1) await put("library.json", library("b", "one"));
    if (reads === 2) { await put("library.json", library("c", "one")); throw new Error("a file is gone"); }
    return reads;
  })).toBe(3);
});

it("an import that adds items does not make it read again, and a failure of its own is told", async () => {
  expect(await read(async () => { await put("library.json", library("a", "one", "two")); return "read"; })).toBe("read");
  const broken = new Error("damaged");
  expect(await read(async () => { throw broken; })).toBe(broken);
});
