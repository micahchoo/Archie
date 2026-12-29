// What the next publish takes away from a site on GitHub, in the words of the screen. A site can have original photos
// from an earlier Archie: the next publish takes them off, and says so before the press.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "svelte/server";
import { MemoryFilesystem, asExhibitId, asLibraryId, asObjectId, collectFiles, publishLibrary, type Library } from "@render/core";
import BeforePublish from "./BeforePublish.svelte";
import { publishDeps } from "./fake-publish-deps.js";
import { createPublishFlows } from "./publish-flows.svelte.js";

const exhibit = (slug: string, title: string, originalName?: string, hidden = false): Library["exhibits"][number] => ({
  id: asExhibitId(slug), slug, title, objects: [{ id: asObjectId(`${slug}-1`), source: "/assets/a.png", label: "A", width: 1, height: 1, ...(originalName ? { originalName } : {}), ...(hidden ? { hidden: true } : {}) }],
});
const library: Library = { id: asLibraryId("l"), title: "L", exhibits: [exhibit("letters", "Family letters", "phone.heic"), exhibit("maps", "Maps", "scan.tif"), exhibit("secret", "Hidden box", "box.tif", true), exhibit("plain", "Plain")] };
const target = { owner: "me", repo: "site", token: "t" };
const LETTERS = "The original photos of “Family letters”. An earlier Archie put them there, and no page showed them. Your library keeps them.";
const MORE = "There can be more: Archie could not check all files of this site.";

/** A site that Archie made, with its list of files, and with the originals of these exhibits. */
async function site(withOriginals: string[]): Promise<Record<string, string>> {
  const fs = new MemoryFilesystem();
  await publishLibrary(fs, library, () => [], {
    getAsset: async () => new Blob(["full"]), getOriginal: async (slug: string) => (withOriginals.includes(slug) ? new Blob(["tif"]) : null),
    getViewerBundle: async () => new Map([["archie-viewer.js", "/*! Archie reader */"]]),
  } as Parameters<typeof publishLibrary>[3]);
  return Object.fromEntries(await Promise.all(Object.entries(await collectFiles(await fs.root())).map(async ([path, c]) => [path, "text" in c ? c.text : "x".repeat(await sizeOf(c))])));
}
const sizeOf = async (c: object): Promise<number> => ("base64" in c ? atob(c.base64 as string).length : (c as { bytes: Blob }).bytes.size);
/** GitHub with these files on the branch. `cut`: it lists all files but the last one. */
function online(files: Record<string, string>, cut = false): string[] {
  const asked: string[] = [], paths = Object.keys(files);
  const tops = [...new Set(paths.map((p) => p.split("/")[0]!))].map((path) => ({ path, type: path in files ? "blob" : "tree", sha: path }));
  vi.stubGlobal("fetch", async (url: string) => {
    const at = decodeURIComponent(url.split("/git/")[1]!);
    asked.push(at);
    if (at === "trees/gh-pages") return Response.json({ tree: tops });
    if (at !== "trees/gh-pages?recursive=1") return new Response(files[at.replace("blobs/", "")]);
    const tree = [...tops.filter((t) => t.type === "tree"), ...paths.map((path) => ({ path, type: "blob", sha: path, size: files[path]!.length }))];
    return Response.json({ tree: cut ? tree.slice(0, -1) : tree, truncated: cut });
  });
  return asked;
}
const goes = () => createPublishFlows(publishDeps(() => library)).whatGoes(target);
const said = (going: Awaited<ReturnType<typeof goes>> | null) =>
  render(BeforePublish, { props: { url: "https://me.github.io/site/", probe: null, tier: "archival", exhibitCount: 4, going, onselecttier: () => {} } })
    .body.replace(/<!--.*?-->|<[^>]+>/g, "").replace(/\s+/g, " ");
afterEach(() => vi.unstubAllGlobals());

it("names the exhibits whose original photos go, in the words of the screen, also of a hidden item", async () => {
  const asked = online(await site(["letters", "secret"]));
  const going = await goes();
  expect(going).toEqual({ canBeMore: false, entries: [{ name: "letters/assets-original", folder: true, originalsOf: "Family letters" }, { name: "secret/assets-original", folder: true, originalsOf: "Hidden box" }] });
  expect(asked).toEqual(["trees/gh-pages?recursive=1", "blobs/archie.json", "blobs/archie-files.json"]); // no question for each exhibit
  expect(said(going)).toContain(LETTERS);
  expect(said(going)).not.toContain("assets-original");
  expect(said(going)).not.toContain("There can be more");
});

it("names a person's own file beside the originals by its path", async () => {
  online({ ...await site(["letters"]), "letters/assets-original/mine.txt": "MINE" });
  const going = await goes();
  expect(going.entries).toEqual([{ name: "letters/assets-original", folder: true, originalsOf: "Family letters" }, { name: "letters/assets-original/mine.txt", folder: false }]);
  expect(said(going)).toContain("letters/assets-original/mine.txt");
});

it("does not say that the library keeps originals that it does not have", async () => {
  online({ "plain/assets-original/lost.tif": "tif" });
  const going = await goes();
  expect(going.entries).toEqual([{ name: "plain/assets-original", folder: true }]);
  expect(said(going)).not.toContain("Your library keeps them");
});

it.each([["an older Archie made it", false], ["GitHub cut the list", true]])("says that there can be more when it found something and %s", async (_why, cut) => {
  const { "archie-files.json": list, ...old } = await site(["letters"]);
  online({ ...old, ...(cut ? { "archie-files.json": list! } : {}), "plain/zz.txt": "MINE", "zzz.txt": "MINE" }, cut);
  const going = await goes();
  expect(going.canBeMore).toBe(true);
  expect(said(going)).toContain(LETTERS);
  expect(said(going)).toContain(MORE);
});

it("says nothing of originals when the site has none, and does not guess when it cannot know", async () => {
  online(await site([]));
  expect(await goes()).toEqual({ canBeMore: false, entries: [] });
  expect(said(await goes())).toContain("Archie found no other files there");
  const { "archie-files.json": _, ...old } = await site([]);
  online(old);
  await expect(goes()).rejects.toThrow("can't tell");
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 500 }));
  await expect(goes()).rejects.toThrow("Couldn't publish");
  expect(said(null)).toContain("Everything that is on the gh-pages branch"); // what the screen shows then
});
