import { expect, it } from "vitest";
import { publishLibrary } from "./site.js";
import { isWholeTree } from "./whole-tree.js";
import { MemoryFilesystem } from "../fs/memory.js";
import { asExhibitId, asLibraryId } from "../wadm/brand.js";
import type { Library } from "../model/model.js";

const library = (title: string): Library => ({ id: asLibraryId("l"), title, exhibits: [{ id: asExhibitId("x"), slug: "e", title, objects: [] }] });
const text = async (fs: MemoryFilesystem, name: string) => new TextDecoder().decode(await (await (await fs.root()).getFile(name)).readable());
const put = async (fs: MemoryFilesystem, name: string, data: string) => { const w = await (await (await fs.root()).getFile(name, { create: true })).writable(); await w.write(data); await w.close(); };
const saved = async () => { const fs = new MemoryFilesystem(); await publishLibrary(fs, library("One"), () => []); return fs; };
const NEXT = "archie-files-new.json", LIST = "archie-files.json", MARKER = "archie.json";

it("a save is whole, and so is a second one over it", async () => {
  const fs = await saved();
  expect(await isWholeTree(fs)).toBe(true);
  await publishLibrary(fs, library("Two"), () => [], { leaveSame: true });
  expect(await isWholeTree(fs)).toBe(true);
});

it("the second list says that a save runs, until the marker of that save is there", async () => {
  const fs = await saved(), before = await text(fs, LIST);
  await put(fs, NEXT, before);
  expect(await isWholeTree(fs)).toBe(false);
  await publishLibrary(fs, library("Two"), () => []);
  await put(fs, NEXT, before); // a kill after the marker, before the list goes
  expect(await isWholeTree(fs)).toBe(true);
  await put(fs, NEXT, "");
  expect(await isWholeTree(fs)).toBe(false);
});

it("a marker or a list of another save, or none, is not whole", async () => {
  const other = await saved();
  await publishLibrary(other, library("Two"), () => []);
  for (const [name, data] of [[MARKER, await text(other, MARKER)], [LIST, await text(other, LIST)], [MARKER, "{"], [LIST, '{\n "format"']] as const) {
    const fs = await saved();
    await put(fs, name, data);
    expect(await isWholeTree(fs), name).toBe(false);
  }
  for (const name of [MARKER, LIST]) { const fs = await saved(); await (await fs.root()).remove(name); expect(await isWholeTree(fs), name).toBe(false); }
});

it("nothing says it of an older Archie's tree, of another program's list, or of a folder that is no library", async () => {
  const old = await saved(), { files: _files, ...marker } = JSON.parse(await text(old, MARKER));
  await put(old, MARKER, JSON.stringify(marker));
  await put(old, "exhibits.json", "[]");
  expect(await isWholeTree(old)).toBe(true);
  const other = await saved();
  await put(other, NEXT, '{"mine":1}');
  expect(await isWholeTree(other)).toBe(true);
  expect(await isWholeTree(new MemoryFilesystem())).toBe(true);
});
