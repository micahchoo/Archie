// D1: every way that Studio has to give a copy to visitors, looked through for a hidden item, file by file. The rule and
// its hard cases are in render-core (`public-library.ts`, `hidden-item.test.ts`). This one is about the ways out: a new
// one has to be added to WAYS_OUT, and must then hold the promise as well.
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  MemoryFilesystem, ZipFilesystem, appendNew, asClientId, asExhibitId, asLibraryId, asObjectId, collectFiles,
  type FileContent, type Filesystem, type Library,
} from "@render/core";

const h = vi.hoisted(() => ({ pushed: null as Record<string, FileContent> | null, zip: null as ZipFilesystem | null, picked: null as Filesystem | null, html: "" }));

vi.mock("@render/core", async (original) => ({
  ...(await original<typeof import("@render/core")>()),
  publishToGitHub: async (files: Record<string, FileContent>) => { h.pushed = files; return { commitUrl: "", pagesUrl: "https://o.github.io/r/", pagesEnabled: true }; },
}));
vi.mock("./store.js", async (original) => ({
  ...(await original<typeof import("./store.js")>()),
  openExhibitStructureDirIfExists: async () => null,
  readAssetBlob: async (_slug: string, name: string) => new Blob([`master of ${name}`]),
  readThumbBytes: async (_slug: string, name: string) => new Blob([`thumbnail of ${name}`]),
  readOriginalBlob: async (_slug: string, name: string) => new Blob([`original of ${name}`]),
}));
vi.mock("./binding.js", async (original) => ({
  ...(await original<typeof import("./binding.js")>()),
  supportsStreamingZipSave: () => false,
  saveZipToDisk: async (fs: ZipFilesystem, name: string) => { h.zip = fs; return { name }; },
  saveBagZip: async (bytes: Uint8Array, name: string) => { h.zip = ZipFilesystem.fromZip(bytes); return name; },
}));
vi.mock("./folder-backend.js", async (original) => ({
  ...(await original<typeof import("./folder-backend.js")>()),
  pickFolderBinding: async () => ({ fs: (h.picked ??= new MemoryFilesystem()), name: "site" }),
}));
vi.mock("./single-file-export.js", async (original) => {
  const actual = await original<typeof import("./single-file-export.js")>();
  return { ...actual, buildSingleFileHtml: (input: Parameters<typeof actual.buildSingleFileHtml>[0]) => (h.html = actual.buildSingleFileHtml(input)) };
});

import { createPublishFlows } from "./publish-flows.svelte.js";
import { publishDeps } from "./fake-publish-deps.js";

const at = (id: string) => `https://archie.demo/plates/canvas/${id}`;
const text = (value: string) => ({ type: "TextualBody" as const, value });
const first = appendNew([], { target: at("SECRET-id"), body: text("SECRET note"), lastEditor: asClientId("SECRET person"), now: 1 });
const log = appendNew(first.log, { target: at("o1"), body: text("Shown, see [that](archie:plates/#/o/SECRET-id)"), lastEditor: asClientId("Ada"), now: 2 }).log;
const library = (hidden: boolean): Library => ({
  id: asLibraryId("lib"), title: "L",
  exhibits: [{
    id: asExhibitId("ex"), slug: "plates", title: "Plates", cover: "/assets-thumb/SECRET-file.txt",
    objects: [
      { id: asObjectId("SECRET-id"), source: "/assets/SECRET-file.txt", thumbnail: "/assets-thumb/SECRET-file.txt", originalName: "SECRET original.txt", label: "SECRET title", summary: "SECRET description", width: 10, height: 10, ...(hidden ? { hidden: true as const } : {}) },
      { id: asObjectId("o1"), source: "https://img.example/one.jpg", label: "Item one", width: 10, height: 10 },
    ],
    sections: [{ id: "s", title: "About it", objectId: "SECRET-id", start: "xywh=pixel:1,1,1,1", prose: "Words that stay" }],
  }],
});
const flowsFor = (hidden: boolean) => createPublishFlows(publishDeps(() => library(hidden), { canFolder: () => true, loadAllLogs: async () => ({ ex: log }) }));
type Flows = ReturnType<typeof flowsFor>;
type Files = Record<string, FileContent>;
const filesOf = async (fs: Filesystem): Promise<Files> => collectFiles(await fs.root());

