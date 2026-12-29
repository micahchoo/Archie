// The desktop app's reader (View → Viewer) over Studio's library folder. The Tauri side is a fake of the native
// calls over a real folder, so the code from here to the native call is the shipped one. That the packaged app
// allows these calls, and that its web view shows the addresses, only the packaged app can prove.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, promises as fsp } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createOpenLibrary } from "@render/reader/library";
import { memoryHost } from "@render/reader/memory-host";
import { createReader } from "@render/reader/reader";
import { WORKING_IRI_BASE, WORKING_PROJECT, appendNew, asClientId, collectFiles, writeAnnotations, type AnnotationLog, type FsDirectory } from "@render/core";
import { NodeFilesystem } from "@render/core/node";
import { fakeOpfsRoot } from "./fake-opfs.js";
import { HOME } from "./home-library.js";

let appData: string;
let calls: string[];
const READS = ["exists", "stat", "read_file", "read_dir"];

/** The native calls of plugin-fs and of the path API. An error is a string, as the plugin sends it. */
async function invoke(cmd: string, args: { path: string; directory: number; paths: string[] }): Promise<unknown> {
  if (cmd === "plugin:path|resolve_directory") return appData;
  if (cmd === "plugin:path|join") return join(...args.paths);
  const name = cmd.replace("plugin:fs|", "");
  calls.push(`${name} ${args.path}`);
  try {
    if (name === "exists") return await fsp.access(args.path).then(() => true, () => false);
    if (name === "stat") { const s = await fsp.stat(args.path); return { size: s.size, mtime: s.mtimeMs, isFile: s.isFile(), isDirectory: s.isDirectory() }; }
    if (name === "read_file") { const b = await fsp.readFile(args.path); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }
    if (name === "read_dir") return (await fsp.readdir(args.path, { withFileTypes: true })).map((d) => ({ name: d.name, isDirectory: d.isDirectory(), isFile: d.isFile(), isSymlink: false }));
    if (name === "mkdir") return void await fsp.mkdir(args.path, { recursive: true });
  } catch (e) {
    throw `failed: ${String(e)}`;
  }
  throw `${name} is not in this fake`;
}

const address = (path: string) => `asset://localhost/${encodeURIComponent(path)}`;
const library = () => join(appData, "library");
const write = async (path: string, body: string) => {
  await fsp.mkdir(dirname(join(library(), path)), { recursive: true });
  await fsp.writeFile(join(library(), path), body);
};
/** The pictures that were read from the disk. */
const pictures = () => calls.filter((c) => c.startsWith("read_file ") && c.endsWith(".jpg")).map((c) => c.slice(`read_file ${library()}/`.length));
const list = (title: string, objects: object[] = [{ id: "o1", source: "/assets/photo.jpg", label: "Photo", width: 200, height: 100, thumbnail: "/assets-thumb/photo.jpg" }]) =>
  JSON.stringify({ title: "Mine", exhibits: [{ id: "ex1", slug: "mine", title, objects }] });

/** An exhibit with one picture and one note on it, as Studio leaves it in the folder. */
async function studioSaved(at = ""): Promise<void> {
  await write(`${at}library.json`, list("My exhibit"));
  await write(`${at}exhibits/mine/assets/photo.jpg`, "photo");
  await write(`${at}exhibits/mine/assets-thumb/photo.jpg`, "small photo");
  let dir: FsDirectory = await new NodeFilesystem(library()).root();
  for (const name of [...at.split("/").filter(Boolean), "exhibits", "mine", "annotations"]) dir = await dir.getDirectory(name, { create: true });
  const { log } = appendNew([], { target: `${WORKING_IRI_BASE}mine/canvas/o1`, body: { type: "TextualBody", value: "A note from Studio" }, lastEditor: asClientId("me") });
  await writeAnnotations(dir, "working", log);
}

async function notes(slug: string, targets: Record<string, string>): Promise<void> {
  let dir: FsDirectory = await new NodeFilesystem(library()).root();
  for (const name of ["exhibits", slug, "annotations"]) dir = await dir.getDirectory(name, { create: true });
  let log: AnnotationLog = [];
  for (const [value, target] of Object.entries(targets)) ({ log } = appendNew(log, { target, body: { type: "TextualBody", value }, lastEditor: asClientId("me") }));
  await writeAnnotations(dir, "working", log);
}

/** Every file and directory below the app's data, with its content and time. */
async function everything(dir = appData): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    out.push(e.isDirectory() ? `${path}/` : `${path} ${(await fsp.stat(path)).mtimeMs} ${await fsp.readFile(path, "utf8")}`);
    if (e.isDirectory()) out.push(...await everything(path));
  }
  return out.sort();
}

