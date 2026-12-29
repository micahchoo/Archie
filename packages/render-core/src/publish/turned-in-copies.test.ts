// ADR-0033: a join needs to know how a picture stood in the other copy. Visitors do not.
import { expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import { loadLibrary, publishLibrary } from "./site.js";
import { libraryToWorking, workingToLibrary, type WorkingLibraryMeta } from "./working.js";

const META = { exhibits: [{ id: "ex-a", slug: "a", title: "A", objects: [{ id: "1", source: "https://x.example/1.jpg", label: "One", width: 300, height: 400, turned: 1 }, { id: "2", source: "https://x.example/2.jpg", label: "Two" }] }] } as WorkingLibraryMeta;
const copy = async (presentOnly: boolean) => {
  const fs = new MemoryFilesystem();
  await publishLibrary(fs, workingToLibrary(META), () => [], { baseUrl: "https://y.example/", ...(presentOnly ? { presentOnly: true as const } : {}) });
  return libraryToWorking((await loadLibrary(fs)).library).exhibits[0]!.objects.map((o) => o.turned);
};
it("the author's own copy says how often a picture was turned, and a public copy does not", async () => {
  expect(await copy(false)).toEqual([1, undefined]);
  expect(await copy(true)).toEqual([undefined, undefined]);
});
