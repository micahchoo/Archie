// An import decodes one photo ahead of the one that it stores. Only the decoding overlaps. The store, the save
// queue and the library are real, over memory. The decoder is not: it answers when a test says so.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnnotationSession, MemoryFilesystem, asClientId, asExhibitId, asLibraryId, asObjectId, collectFiles, loadLibrary, publishLibrary } from "@render/core";
import { createIngestFlows } from "./ingest-flows.js";
import { makeCtx } from "./fake-ingest-context.js";
import { createLibraryStore } from "./library-meta.svelte.js";
import { forgetLibraryForTests, openLibraryId } from "./open-library.js";
import { resetSaveQueueForTests } from "./save-queue.svelte.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore, watchedFs } from "./stub-store.js";
import type { ManifestPlan } from "./iiif-import.js";
// The import loads this part when it first needs it, and `settle` below does not wait for a file to load.
import "./location/credits.js";
import { loadLibraryMeta, type LibraryMeta } from "./store.js";

/** The photos that were sent to the decoder, in order, and those that still wait for its answer. */
const decodes: string[] = [];
const waiting = new Map<string, () => void>();
let mostAtOnce = 0;
const { decode } = vi.hoisted(() => ({ decode: { run: async (_file: File): Promise<unknown> => null } }));
vi.mock("./bake.js", () => ({
  bakeDisplayMaster: (file: File) => decode.run(file), downscaleIfNeeded: (file: File) => decode.run(file), bakeThumbnail: async () => null,
}));

const settle = async () => { for (let i = 0; i < 25; i++) await new Promise((r) => setImmediate(r)); };
const answer = async (name: string) => {
  const go = waiting.get(name);
  if (!go) throw new Error(`${name} is not at the decoder; ${[...waiting.keys()].join()} is`);
  waiting.delete(name);
  go();
  await settle();
};
/** Answer everything that comes, the last one first, until the import ends. */
async function finish(run: Promise<unknown>): Promise<void> {
  let done = false;
  const ended = run.finally(() => { done = true; });
  for (let i = 0; !done; i++) {
    if (i > 500) throw new Error(`the import does not end; at the decoder: ${[...waiting.keys()].join()}`);
    await settle(); const last = [...waiting.keys()].at(-1); if (last && !done) await answer(last);
  }
  await ended;
}

/** The head of a JPEG: the size, and a "turn me" tag if asked. No picture: the decoder here does not look. */
function photo(name: string, { side = 4000, turned = false } = {}): File {
  const hex = (n: number) => n.toString(16).padStart(4, "0");
  const tag = "ffe1002245786966000049492a0008000000010012010300010000000600000000000000";
  const bytes = `ffd8${turned ? tag : ""}ffc0001108${hex(3000)}${hex(side)}03012200021101031101`;
  return new File([Uint8Array.from(bytes.match(/../g)!, (h) => parseInt(h, 16))], name, { type: "image/jpeg" });
}
const numbered = (n: number, turned = false) => Array.from({ length: n }, (_, i) => photo(`p${i}.jpg`, { turned }));

let disk: MemoryFilesystem;
/** Called before each change of the store; it can refuse the change. */
let on: (change: string) => void;
/** The imported files that were written, in order, as `assets/p0.jpg`. */
let written: string[];

async function openPage() {
  const lib = createLibraryStore({ title: "Old library", exhibits: [{ id: "ex-shared", slug: "shared", title: "Old exhibit", objects: [] }] });
  await lib.persist();
  const made = makeCtx({
    lib,
    newExhibit: async (title) => { await lib.addExhibit({ id: `ex-${title}`, slug: title, title, objects: [] }); made.switchTo(title); },
    newExhibitInLibrary: async (title, content) => {
      let slug = title, n = 2;
      while (lib.meta.exhibits.some((e) => e.slug === slug)) slug = `${title}-${n++}`;
      await lib.addExhibit({ objects: [], ...content, id: `ex-${slug}`, slug, title });
      return slug;
    },
    finishReplace: () => { made.switchTo(lib.meta.exhibits[0]!.slug); },
  });
  made.switchTo("shared");
  written = [];
  const labels = (slug = "shared") => lib.meta.exhibits.find((e) => e.slug === slug)?.objects.map((o) => o.label).join(" ");
  return { ...made, lib, labels, flows: createIngestFlows(made.ctx) };
}

