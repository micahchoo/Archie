// A person has two folders, the website and their work, and can put the wrong one on a server. So the work has nothing
// that a server shows as a site: this reads every file of it.
import { describe, expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import type { Filesystem, FsDirectory } from "../fs/seam.js";
import { ZipFilesystem } from "../fs/zip.js";
import type { AObject, Library } from "../model/model.js";
import { appendNew } from "../spine/log.js";
import type { AnnotationLog } from "../wadm/types.js";
import { asClientId, asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import { forDisk } from "./disk-names.js";
import { openArchieLibrary, openArchieLibraryFromUrl } from "./open.js";
import { canvasIdFor } from "../iiif/canvasid.js";
import { loadLibrary, publishLibrary, type PublishOptions } from "./site.js";
import { seedWritableFs } from "../fs/conformance.js";
import { readText } from "../fs/test-read.js";

const item = (id: string, hidden?: true): AObject => ({ id: asObjectId(id), label: `Item ${id}`, source: `/assets/${id}.jpg`, width: 10, height: 10, ...(hidden ? { hidden } : {}) });
const library: Library = {
  id: asLibraryId("lib"), title: "Harbour", creator: "A. Keeper",
  exhibits: [
    { id: asExhibitId("boats"), slug: "boats", title: "Boats", objects: [item("one"), item("donor", true)] },
    { id: asExhibitId("empty"), slug: "empty", title: "Nothing yet", objects: [] },
  ],
} as Library;
const log = appendNew([], { target: canvasIdFor("", "boats", "donor"), body: [{ type: "TextualBody", value: "the donor lived in Mill Street" }], motivation: "commenting", lastEditor: asClientId("me"), modifiedAt: "2026-01-01T00:00:00Z" } as never).log as AnnotationLog;
const options: PublishOptions = { baseUrl: "", notFoundPage: true, getAsset: async () => new Uint8Array([1, 2, 3]).buffer };
const save = (fs: Filesystem, more: PublishOptions = {}, of = library) => { const [lib, opts] = forDisk(of, { ...options, notFoundPage: undefined as never, ...more }); return publishLibrary(fs, lib, (id) => (id === "boats" ? log : []), opts); };
const site = (fs: Filesystem, more: PublishOptions = {}) => publishLibrary(fs, library, (id) => (id === "boats" ? log : []), { ...options, ...more });
async function all(fs: Filesystem): Promise<string[]> {
  const found: string[] = [], walk = async (dir: FsDirectory, at: string): Promise<void> => { for await (const e of dir.entries()) if (e.kind === "file") found.push(at + e.name); else await walk(await dir.getDirectory(e.name), `${at}${e.name}/`); };
  await walk(await fs.root(), "");
  return found.sort();
}
/** What a visitor or a search engine would see of the tree on a server. */
async function expectNoSite(fs: Filesystem, theirs: string[] = []): Promise<void> {
  const files = await all(fs);
  expect(files.filter((path) => !/\.json$|^boats\/assets\//.test(path) && !theirs.includes(path))).toEqual(["index.html"]);
  expect(files.filter((path) => /search\.json$|sitemap/.test(path))).toEqual([]);
  const page = await readText(fs, ["index.html"]);
  expect(page).toContain("This is a saved library, not the website.");
  expect(page).toContain(`<meta name="robots" content="noindex">`);
  expect(page).not.toMatch(/Harbour|Boats|Item|donor|Mill Street|Published with/);
}

describe("a saved library is not a website", () => {
  it("has one page, which says so and shows nothing of it, and it still opens whole", async () => {
    const fs = new MemoryFilesystem();
    await save(fs);
    await expectNoSite(fs);
    const back = await loadLibrary(fs);
    expect(back.library.exhibits.map((e) => [e.slug, e.objects.length])).toEqual([["boats", 2], ["empty", 0]]);
    expect(JSON.stringify(back)).toContain("Mill Street");
  });

  it.each([["whole", {}], ["with only some exhibits written again", { incremental: { exhibits: new Set<string>(), reassets: new Set<string>() } }]])("a folder from before loses its pages at the next save, %s, and a person's own files stay", async (_, how) => {
    const fs = new MemoryFilesystem();
    await site(fs);
    expect(await all(fs)).toEqual(expect.arrayContaining(["boats/index.html", "empty/index.html", "search.json", "sitemap.xml", "404.html"]));
    await seedWritableFs(fs, { "mine.html": "MINE", "boats/mine.html": "MINE" });
    await save(fs, how);
    await expectNoSite(fs, ["mine.html", "boats/mine.html"]);
  });

  it("a page that a person puts there later stays, also when Archie's list of its files is gone", async () => {
    const theirs = ["boats/index.html", "empty/index.html", "sitemap.xml"];
    for (const lost of [false, true]) {
      const fs = new MemoryFilesystem();
      await save(fs);
      await seedWritableFs(fs, Object.fromEntries(theirs.map((path) => [path, "MINE"])));
      if (lost) await (await fs.root()).remove("archie-files.json");
      await save(fs);
      for (const path of theirs) expect(await readText(fs, path.split("/")), `${path} ${lost}`).toBe("MINE");
      expect(await readText(fs, ["index.html"])).toContain("This is a saved library");
    }
  });

  it("does not open from a server, and opens from a disk", async () => {
    const zipped = async (write: typeof save) => { const fs = new ZipFilesystem(); await write(fs); return fs.toZip(); };
    const serve = (zip: Uint8Array) => ({ fetch: (async () => new Response(zip.slice().buffer)) as typeof fetch });
    const saved = await zipped(save), published = await zipped((fs) => site(fs, { presentOnly: true }));
    await expect(openArchieLibraryFromUrl("https://x.example/a.zip", serve(saved))).rejects.toThrow("This is a saved library, not the website.");
    await expect(openArchieLibrary(saved)).resolves.toBeDefined();
    await expect(openArchieLibraryFromUrl("https://x.example/a.zip", serve(published))).resolves.toBeDefined();
  });
});