const TARGET = { owner: "o", repo: "r", branch: "gh-pages", token: "t" };
const WAYS_OUT: [string, (flows: Flows) => Promise<Files>][] = [
  ["a website in a folder", async (flows) => { await flows.localPublishFolder(); return filesOf(h.picked!); }],
  ["GitHub, with a token", async (flows) => { await flows.publish(TARGET); return h.pushed!; }],
  ["GitHub, with the originals", async (flows) => { await flows.publish(TARGET, { includeOriginals: true }); return h.pushed!; }],
  ["GitHub, from the desktop app", async (flows) => filesOf(await flows.projectSiteFs("https://o.github.io/r/"))],
  ["the preview", async (flows) => filesOf((await flows.previewTree()).fs)],
  ["the single .html file", async (flows) => {
    expect(await flows.exportSelfContained()).toEqual({ ok: true });
    const parts = [...h.html.matchAll(/<script class="archie-library"[^>]*>([^<]*)</g)].map((m) => Buffer.from(m[1]!, "base64"));
    const page = h.html.replace(/<script class="archie-library"[^>]*>[^<]*</g, "");
    return { ...await filesOf(ZipFilesystem.fromZip(new Uint8Array(Buffer.concat(parts)))), "library.html": { text: page } };
  }],
];
const withSecret = (files: Files) => Object.entries(files).filter(([path, c]) => /SECRET/.test(path + ("text" in c ? c.text : Buffer.from(c.base64, "base64").toString("latin1")))).map(([path]) => path);

beforeEach(() => {
  Object.assign(h, { pushed: null, zip: null, picked: null, html: "" });
  for (const m of ["warn", "info"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  vi.stubGlobal("document", { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } });
  vi.stubGlobal("fetch", async () => new Response(""));
});

describe.each(WAYS_OUT)("%s", (_name, make) => {
  it("has the item while it is shown, so this look can find it", async () => {
    const found = withSecret(await make(flowsFor(false)));
    expect(found).toEqual(expect.arrayContaining(["plates/manifest.json", "plates/index.html", "search.json", "images.json", "plates/assets/SECRET-file.txt"]));
  });

  // Waits for the call in site.ts. When these are red, it is there: make them an `it`.
  it.fails("has nothing of it when it is hidden", async () => {
    const files = await make(flowsFor(true));
    expect(Object.keys(files)).toContain("plates/manifest.json");
    expect(withSecret(files)).toEqual([]);
  });
});

describe("the copies that are for the author", () => {
  it("keep the item, with its mark: a save and a working copy", async () => {
    const flows = flowsFor(true), folder = new MemoryFilesystem();
    await flows.writeToFolder(folder);
    const marked = (files: Files, path = "plates/manifest.json") => (files[path] as { text: string }).text.includes('"archie:hidden": true');
    expect(marked(await filesOf(folder))).toBe(true);
    await flows.download();
    expect(marked(await filesOf(h.zip!))).toBe(true);
  });
  it("a deposit has nothing of it, because archives show what they get", async () => {
    await flowsFor(false).depositBag();
    expect(withSecret(await filesOf(h.zip!)).some((path) => path.endsWith("data/plates/manifest.json"))).toBe(true);
    await flowsFor(true).depositBag();
    const files = await filesOf(h.zip!);
    expect(Object.keys(files).some((path) => path.endsWith("data/plates/manifest.json"))).toBe(true);
    expect(withSecret(files)).toEqual([]);
  });
});