beforeEach(() => {
  decodes.length = 0; waiting.clear(); mostAtOnce = 0; written = [];
  decode.run = async (file) => {
    decodes.push(file.name);
    await new Promise<void>((go) => { waiting.set(file.name, go); mostAtOnce = Math.max(mostAtOnce, waiting.size); });
    if (file.name.startsWith("bad")) throw new Error("no picture");
    return { blob: new Blob([file.name], { type: "image/jpeg" }), width: 40, height: 30, thumb: new Blob(["small"], { type: "image/jpeg" }) };
  };
  disk = new MemoryFilesystem();
  on = () => {};
  stubLocalStorage();
  resetSaveQueueForTests();
  forgetLibraryForTests();
  stubStore(watchedFs(disk, (change) => {
    on(change);
    const file = /^fill .*\/(assets(?:-\w+)?)\/[^-/]+-(.+)$/.exec(change);
    if (file) written.push(`${file[1]}/${file[2]}`);
  }));
  for (const level of ["warn", "info", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
// Let a failed test's import end: a photo at the decoder has a place in the line of the workers, which the next test shares.
afterEach(async () => { on = () => {}; decode.run = async () => { throw new Error("the test is over"); }; for (const go of waiting.values()) go(); await settle(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("an import of photos", () => {
  it("decodes two at a time, and stores nothing before its turn", async () => {
    const { flows, labels } = await openPage();
    const run = flows.addFiles(numbered(5));
    await settle();
    expect(decodes).toEqual(["p0.jpg", "p1.jpg"]);

    await answer("p1.jpg"); // the later one is ready first
    expect(written).toEqual([]);
    expect(decodes).toHaveLength(2);

    await answer("p0.jpg");
    expect(written).toEqual(["assets/p0.jpg", "assets-thumb/p0.jpg", "assets/p1.jpg", "assets-thumb/p1.jpg"]);
    expect(decodes).toEqual(["p0.jpg", "p1.jpg", "p2.jpg", "p3.jpg"]);
    await finish(run);
    expect(labels()).toBe("p0 p1 p2 p3 p4");
    expect(mostAtOnce).toBe(2);
  });

  it.each([["dropped files", false], ["a folder", true]])("keeps the order of %s when the answers come in reverse", async (_what, folder) => {
    const { flows, labels, notes } = await openPage();
    const files = [photo("a.jpg"), photo("b.jpg"), photo("bad.jpg"), photo("b.jpg"), new File(["x"], "c.mp3", { type: "audio/mpeg" }), photo("d.jpg"), photo("e.jpg", { turned: true })];
    for (const [i, f] of files.entries()) if (folder) Object.assign(f, { webkitRelativePath: `set/${i}-${f.name}` });
    await finish(folder ? flows.newExhibitFromFolder(files) : flows.addFiles(files));
    const slug = folder ? "set" : "shared";
    expect(labels(slug)).toBe("a b b c d e");
    expect(notes.at(-1)).toContain("“bad.jpg” isn't a readable image");
    expect(mostAtOnce).toBe(2);
    expect(written.filter((w) => w.startsWith("assets/"))).toEqual(["a.jpg", "b.jpg", "b.jpg", "c.mp3", "d.jpg", "e.jpg"].map((n) => `assets/${n}`));
  });

  it("leaves a very large photo, and one of unknown size, until its turn", async () => {
    const { flows, labels } = await openPage();
    const unknown = new File(["GIF89a"], "unknown.gif", { type: "image/gif" });
    const run = flows.addFiles([photo("a.jpg"), photo("wide.jpg", { side: 9001 }), photo("b.jpg", { side: 9000 }), unknown, photo("c.jpg")]);
    await settle();
    expect(decodes).toEqual(["a.jpg"]);
    await answer("a.jpg");
    expect([...decodes].sort()).toEqual(["a.jpg", "b.jpg", "wide.jpg"]); // b is not over the limit
    await answer("b.jpg");
    expect(decodes).toHaveLength(3);
    await answer("wide.jpg");
    expect(decodes.slice(3).sort()).toEqual(["c.jpg", "unknown.gif"]);
    await finish(run);
    expect(labels()).toBe("a wide b unknown c");
  });

  it.each([
    ["photo", false, "assets"], ["turned photo", true, "assets"], ["original of a turned photo", true, "assets-original"],
  ])("writes nothing more when the disk is full at the %s", async (_what, turned, dir) => {
    const { flows, labels, notes } = await openPage();
    const full = new RegExp(`^fill .*/${dir}/[^/]*-p1\\.jpg$`);
    let refused = false;
    on = (change) => { if (full.test(change) || refused && /\/assets/.test(change)) { refused = true; throw new DOMException("full", "QuotaExceededError"); } };
    await finish(flows.addFiles(numbered(5, turned)));
    expect(labels()).toBe("p0");
    expect(written.filter((w) => !w.includes("p0") && !w.startsWith("assets-original/p1"))).toEqual([]);
    expect(Object.keys(await collectFiles(await disk.root())).filter((path) => /p[2-4]\.jpg/.test(path))).toEqual([]);
    expect(notes.at(-1)).toBe("Added 1 file to “Old exhibit”. “p1.jpg” wasn't added, because it couldn't be stored on this device. Free some space, then add it again. The remaining 3 files were not attempted.");
  });

  it.each([["the first decode", 0], ["the third", 2]])("writes nothing more for an exhibit that is deleted during %s", async (_when, after) => {
    const { flows, lib } = await openPage();
    const run = flows.addFiles(numbered(6, true));
    await settle();
    for (let i = 0; i < after; i++) await answer(`p${i}.jpg`);
    const before = [...written];
    await lib.removeExhibits(["shared"]);
    await finish(run);
    expect(written).toEqual(before);
    expect(decodes.length).toBeLessThanOrEqual(after + 2);
  });
});

it("a IIIF collection: a save that fails, whichever it is, leaves no half-made exhibit", async () => {
  const pages = 60, names = ["late", "later", "latest"];
  const planCache = () => new Map(names.map((title) => [title, { title, objects: Array.from({ length: pages }, (_, i) => ({ source: `https://x/${title}/${i}.jpg`, label: `${i}` })) }]));
  const library = (change: string) => change.startsWith("fill") && change.endsWith("/library.json");
  let at = 0;
  for (; ; at++) {
    disk = new MemoryFilesystem();
    on = () => {};
    resetSaveQueueForTests();
    forgetLibraryForTests();
    stubStore(watchedFs(disk, (c) => on(c)));
    const { flows, lib } = await openPage();
    let saves = 0;
    on = (change) => { if (library(change) && saves++ >= at) throw new DOMException("full", "QuotaExceededError"); };
    const res = await flows.newExhibitsFromCollection(names.map((id) => ({ id, trail: ["Root"] })), { planCache: planCache() });
    on = () => {};
    const imported = (meta: LibraryMeta) => meta.exhibits.filter((e) => e.slug !== "shared").map((e) => [e.slug, e.objects.length]);
    const whole = res.createdSlugs.map((slug) => [slug, pages]);
    expect(imported(lib.meta), `save ${at} fails`).toEqual(whole);
    expect(imported((await loadLibraryMeta()) as LibraryMeta), `save ${at} fails`).toEqual(whole);
    if (res.fatal === null) break;
  }
  expect(at).toBe(names.length); // one save for each
});

describe("another library is opened during an import", () => {
  /** It has exhibits at the addresses that the imports write to. */
  async function otherLibrary(): Promise<MemoryFilesystem> {
    const session = new AnnotationSession(asClientId("alice"));
    const fs = new MemoryFilesystem();
    const exhibits = ["shared", "set"].map((slug) => ({
      id: asExhibitId(`ex-${slug}`), slug, title: `New ${slug}`, objects: [{ id: asObjectId(`${slug}-1`), source: "/assets/m.png", label: "new", width: 4, height: 4 }],
    }));
    await publishLibrary(fs, { id: asLibraryId("lib"), title: "New library", exhibits },
      () => session.entries, { getAsset: async () => new TextEncoder().encode("new").buffer as ArrayBuffer });
    return fs;
  }
  const plan = (title: string): ManifestPlan => ({ title, rights: "http://imported/", objects: [{ source: "https://x/a.jpg", label: "a" }, { source: "https://x/b.jpg", label: "b" }] });
  const START: Record<string, (page: Awaited<ReturnType<typeof openPage>>) => Promise<unknown>> = {
    "dropped files": ({ flows }) => flows.addFiles([...numbered(2, true), new File(["x"], "s.mp3", { type: "audio/mpeg" }), ...numbered(2)]),
    "a folder with two exhibits": ({ flows }) => flows.newExhibitFromFolder(["set/a", "set/b", "late/c", "late/d"].map((path) =>
      Object.assign(photo(`${path.slice(-1)}.jpg`, { turned: true }), { webkitRelativePath: `top/${path}.jpg` }))),
  };

  /** Import, and open the other library in the same page. `plan` says when. */
  async function importAndOpen(start: (typeof START)[string], source: MemoryFilesystem, plan: (open: () => void) => void) {
    disk = new MemoryFilesystem();
    on = () => {};
    resetSaveQueueForTests();
    forgetLibraryForTests();
    stubStore(watchedFs(disk, (c) => on(c)));
    const page = await openPage();
    const loaded = await loadLibrary(source);
    let opened: Promise<unknown> | undefined;
    plan(() => { opened = page.flows.replaceProjectFrom(loaded, source); });
    await finish(start(page).then(() => opened));
    await settle();
    return { page, opened: opened !== undefined };
  }
  /** The stored library, the one on screen and the media are those of the other library, and nothing else. */
  async function expectOnlyTheOther(page: Awaited<ReturnType<typeof openPage>>, when: string) {
    const stored = (await loadLibraryMeta()) as LibraryMeta;
    const found = (meta: LibraryMeta) => meta.exhibits.map((e) => [e.title, e.objects.map((o) => o.label)]);
    const whole = [["New shared", ["new"]], ["New set", ["new"]]];
    expect(stored.title, when).toBe("New library");
    expect(found(stored), when).toEqual(whole);
    expect(found(page.lib.meta), when).toEqual(whole);
    const media = Object.keys(await collectFiles(await disk.root())).filter((path) => path.includes("/assets"));
    expect(JSON.stringify([stored, page.lib.meta]), when).not.toContain("http://imported/");
    expect(media.map((path) => path.split("/").slice(-3).join("/")).sort(), when).toEqual(["set/assets/m.png", "shared/assets/m.png"]);
  }

  it.each(Object.keys(START))("%s: nothing of the import gets into it, opened at any change of the store", async (what) => {
    const source = await otherLibrary();
    let at = 0;
    for (; ; at++) {
      let changes = 0;
      const { page, opened } = await importAndOpen(START[what]!, source, (open) => { on = () => { if (changes++ === at) open(); }; });
      if (!opened) break;
      await expectOnlyTheOther(page, `opened at ${at}`);
    }
    expect(at).toBeGreaterThan(10);
  });

  // These store no media, so they end before an open that starts with them. The person started the open first.
  const names = ["set", "late", "later", "latest"];
  const LINKS: typeof START = {
    "a IIIF link": ({ flows }) => flows.newExhibitFromManifest("https://x/set", undefined, plan("set")),
    "a IIIF collection": ({ flows }) => flows.newExhibitsFromCollection(names.map((id) => ({ id, trail: ["Root"] })), { planCache: new Map(names.map((id) => [id, plan(id)])) }),
  };
  it.each(Object.keys(LINKS))("%s: nothing of the import gets into it, started at any moment before the libraries change over", async (what) => {
    const source = await otherLibrary();
    let steps = 0;
    for (; ; steps++) {
      let late = false;
      const { page } = await importAndOpen(async (made) => {
        const first = openLibraryId();
        for (let i = 0; i < steps; i++) await Promise.resolve();
        late = openLibraryId() !== first;
        if (!late) await LINKS[what]!(made);
      }, source, (open) => open());
      if (late) break;
      await expectOnlyTheOther(page, `started ${steps} steps after the open`);
    }
    expect(steps).toBeGreaterThan(100);
  });

  it("a photo that is ready just when the libraries change over does not get into it", async () => {
    const source = await otherLibrary();
    for (let steps = 0; steps < 250; steps++) {
      let changedOver = false;
      const { page } = await importAndOpen(({ flows }) => flows.addFiles(numbered(3, true)), source, (open) => {
        decode.run = async (file) => {
          if (file.name === "p0.jpg") {
            on = (change) => { if (/lib-[^/]+\/id-scheme\.json$/.test(change) && change.startsWith("fill")) { on = () => {}; changedOver = true; void ready(); } }; // the last change before it
            open();
            await new Promise<void>((go) => { release = go; });
          }
          return { blob: new Blob([file.name]), width: 40, height: 30, thumb: null };
        };
        let release: () => void;
        const ready = async () => { for (let i = 0; i < steps; i++) await null; release(); };
      });
      expect(changedOver).toBe(true);
      await expectOnlyTheOther(page, `ready ${steps} steps after the new library was written`);
    }
  });

  it("says that the import stopped, and does not say that the files are there", async () => {
    const source = await otherLibrary();
    const { page } = await importAndOpen(START["dropped files"]!, source, (open) => {
      let changes = 0;
      on = () => { if (changes++ === 3) open(); };
    });
    expect(page.notes.at(-1)).toBe("Another library was opened, so the import stopped. Your last library had only a part of the files.");
  });
});
