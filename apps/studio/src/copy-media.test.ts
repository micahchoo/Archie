// Opening a library copies its pictures. A folder on a network drive answers each question late, so some are
// copied together. That must not cost memory, order, or the promise that a failed copy has ended.
import { expect, it, vi } from "vitest";
import { MemoryFilesystem, type FsDirectory, type FsFile } from "@render/core";
import { copyMediaFrom } from "./store.js";

const MB = 1024 * 1024;
const names = (count: number) => Array.from({ length: count }, (_, i) => `p${String(i).padStart(2, "0")}.jpg`);
const turns = async (count: number) => { for (let i = 0; i < count; i++) await new Promise((r) => setTimeout(r, 0)); };

/** A published exhibit "a" with these pictures. A size is only claimed, so a large picture costs nothing here. */
async function published(pictures: Record<string, { text: string; size?: number }>): Promise<FsDirectory> {
  const root = await new MemoryFilesystem().root();
  const write = async (dir: FsDirectory, name: string, text: string) => { const w = await (await dir.getFile(name, { create: true })).writable(); await w.write(text); await w.close(); };
  await write(root, "exhibits.json", "{}");
  const assets = await (await root.getDirectory("a", { create: true })).getDirectory("assets", { create: true });
  for (const [name, { text }] of Object.entries(pictures)) await write(assets, name, text);
  return onFiles(root, (name, file) => ({
    ...passed(file),
    getFile: async () => {
      const found = await file.getFile(), size = pictures[name]?.size;
      return size === undefined ? found : Object.defineProperty(found, "size", { value: size });
    },
  }));
}
const passed = (file: FsFile): FsFile => ({ readable: () => file.readable(), writable: () => file.writable(), getFile: () => file.getFile(), size: () => file.size() });
/** `dir`, with each of its files, at any depth, changed by `change`. */
const onFiles = (dir: FsDirectory, change: (name: string, file: FsFile) => FsFile, onRemove = (_name: string) => {}): FsDirectory => ({
  getDirectory: async (name, o) => onFiles(await dir.getDirectory(name, o), change, onRemove),
  getFile: async (name, o) => change(name, await dir.getFile(name, o)),
  remove: async (name) => { onRemove(name); await dir.remove(name); },
  entries: () => dir.entries(),
});
/** The library that is filled. `write` runs in place of the wait of a slow disk, before each file is stored. */
async function filled(write: (name: string) => Promise<void>, onRemove?: (name: string) => void) {
  const disk = await new MemoryFilesystem().root();
  const project = onFiles(disk, (name, file) => ({
    ...passed(file),
    writable: async () => { const w = await file.writable(); return { write: async (data) => { await write(name); await w.write(data); }, close: () => w.close() }; },
  }), onRemove);
  const texts = async () => {
    const dir = await (await (await disk.getDirectory("exhibits")).getDirectory("a")).getDirectory("assets"), found: Record<string, string> = {};
    for await (const { name } of dir.entries()) found[name] = new TextDecoder().decode(await (await dir.getFile(name)).readable());
    return found;
  };
  return { project, texts };
}

it("copies six pictures together, not one, and not a seventh", async () => {
  const all = names(15), started: string[] = [];
  let open = () => {};
  const gate = new Promise<void>((r) => { open = r; });
  const { project, texts } = await filled(async (name) => { started.push(name); await gate; });
  const source = await published(Object.fromEntries(all.map((n) => [n, { text: n }])));

  const done = copyMediaFrom(source, project, "a");
  await vi.waitFor(() => expect(started.length).toBeGreaterThanOrEqual(6));
  await turns(20);
  expect([...started].sort()).toEqual(all.slice(0, 6));

  open();
  expect(await done).toEqual([]);
  expect(await texts()).toEqual(Object.fromEntries(all.map((n) => [n, n])));
});

it("copies a picture of more than 16 MB alone", async () => {
  const large = ["p01.jpg", "p02.jpg", "p09.jpg"], all = names(12), writing = new Set<string>(), together: string[][] = [];
  const { project, texts } = await filled(async (name) => {
    writing.add(name);
    await turns(3);
    together.push([...writing]);
    writing.delete(name);
  });
  // The others are exactly at the limit, so they still go together.
  const source = await published(Object.fromEntries(all.map((n) => [n, { text: n, size: 16 * MB + (large.includes(n) ? 1 : 0) }])));

  expect(await copyMediaFrom(source, project, "a")).toEqual([]);

  for (const name of large) expect(together.filter((group) => group.includes(name))).toEqual([[name]]);
  expect(Math.max(...together.map((group) => group.length))).toBeGreaterThan(1);
  expect(await texts()).toEqual(Object.fromEntries(all.map((n) => [n, n])));
});

it("stops at a full disk, and nothing is written after it says so", async () => {
  const changes: string[] = [];
  let writes = 0;
  const full = new DOMException("the disk is full", "QuotaExceededError");
  const { project } = await filled(async (name) => {
    changes.push(`write ${name}`);
    if (++writes === 8) throw full;
    await turns(5); // the others are still on their way when the 8th fails
    changes.push(`stored ${name}`);
  }, (name) => changes.push(`remove ${name}`));
  const source = await published(Object.fromEntries(names(30).map((n) => [n, { text: n }])));

  await expect(copyMediaFrom(source, project, "a")).rejects.toBe(full);

  const atTheError = [...changes];
  // Seven before the failure, itself, and at most the five that were under way with it. Not all 30.
  expect(atTheError.filter((c) => c.startsWith("write")).length).toBeLessThanOrEqual(13);
  await turns(20);
  expect(changes).toEqual(atTheError);
});

it("names the missing files in the order of the folder, whichever is noticed first", async () => {
  const all = names(20), empty = [3, 17, 4, 9].map((i) => all[i]!);
  const source = onFiles(await published(Object.fromEntries(all.map((n) => [n, { text: empty.includes(n) ? "" : n }]))), (name, file) => ({
    ...passed(file), getFile: async () => { if (name === all[3]) await turns(10); return file.getFile(); },
  }));
  const { project } = await filled(async () => {});

  expect(await copyMediaFrom(source, project, "a")).toEqual([3, 4, 9, 17].map((i) => `a/assets/${all[i]}`));
});
