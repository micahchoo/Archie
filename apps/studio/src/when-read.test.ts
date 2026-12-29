import { expect, it, vi } from "vitest";
import { MemoryFilesystem, type FsDirectory } from "@render/core";
import { madeWhenRead } from "./when-read.js";

const write = async (dir: FsDirectory, text: string) => {
  const w = await (await dir.getFile("a.txt", { create: true })).writable();
  await w.write(text);
  await w.close();
};
const text = async (dir: FsDirectory) => new TextDecoder().decode(await (await dir.getFile("a.txt")).readable());

async function tree() {
  const fs = new MemoryFilesystem(), top = await fs.root();
  for (const slug of ["now", "late", "later"]) await write(await top.getDirectory(slug, { create: true }), "old");
  let running = 0, most = 0;
  const make = vi.fn(async (slug: string) => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 1));
    await write(await top.getDirectory(slug), "new");
    running--;
  });
  const seen = madeWhenRead(fs, new Set(["late", "later"]), make);
  return { make, most: () => most, read: async (slug: string) => text(await (await seen.root()).getDirectory(slug)) };
}

it("two readers of one folder both wait for it, and it is made once", async () => {
  const { make, read } = await tree();
  expect(await Promise.all([read("late"), read("late"), read("now")])).toEqual(["new", "new", "old"]);
  expect(make.mock.calls).toEqual([["late"]]);
});

it("makes one folder at a time", async () => {
  const { most, read } = await tree();
  await Promise.all([read("late"), read("later")]);
  expect(most()).toBe(1);
});

it("a folder that could not be made is tried again at the next read, and does not stop the others", async () => {
  const { make, read } = await tree();
  make.mockRejectedValueOnce(new Error("no"));
  await expect(read("late")).rejects.toThrow("no");
  expect([await read("later"), await read("late")]).toEqual(["new", "new"]);
});
