// Reading a library asks for a few small files of each exhibit. On a network drive each answer takes a while,
// so the exhibits must not wait for each other, and the result must not depend on who answers first.
import { expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import type { Filesystem, FsDirectory } from "../fs/seam.js";
import type { Library } from "../model/model.js";
import { asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import { loadLibrary, publishLibrary } from "./site.js";

const SLUGS = ["h", "b", "g", "a", "f", "c", "e", "d"];
async function site(): Promise<MemoryFilesystem> {
  const library: Library = {
    id: asLibraryId("L"), title: "L",
    exhibits: SLUGS.map((slug) => ({ id: asExhibitId(slug), slug, title: `Exhibit ${slug}`, objects: [{ id: asObjectId("o1"), source: "https://example.org/1.jpg", label: "one" }] })),
  };
  const fs = new MemoryFilesystem();
  await publishLibrary(fs, library, () => []);
  return fs;
}
/** `fs`, where the first read of an exhibit's manifest waits for `gate`. */
function slow(fs: Filesystem, gate: (slug: string) => Promise<void>): Filesystem {
  const waits = (dir: FsDirectory, at: string): FsDirectory => ({
    getDirectory: async (name, o) => waits(await dir.getDirectory(name, o), name),
    getFile: async (name, o) => { if (name === "manifest.json") await gate(at); return dir.getFile(name, o); },
    remove: (name) => dir.remove(name),
    entries: () => dir.entries(),
  });
  return { root: async () => waits(await fs.root(), "") };
}

it("reads six exhibits together, and keeps the order of the library when the last one answers first", async () => {
  const waiting: { slug: string; answer: () => void }[] = [];
  const done = loadLibrary(slow(await site(), (slug) => new Promise((answer) => { waiting.push({ slug, answer }); })));
  const settled = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };

  await settled();
  expect(waiting.map((w) => w.slug)).toEqual(SLUGS.slice(0, 6));
  while (waiting.length > 0) { waiting.pop()!.answer(); await settled(); }

  const { library, logs } = await done;
  expect(library.exhibits.map((e) => [e.slug, e.title])).toEqual(SLUGS.map((slug) => [slug, `Exhibit ${slug}`]));
  expect(Object.keys(logs)).toEqual(SLUGS);
});

it("does not open a library when one exhibit cannot be read", async () => {
  const broken = slow(await site(), async (slug) => { if (slug === "g") throw new Error("the drive did not answer"); });
  await expect(loadLibrary(broken)).rejects.toThrow("the drive did not answer");
});
