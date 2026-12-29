// What leaves Studio on each way out (ADR-0028): a copy for the public has what a visitor can see, a copy to work on or
// to keep has everything, and every copy that is opened again has its marks where they were drawn.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  MemoryFilesystem, ZipFilesystem, appendDelete, appendEdit, appendNew, asClientId, collectFiles, loadLibrary, projectHeads, workingToLibrary,
  type AnnotationLog, type FileContent, type Filesystem, type FsDirectory,
} from "@render/core";

const h = vi.hoisted(() => ({ out: null as null | Filesystem, site: null as null | Filesystem, html: "" }));
vi.mock("@render/core", async (original) => {
  const core = await original<typeof import("@render/core")>();
  return {
    ...core,
    publishToGitHub: async (files: Record<string, FileContent>) => {
      h.out = new core.MemoryFilesystem();
      for (const [path, content] of Object.entries(files)) {
        const names = path.split("/"), name = names.pop()!;
        let dir: FsDirectory = await h.out.root();
        for (const n of names) dir = await dir.getDirectory(n, { create: true });
        const w = await (await dir.getFile(name, { create: true })).writable();
        await w.write("text" in content ? content.text : new Uint8Array(Buffer.from(content.base64, "base64")).buffer);
        await w.close();
      }
      return { commitUrl: "c", pagesUrl: "p", pagesEnabled: true };
    },
  };
});
vi.mock("./binding.js", async (original) => ({
  ...(await original<typeof import("./binding.js")>()),
  supportsStreamingZipSave: () => false,
  saveZipToDisk: async (fs: Filesystem, name: string) => { h.out = fs; return { name }; },
  saveBagZip: async (bytes: Uint8Array, name: string) => { h.out = ZipFilesystem.fromZip(bytes); return name; },
  downloadHtml: (html: string) => { h.html = html; },
}));
vi.mock("./folder-backend.js", async (original) => ({
  ...(await original<typeof import("./folder-backend.js")>()),
  placeIn: async (chosen: unknown) => chosen,
  pickFolderBinding: async () => ({ fs: (h.out = h.site ?? new MemoryFilesystem()), name: "site", key: "k" }),
}));
vi.mock("./bake-async.js", async (original) => ({
  ...(await original<typeof import("./bake-async.js")>()),
  bakeDisplayMasterAsync: async () => ({ blob: new Blob(["small"], { type: "image/webp" }), width: 2400, height: 1600 }),
}));

import { publishDeps } from "./fake-publish-deps.js";
import { forgetLibraryForTests } from "./open-library.js";
import { createPublishFlows } from "./publish-flows.svelte.js";
import { resetSaveQueueForTests } from "./save-queue.svelte.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore } from "./stub-store.js";
import { saveAssetFile, saveLibraryMeta, type LibraryMeta } from "./store.js";

const BOX = [1200, 800, 600, 400];
const META: LibraryMeta = {
  title: "L",
  exhibits: [{
    id: "a", slug: "a", title: "A",
    objects: [{ id: "o1", source: "/assets/o1.jpg", label: "one", format: "image/jpeg", width: 6000, height: 4000 }],
    sections: [{ id: "s1", title: "One", objectId: "o1", start: `xywh=pixel:${BOX}` }],
  }],
};
function notes(): AnnotationLog {
  const source = "https://archie.demo/a/canvas/o1", lastEditor = asClientId("Ada");
  const target = (type: string, value: string) => ({ type: "SpecificResource" as const, source, selector: { type, value } as never });
  const body = (value: string) => ({ type: "TextualBody" as const, value });
  const box = appendNew([], { target: target("FragmentSelector", `xywh=pixel:${BOX}`), body: body("SECRET first wording"), lastEditor: asClientId("SECRET Bob"), now: 1 });
  let log = appendEdit(box.log, box.record.logicalId, { body: body("box"), lastEditor }).log;
  log = appendNew(log, { target: target("SvgSelector", `<svg><polygon points="1200,800 1800,800 1500,1600" /></svg>`), body: body("outline"), lastEditor, now: 2 }).log;
  const gone = appendNew(log, { target: source, body: body("SECRET deleted"), lastEditor, now: 3 });
  return appendDelete(gone.log, gone.record.logicalId, { lastEditor }).log;
}
const log = notes();
const flows = () => createPublishFlows(publishDeps(() => workingToLibrary(META), { loadAllLogs: async () => ({ a: log }) }));
type Flows = ReturnType<typeof flows>;

