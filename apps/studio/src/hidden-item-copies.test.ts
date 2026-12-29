// D1: every way that Studio has to give a copy to visitors, looked through for a hidden item, file by file. The rule and
// its hard cases are in render-core (`public-library.ts`, `hidden-item.test.ts`). This one is about the ways out: a new
// one has to be added to WAYS_OUT, and must then hold the promise as well.
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  MemoryFilesystem, ZipFilesystem, appendEdit, appendNew, asClientId, asExhibitId, asLibraryId, asObjectId, collectFiles, libraryToWorking, loadLibrary, workingToLibrary,
  type FileContent, type Filesystem, type Library,
} from "@render/core";

const h = vi.hoisted(() => ({ pushed: null as Record<string, FileContent> | null, zip: null as ZipFilesystem | null, picked: null as Filesystem | null, html: "", read: [] as string[] }));

vi.mock("@render/core", async (original) => ({
  ...(await original<typeof import("@render/core")>()),
  publishToGitHub: async (files: Record<string, FileContent>) => { h.pushed = files; return { commitUrl: "", pagesUrl: "https://o.github.io/r/", pagesEnabled: true }; },
}));
vi.mock("./store.js", async (original) => ({
  ...(await original<typeof import("./store.js")>()),
  openExhibitStructureDirIfExists: async () => null,
  readAssetBlob: async (_slug: string, name: string) => { h.read.push(name); return new Blob([`master of ${name}`]); },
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
      { id: asObjectId("SECRET-id"), source: "/assets/SECRET-file.txt", thumbnail: "/assets-thumb/SECRET-file.txt", originalName: "SECRET original.txt", fileName: "Disk SECRET.txt", label: "SECRET title", summary: "SECRET description", width: 10, height: 10, ...(hidden ? { hidden: true as const } : {}) },
      { id: asObjectId("o1"), source: "https://img.example/one.jpg", fileName: "Disk name of one.jpg", label: "Item one", requiredStatement: { label: "Credit", value: "Tollmar Studio" }, width: 10, height: 10 },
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
  ["GitHub, from the desktop app", async (flows) => filesOf(await flows.projectSiteFs("https://o.github.io/r/"))],
  ["a zip for visitors", async (flows) => { expect(await flows.downloadForVisitors()).not.toBeNull(); return filesOf(h.zip!); }],
  ["the preview", async (flows) => filesOf((await flows.previewTree()).fs)],
  ["the single .html file", async (flows) => {
    expect(await flows.exportSelfContained()).toEqual({ ok: true });
    const parts = [...h.html.matchAll(/<script class="archie-library"[^>]*>([^<]*)</g)].map((m) => Buffer.from(m[1]!, "base64"));
    const page = h.html.replace(/<script class="archie-library"[^>]*>[^<]*</g, "");
    return { ...await filesOf(ZipFilesystem.fromZip(new Uint8Array(Buffer.concat(parts)))), "library.html": { text: page } };
  }],
];
const withSecret = (files: Files) => Object.entries(files).filter(([path, c]) => /SECRET/.test(path + ("text" in c ? c.text : Buffer.from(c.bytes).toString("latin1")))).map(([path]) => path);

const withDiskName = (files: Files) => Object.entries(files).filter(([path, c]) => /Disk/.test(path + ("text" in c ? c.text : Buffer.from(c.bytes).toString("latin1")))).map(([path]) => path);

beforeEach(() => {
  Object.assign(h, { pushed: null, zip: null, picked: null, html: "", read: [] });
  for (const m of ["warn", "info"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  vi.stubGlobal("document", { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } });
  vi.stubGlobal("fetch", async () => new Response(""));
});

describe.each(WAYS_OUT)("%s", (_name, make) => {
  it("has the item while it is shown, so this look can find it", async () => {
    const found = withSecret(await make(flowsFor(false)));
    expect(found).toEqual(expect.arrayContaining(["plates/manifest.json", "plates/index.html", "search.json", "images.json", "plates/assets/SECRET-id"]));
  });

  it("never has the name that a file had on the author's disk, whether items are hidden or not", async () => {
    for (const hidden of [false, true]) {
      h.picked = null;
      const files = await make(flowsFor(hidden));
      expect(withDiskName(files)).toEqual([]);
      expect((files["search.json"] as { text: string }).text).toContain("Tollmar Studio"); // the search for visitors has what is on the page
    }
  });

  it("has nothing of it when it is hidden", async () => {
    const files = await make(flowsFor(true));
    expect(Object.keys(files)).toContain("plates/manifest.json");
    expect(withSecret(files)).toEqual([]);
    expect(h.read).toEqual([]); // its picture is not even read, so nobody waits for its conversion
  });
});

describe("before a copy is made, the window can say", () => {
  const opened = async (hidden: boolean) => { const flows = flowsFor(hidden); flows.openMenu("export"); await vi.waitFor(() => expect(flows.toKnow).not.toBeNull()); return flows.toKnow!; };
  it("which items stay here, and which links lose their place", async () => {
    const { hidden, twoVersions } = await opened(true);
    expect(hidden.items.map((i) => i.label)).toEqual(["SECRET title"]);
    expect(hidden.links).toEqual([{ exhibitSlug: "plates", in: "note", name: "Plates", text: "that" }]);
    expect(twoVersions).toBeNull();
    expect((await opened(false)).hidden.items).toEqual([]);
  });
  it("that a note still has two versions, but not when it is on a hidden item", async () => {
    const twice = (on: string) => {
      const base = appendNew([], { target: at(on), body: text("First"), lastEditor: asClientId("Ada"), now: 1 }), id = base.record.logicalId;
      const [a, b] = ["Ada", "Grace"].map((who, i) => appendEdit(base.log, id, { body: text(who), lastEditor: asClientId(who), now: 2 + i }).log.at(-1)!);
      return [...base.log, a!, b!];
    };
    for (const [on, count] of [["o1", 1], ["SECRET-id", undefined]] as const) {
      const flows = createPublishFlows(publishDeps(() => library(true), { loadAllLogs: async () => ({ ex: twice(on) }) }));
      flows.openMenu();
      await vi.waitFor(() => expect(flows.toKnow).not.toBeNull());
      expect(flows.toKnow!.twoVersions?.count).toBe(count);
    }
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
  it("keep the name that each file had, and it comes back with them; a deposit does not have it", async () => {
    const flows = flowsFor(true), folder = new MemoryFilesystem();
    await flows.writeToFolder(folder);
    await flows.download();
    for (const fs of [folder, h.zip!]) {
      expect(withDiskName(await filesOf(fs))).toContain("plates/manifest.json");
      const back = libraryToWorking((await loadLibrary(fs)).library);
      expect(back.exhibits[0]!.objects.map((o) => o.fileName)).toEqual(["Disk SECRET.txt", "Disk name of one.jpg"]);
      expect(workingToLibrary(back).exhibits[0]!.objects.map((o) => o.fileName)).toEqual(["Disk SECRET.txt", "Disk name of one.jpg"]);
    }
    for (const hidden of [false, true]) { await flowsFor(hidden).depositBag(); expect(withDiskName(await filesOf(h.zip!))).toEqual([]); }
  });
  it("a deposit has nothing of it, because archives show what they get", async () => {
    await flowsFor(false).depositBag();
    expect(withSecret(await filesOf(h.zip!)).some((path) => path.endsWith("data/plates/manifest.json"))).toBe(true);
    h.read = [];
    await flowsFor(true).depositBag();
    expect(h.read).toEqual([]);
    const files = await filesOf(h.zip!);
    expect(Object.keys(files).some((path) => path.endsWith("data/plates/manifest.json"))).toBe(true);
    expect(withSecret(files)).toEqual([]);
  });
});
