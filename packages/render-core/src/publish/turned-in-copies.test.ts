// ADR-0033: a join needs to know how a picture stood in the other copy. Visitors do not.
import { expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import { loadLibrary, publishLibrary } from "./site.js";
import { libraryToWorking, workingToLibrary, type WorkingLibraryMeta } from "./working.js";

const META = { exhibits: [{ id: "ex-a", slug: "a", title: "A", objects: [{ id: "1", source: "https://x.example/1.jpg", label: "One", width: 300, height: 400, turned: 1 }, { id: "2", source: "https://x.example/2.jpg", label: "Two", replaced: "3fa9c1d2" }] }] } as WorkingLibraryMeta;
const copy = async (presentOnly: boolean) => {
  const fs = new MemoryFilesystem();
  await publishLibrary(fs, workingToLibrary(META), () => [], { baseUrl: "https://y.example/", ...(presentOnly ? { presentOnly: true as const } : {}) });
  return libraryToWorking((await loadLibrary(fs)).library).exhibits[0]!.objects.map((o) => o.turned ?? o.replaced);
};
it("the author's own copy says how often a picture was turned and that a file was replaced, and a public copy does not", async () => {
  expect(await copy(false)).toEqual([1, "3fa9c1d2"]);
  expect(await copy(true)).toEqual([undefined, undefined]);
});