const nodeFetch = globalThis.fetch;
const inBlob = async (url: string): Promise<string> => (await nodeFetch(url.split("#")[0]!)).text();

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  appData = mkdtempSync(join(tmpdir(), "archie-reader-"));
  calls = [];
  vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke, convertFileSrc: address } });
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => fakeOpfsRoot({}) } });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  vi.spyOn(console, "info").mockImplementation(() => {});
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await fsp.rm(appData, { recursive: true, force: true });
});

describe("the desktop reader", () => {
  it("shows an exhibit of Studio's folder, with its picture and its note", async () => {
    await studioSaved();
    const reader = createOpenLibrary(HOME);
    expect(await reader.initLiveSource()).toBe(true);
    expect(reader.keptIn).toBe("computer");
    expect(warn).not.toHaveBeenCalled();
    const lists = createReader(memoryHost("", () => {}, "")).resources;
    const cover = (await reader.loadGallery()).exhibits.find((e) => e.slug === "mine")!.cover!;
    const { objects, annotationsByObject } = await reader.loadPublishedExhibit("mine");
    expect(objects[0]!.source).toBe(address(join(library(), "exhibits/mine/assets/photo.jpg")));
    for (const picture of [cover, objects[0]!.thumbnail!, (await reader.loadImageIndex())!.images[0]!.thumbnail!]) {
      expect(lists.allows(picture), picture).toBe(true); // else a list says that it could not load the image
      expect(await inBlob(picture)).toBe("small photo");
    }
    expect(JSON.stringify(annotationsByObject)).toContain("A note from Studio");
  });

  it("shows nothing of a library that Studio left in the middle of a move", async () => {
    await studioSaved();
    await write("moving.json", "{}");
    vi.useFakeTimers({ toFake: ["setTimeout"] }); // the reader waits some seconds for the end of the move
    try {
      let said: string | undefined;
      void HOME.readLiveTree().then(() => { said = "a library"; }, (e: Error) => { said = e.name; });
      while (said === undefined) { await new Promise((resolve) => setImmediate(resolve)); vi.advanceTimersByTime(250); }
      expect(said).toBe("StudioHasToFinishError");
    } finally { vi.useRealTimers(); }
  });

  it("shows no hidden item, not in its pages and not in its search, also when its note has a website's address", async () => {
    const image = (id: string, more: object = {}) => ({ id, source: `/assets/${id}.jpg`, label: `Label ${id}`, width: 200, height: 100, ...more });
    await write("library.json", list("My exhibit", [image("shown"), image("secret", { hidden: true })]));
    for (const id of ["shown", "secret"]) await write(`exhibits/mine/assets/${id}.jpg`, id);
    await notes("mine", {
      "Note for all": `${WORKING_IRI_BASE}mine/canvas/shown`, "Note on secret": `${WORKING_IRI_BASE}mine/canvas/secret`,
      "Old note on secret": "https://me.github.io/site/mine/canvas/secret",
    });
    const reader = createOpenLibrary(HOME);
    expect(await reader.initLiveSource()).toBe(true);
    const gallery = await reader.loadGallery(), index = await reader.loadImageIndex(), words = await reader.loadWords();
    const exhibit = await reader.loadPublishedExhibit("mine");
    expect(exhibit.objects.map((o) => o.id)).toEqual(["shown"]);
    expect(JSON.stringify([gallery, index, words, exhibit])).not.toMatch(/secret/i);
    // The reader hides such an item too, so only the tree shows that it never got one.
    const tree = Object.entries(await collectFiles(await (await HOME.readLiveTree())!.fs.root())).map(([path, c]) => `${path} ${"text" in c ? c.text : ""}`);
    expect(tree.length).toBeGreaterThan(5);
    expect(tree.filter((file) => /secret/i.test(file))).toEqual([]);
    expect(words.items.flatMap((i) => i.notes ?? []).map((n) => n.text)).toEqual(["Note for all"]); // all that a search of the notes reads
  });

  it("shows and finds the notes of an opened website that are still at its address", async () => {
    await studioSaved();
    await notes("mine", { "A note from the website": "https://me.github.io/site/mine/canvas/o1" });
    const reader = createOpenLibrary(HOME);
    expect(await reader.initLiveSource()).toBe(true);
    const { annotationsByObject } = await reader.loadPublishedExhibit("mine");
    expect(JSON.stringify(annotationsByObject["o1"])).toContain("A note from the website");
    expect((await reader.loadWords()).items.flatMap((i) => i.notes ?? []).map((n) => n.text)).toContain("A note from the website");
  });

  it("finds the library that Studio opened over another one", async () => {
    await studioSaved("lib-new/");
    await write("id-scheme.json", JSON.stringify({ idScheme: 3, store: "lib-new" }));
    const reader = createOpenLibrary(HOME);
    expect(await reader.initLiveSource()).toBe(true);
    expect((await reader.loadPublishedExhibit("mine")).objects[0]!.source).toBe(address(join(library(), "lib-new/exhibits/mine/assets/photo.jpg")));
  });

  it("reads no full-size image, and a thumbnail once until it changes", async () => {
    await studioSaved();
    const reader = createOpenLibrary(HOME);
    await reader.initLiveSource();
    await reader.loadPublishedExhibit("mine");
    expect(pictures()).toEqual(["exhibits/mine/assets-thumb/photo.jpg"]);
    await reader.initLiveSource();
    expect(pictures()).toHaveLength(1);
    await write("exhibits/mine/assets-thumb/photo.jpg", "another small photo");
    await reader.initLiveSource();
    expect(await inBlob((await reader.loadPublishedExhibit("mine")).objects[0]!.thumbnail!)).toBe("another small photo");
  });

  it("an image without a thumbnail is its own, unless it is large", async () => {
    await studioSaved();
    const image = (n: string) => ({ id: n, source: `/assets/${n}.jpg`, label: n, width: 200, height: 100 });
    await write("library.json", list("My exhibit", [image("small"), image("large")]));
    await write("exhibits/mine/assets/small.jpg", "a small image");
    await write("exhibits/mine/assets/large.jpg", "x".repeat(5 * 1024 * 1024));
    const reader = createOpenLibrary(HOME);
    await reader.initLiveSource();
    const [small, large] = (await reader.loadPublishedExhibit("mine")).objects;
    expect(await inBlob(small!.thumbnail!)).toBe("a small image");
    expect(large!.thumbnail).toBeUndefined();
    expect(large!.source).toBe(address(join(library(), "exhibits/mine/assets/large.jpg")));
    expect(pictures()).toEqual(["exhibits/mine/assets/small.jpg"]);
  });

  it("writes nothing", async () => {
    await studioSaved();
    const before = await everything();
    const reader = createOpenLibrary(HOME);
    await reader.initLiveSource();
    await reader.loadGallery();
    await reader.loadPublishedExhibit("mine");
    const names = calls.map((c) => c.split(" ")[0]!);
    expect(names.filter((c) => !READS.includes(c))).toEqual([]);
    expect(names).toContain("read_file");
    expect(await everything()).toEqual(before);
  });

  it("does not make the folder when there is none", async () => {
    expect(await createOpenLibrary(HOME).initLiveSource()).toBe(false);
    expect(warn).not.toHaveBeenCalled(); // nothing is wrong: Studio has saved nothing yet
    expect(await everything()).toEqual([]);
  });

  it.each([
    ["the list", "library.json", `{"title":"Mine","exhib`],
    ["the file that names the library", "id-scheme.json", `{"idSch`],
  ])("changes nothing when %s is damaged, and says so", async (_what, file, body) => {
    await studioSaved();
    if (file === "id-scheme.json") await fsp.rename(join(library(), "library.json"), join(library(), "library.old"));
    await write(file, body);
    const before = await everything();
    expect(await createOpenLibrary(HOME).initLiveSource()).toBe(false);
    expect(warn).toHaveBeenCalled();
    expect(await everything()).toEqual(before);
  });

  it("does not see a save that has not ended, and sees it at the next look", async () => {
    await studioSaved();
    await write("library.json.tmp-1", `{"title":"Mi`); // Studio writes beside the file, then renames
    const reader = createOpenLibrary(HOME);
    expect(await reader.initLiveSource()).toBe(true);
    expect((await reader.loadGallery()).exhibits[0]!.title).toBe("My exhibit");
    await fsp.writeFile(join(library(), "library.json.tmp-1"), list("My exhibit, renamed"));
    await fsp.rename(join(library(), "library.json.tmp-1"), join(library(), "library.json"));
    expect(await reader.initLiveSource()).toBe(true);
    expect((await reader.loadGallery()).exhibits[0]!.title).toBe("My exhibit, renamed");
  });

  it("shows the rest when a picture is missing from the folder", async () => {
    await studioSaved();
    await fsp.rm(join(library(), "exhibits/mine/assets/photo.jpg"));
    const reader = createOpenLibrary(HOME);
    expect(await reader.initLiveSource()).toBe(true);
    expect((await reader.loadPublishedExhibit("mine")).title).toBe("My exhibit");
  });

  it("does not look in the web view's storage, where an old copy can be", async () => {
    vi.stubGlobal("navigator", { storage: { getDirectory: async () => fakeOpfsRoot({ [`${WORKING_PROJECT}/library.json`]: list("The old copy", []) }) } });
    expect(await createOpenLibrary(HOME).initLiveSource()).toBe(false);
  });
});