beforeEach(async () => {
  Object.assign(h, { out: null, site: null, html: "" });
  stubLocalStorage();
  resetSaveQueueForTests();
  forgetLibraryForTests();
  stubStore(new MemoryFilesystem());
  vi.stubGlobal("createImageBitmap", async () => ({ width: 48, height: 32, close() {} }));
  for (const level of ["warn", "info", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await saveLibraryMeta(META);
  await saveAssetFile("a", "o1.jpg", new Blob(["full"]));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const target = { owner: "me", repo: "site", branch: "gh-pages", token: "t" };
const ways: ["public" | "whole", string, (f: Flows) => Promise<unknown>][] = [
  ["public", "a website in a folder", (f) => f.localPublishFolder()],
  ["public", "the desktop's publish", async (f) => { h.out = await f.projectSiteFs(); }],
  ["public", "the token form's publish", (f) => f.publish(target)],
  ["public", "one .html file", async (f) => { await f.exportSelfContained(); h.out = ZipFilesystem.fromZip(Buffer.from(/library\+base64">([^<]+)</.exec(h.html)![1]!, "base64")); }],
  ["public", "a zip for visitors", (f) => f.downloadForVisitors()],
  ["public", "the preview", async (f) => { h.out = (await f.previewTree()).fs; }],
  ["whole", "a working copy", (f) => f.download()],
  ["whole", "a deposit copy", (f) => f.depositBag()],
  ["whole", "a save to a zip", (f) => f.downloadProjectZip()],
  ["whole", "a save to a folder", async (f) => { await f.writeToFolder(h.out = new MemoryFilesystem()); }],
];
/** The tree that went out. The payload of a deposit is one folder down. */
async function sent(): Promise<Filesystem> {
  const root = await h.out!.root();
  return root.getDirectory("data").then((data) => ({ root: async () => data }), () => h.out!);
}

it.each(ways.flatMap(([kind, name, send]) => (["archival", "web"] as const).map((tier) => [kind, name, tier, send] as const)))("%s: %s, with %s chosen", async (kind, _, tier, send) => {
  const f = flows();
  f.setTier(tier);
  await send(f);
  const tree = await sent();
  const secrets = Object.entries(await collectFiles(await tree.root())).filter(([, c]) => /SECRET/.test("text" in c ? c.text : Buffer.from(c.base64, "base64").toString("latin1")));
  if (kind === "public") expect(secrets.map(([path]) => path)).toEqual([]);
  else expect(secrets.length).toBeGreaterThan(0);

  const { library, logs } = await loadLibrary(tree);
  const image = library.exhibits[0]!.objects[0]!;
  expect(image.width).toBe(kind === "public" && tier === "web" ? 2400 : 6000);
  // Every number of every mark, as a part of the image: within one pixel of the place where it was drawn.
  const k = image.width! / 6000;
  const drawn = [...projectHeads(logs.a!).map((n) => (n.target as { selector: { value: string } }).selector.value), library.exhibits[0]!.sections![0]!.start!].map((v) => v.match(/\d+(\.\d+)?/g)!.map(Number));
  const wanted = [BOX, [1200, 800, 1800, 800, 1500, 1600], BOX];
  expect(drawn.map((mark) => mark.length)).toEqual(wanted.map((mark) => mark.length));
  drawn.forEach((mark, i) => mark.forEach((n, j) => expect(Math.abs(n - wanted[i]![j]! * k)).toBeLessThan(1)));
});

it("a website written again over one from an older Archie loses that one's histories", async () => {
  const f = flows();
  await f.writeToFolder(h.site = new MemoryFilesystem()); // as the older one wrote it: everything, and a reader
  await (await (await h.site.root()).getFile("viewer.html", { create: true })).writable().then((w) => w.close());
  await f.localPublishFolder();
  const files = await collectFiles(await h.site.root());
  expect(Object.entries(files).filter(([, c]) => "text" in c && /SECRET/.test(c.text)).map(([path]) => path)).toEqual([]);
});

it("a website in the same folder at another quality has only the pictures of that quality", async () => {
  const site = h.site = new MemoryFilesystem(), f = flows();
  const pictures = async () => Object.keys(await collectFiles(await site.root())).filter((path) => /^a\/(assets|.*_files)/.test(path));
  for (const [tier, picture] of [["archival", "o1.jpg"], ["web", "o1.webp"], ["archival", "o1.jpg"]] as const) {
    f.setTier(tier);
    await f.localPublishFolder();
    expect(await pictures()).toEqual([`a/assets/${picture}`]);
  }
});
