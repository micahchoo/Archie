// Which directory holds the library, and when the answer must be a refusal. The whole replace, with a page
// that dies at every write, is in apps/studio/src/replace-library-whole.test.ts.
import { expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import { isNotFound, type FsDirectory } from "../fs/seam.js";
import { isLibraryStore, openLibraryDir, pointToLibrary } from "./library-dir.js";
import { NotAnArchieLibraryError } from "./marker.js";

const put = async (dir: FsDirectory, name: string, text: string) => {
  const w = await (await dir.getFile(name, { create: true })).writable();
  await w.write(text);
  await w.close();
};
const project = async (marker?: string) => {
  const dir = await new MemoryFilesystem().root();
  if (marker !== undefined) await put(dir, "id-scheme.json", marker);
  return dir;
};

it.each([
  ["no marker", undefined],
  ["an empty marker, whose first write never ended", ""],
  ["the first id scheme", `{"idScheme":1}`],
  ["the present id scheme", `{"idScheme":2}`],
])("%s: the library is in the project itself", async (_name, marker) => {
  const dir = await project(marker);
  expect(await openLibraryDir(dir)).toEqual({ dir, store: null });
});

it("a library that was opened over another is in the directory that the marker names", async () => {
  const dir = await project(`{"idScheme":2}`);
  await put(dir, "library.json", "old");
  await put(await dir.getDirectory("lib-a1", { create: true }), "library.json", "new");
  await pointToLibrary(dir, "lib-a1");
  const found = await openLibraryDir(dir);
  expect(found.store).toBe("lib-a1");
  expect(new TextDecoder().decode(await (await found.dir.getFile("library.json")).readable())).toBe("new");
});

it.each([`{"idScheme":4,"store":"lib-a"}`, `{"idScheme":3}`, `{"idScheme":3,"store":"../other"}`])("a marker of a newer Archie is refused: %s", async (marker) => {
  await expect(openLibraryDir(await project(marker))).rejects.toThrow(NotAnArchieLibraryError);
});

it("a missing directory and a damaged marker are failures, and never read as 'no library yet'", async () => {
  for (const marker of [`{"idScheme":3,"store":"lib-gone"}`, "{ torn"]) {
    const e: unknown = await openLibraryDir(await project(marker)).then(() => null, (error: unknown) => error);
    expect(e).toBeInstanceOf(Error);
    expect(isNotFound(e)).toBe(false);
  }
});

it("a damaged marker beside a library of the first layout does not hide that library", async () => {
  const dir = await project("{ torn");
  await put(dir, "library.json", "{}");
  expect((await openLibraryDir(dir)).store).toBeNull();
});

it("knows the directories of libraries by name", () => {
  expect(["lib-m3x-9k", "exhibits", "lib-", "lib-a/b", "library.json"].map(isLibraryStore)).toEqual([true, false, false, false, false]);
});
