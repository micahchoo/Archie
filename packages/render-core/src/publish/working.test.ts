// Working-store read seam (Q-3) — proves, at the data layer: (1) a working store written in the
// Studio's persisted layout (library.json + per-exhibit annotations + assets) cold-reads back via
// `loadWorkingLibrary` — structure, logs, and asset bytes; (2) bundled EXAMPLES (seedVersion) are
// excluded from the projection, "Keep a copy" forks (no seedVersion) are included; (3) the read
// feeds straight into the publish→portable pipeline the Viewer's live source uses: working store →
// publishLibrary(MemoryFilesystem) → loadPortableGallery/loadPortableExhibit.

import { describe, it, expect } from "vitest";
import type { Filesystem, FsDirectory } from "../fs/seam.js";
import { MemoryFilesystem } from "../fs/memory.js";
import { writeAnnotations } from "../spine/persist.js";
import { appendNew } from "../spine/log.js";
import { asClientId, asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import type { AnnotationLog } from "../wadm/types.js";
import { publishLibrary } from "./site.js";
import { loadPortableGallery, loadPortableExhibit } from "./portable.js";
import {
  loadWorkingLibrary, workingToLibrary, libraryToWorking, isBundledExample, WORKING_PROJECT,
  type WorkingLibraryMeta,
} from "./working.js";
import type { Library } from "../model/model.js";

const author = asClientId("curator");
const BASE = "https://u.gh.io/lib/";
const SLUG = "my-exhibit";
const ASSET_NAME = "plate.png";
// PNG magic plus arbitrary bytes: only the round-trip matters.
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255]);

const META: WorkingLibraryMeta = {
  title: "Field Notes",
  summary: "An authored library",
  rights: "http://creativecommons.org/licenses/by/4.0/",
  exhibits: [
    {
      id: "ex-user", slug: SLUG, title: "My Exhibit", summary: "Mine", layout: "grid",
      readings: [{ id: "r1", name: "Cipher" }], sectionsFrom: ["a-version"],
      objects: [{ id: "o1", source: `/assets/${ASSET_NAME}`, label: "Plate 1", width: 100, height: 80 }],
    },
    // A bundled EXAMPLE (seedVersion present) — a Playground, not the author's content.
    { id: "ex-tpl", slug: "voynich", title: "The Example", seedVersion: 2, objects: [{ id: "o9", source: "https://e.org/x.jpg", label: "X" }] },
  ],
};

function buildLog(target: string): AnnotationLog {
  let log: AnnotationLog = [];
  ({ log } = appendNew(log, { target, body: { type: "TextualBody", value: "a head note" }, lastEditor: author, modifiedAt: "t", now: 1 }));
  return log;
}

/** Write META + one exhibit's annotations + one asset in the Studio's persisted layout. */
async function seedWorkingStore(log: AnnotationLog): Promise<MemoryFilesystem> {
  const fs = new MemoryFilesystem();
  const project = await (await fs.root()).getDirectory(WORKING_PROJECT, { create: true });
  const lj = await project.getFile("library.json", { create: true });
  const w = await lj.writable();
  await w.write(JSON.stringify(META, null, 2));
  await w.close();
  const ex = await (await project.getDirectory("exhibits", { create: true })).getDirectory(SLUG, { create: true });
  await writeAnnotations(await ex.getDirectory("annotations", { create: true }), "working", log);
  const af = await (await ex.getDirectory("assets", { create: true })).getFile(ASSET_NAME, { create: true });
  const aw = await af.writable();
  await aw.write(PNG_BYTES.buffer.slice(0) as ArrayBuffer);
  await aw.close();
  return fs;
}

describe("workingToLibrary", () => {
  it("maps the persisted structure, excluding bundled examples by default", () => {
    const lib = workingToLibrary(META);
    expect(lib.id).toBe("demo");
    expect(lib.title).toBe("Field Notes");
    expect(lib.rights).toBe(META.rights);
    expect(lib.exhibits.map((e) => e.slug)).toEqual([SLUG]);
    const ex = lib.exhibits[0]!;
    expect(ex).toMatchObject({ id: "ex-user", title: "My Exhibit", layout: "grid" });
    expect(ex.readings).toEqual([{ id: "r1", name: "Cipher" }]);
    expect(ex).not.toHaveProperty("sectionsFrom"); // it compares two files of the store
    expect(ex.objects[0]).toMatchObject({ id: "o1", label: "Plate 1", width: 100, height: 80 });
  });
  it("includeTemplates brings examples along; a forked copy (no seedVersion) is never a template", () => {
    expect(workingToLibrary(META, { includeTemplates: true }).exhibits).toHaveLength(2);
    expect(isBundledExample(META.exhibits[0]!)).toBe(false);
    expect(isBundledExample(META.exhibits[1]!)).toBe(true);
  });
});

describe("libraryToWorking (inverse of workingToLibrary)", () => {
  it("round-trips the round-trippable fields via workingToLibrary(libraryToWorking(...))", () => {
    const lib = workingToLibrary(META); // projection drops the bundled example
    const round = workingToLibrary(libraryToWorking(lib));
    expect(round.title).toBe("Field Notes");
    expect(round.summary).toBe("An authored library");
    expect(round.rights).toBe(META.rights);
    expect(round.exhibits.map((e) => e.slug)).toEqual([SLUG]);
    const ex = round.exhibits[0]!;
    expect(ex).toMatchObject({ id: "ex-user", title: "My Exhibit", layout: "grid" });
    expect(ex.summary).toBe("Mine");
    expect(ex.readings).toEqual([{ id: "r1", name: "Cipher" }]);
    expect(ex.objects[0]).toMatchObject({ id: "o1", label: "Plate 1", width: 100, height: 80 });
  });

  it("carries tileSource (the Map basemap) — the field the studio inline version dropped", () => {
    const lib: Library = {
      id: asLibraryId("demo"),
      exhibits: [{
        id: asExhibitId("ex-map"), slug: "atlas", title: "Atlas",
        objects: [{
          id: asObjectId("m1"), source: "world", label: "Basemap",
          tileSource: { kind: "xyz", template: "https://t/{z}/{x}/{y}.png", maxZoom: 5, attribution: "© OSM" },
        }],
      }],
    };
    const working = libraryToWorking(lib);
    expect(working.exhibits[0]!.objects[0]!.tileSource).toEqual({
      kind: "xyz", template: "https://t/{z}/{x}/{y}.png", maxZoom: 5, attribution: "© OSM",
    });
  });

  // Archie-bdc0: the UNLISTED lever must round-trip through the working store. Before this ticket
  // libraryToWorking NAMED-DROPPED it, so a Studio import→republish silently RE-LISTED a hidden exhibit.
  // Now it carries libraryToWorking→workingToLibrary; default (absent) stays LISTED for both directions.
  it("carries the UNLISTED lever both ways; absent stays listed (Archie-bdc0)", () => {
    const lib: Library = {
      id: asLibraryId("demo"),
      exhibits: [
        { id: asExhibitId("shown"), slug: "shown", title: "Shown", objects: [] },
        { id: asExhibitId("hidden"), slug: "hidden", title: "Hidden", unlisted: true, objects: [] },
      ],
    };
    const working = libraryToWorking(lib);
    expect("unlisted" in working.exhibits[0]!).toBe(false); // listed exhibit carries no flag
    expect(working.exhibits[1]!.unlisted).toBe(true); // hidden exhibit survives the import into the working store

    const back = workingToLibrary(working);
    expect("unlisted" in back.exhibits[0]!).toBe(false); // still listed on republish
    expect(back.exhibits[1]!.unlisted).toBe(true); // still hidden on republish — the re-list bug is closed
  });
});

describe("an item that is hidden from visitors", () => {
  it("stays hidden on the way into the working store and back, and no other item gets the field", () => {
    const item = (id: string) => ({ id: asObjectId(id), source: "s", label: id });
    const library: Library = { id: asLibraryId("l"), title: "L", exhibits: [{ id: asExhibitId("e"), slug: "e", title: "E", objects: [{ ...item("1"), hidden: true }, item("2")] }] };
    const working = libraryToWorking(library);
    expect(working.exhibits[0]!.objects).toEqual([{ ...item("1"), hidden: true }, item("2")]);
    expect(workingToLibrary(working).exhibits[0]!.objects).toEqual(library.exhibits[0]!.objects);
  });
});

describe("loadWorkingLibrary", () => {
  it("returns null when no working store exists (the fall-back-to-published signal)", async () => {
    expect(await loadWorkingLibrary(new MemoryFilesystem())).toBeNull();
  });

  it("cold-reads structure, logs (keyed by exhibit id), and asset bytes", async () => {
    const log = buildLog(`${BASE}${SLUG}/canvas/o1`);
    const fs = await seedWorkingStore(log);
    const w = await loadWorkingLibrary(fs);
    expect(w).not.toBeNull();
    expect(w!.meta.exhibits).toHaveLength(2); // meta is the store as written — templates included
    expect(w!.library.exhibits.map((e) => e.slug)).toEqual([SLUG]); // projection excludes the example
    expect(w!.getLog("ex-user")).toEqual(log); // the round-trip: written log === read log
    expect(w!.getLog("ex-tpl")).toEqual([]); // template logs aren't read (excluded from projection)
    expect(w!.getLog("nope")).toEqual([]);
    const file = await w!.getAsset(SLUG, ASSET_NAME);
    expect(file).not.toBeNull();
    expect(new Uint8Array(await file!.arrayBuffer())).toEqual(PNG_BYTES);
    expect(await w!.getAsset(SLUG, "missing.png")).toBeNull();
  });

  it("feeds the live-source pipeline: working store → publishLibrary → portable readers", async () => {
    const fs = await seedWorkingStore(buildLog(`${BASE}${SLUG}/canvas/o1`));
    const w = (await loadWorkingLibrary(fs))!;
    const mem = new MemoryFilesystem();
    await publishLibrary(mem, w.library, w.getLog, { baseUrl: BASE, getAsset: w.getAsset });
    const gallery = await loadPortableGallery(mem);
    expect(gallery.library.title).toBe("Field Notes");
    expect(gallery.exhibits.map((e) => e.slug)).toEqual([SLUG]); // the example never reaches the hall
    const { exhibit, revoke } = await loadPortableExhibit(mem, SLUG);
    expect(exhibit.objects.map((o) => o.id)).toEqual(["o1"]);
    expect(exhibit.objects[0]!.source.startsWith("blob:")).toBe(true); // embedded asset minted
    revoke();
  });
});

describe("loadWorkingLibrary opens each media directory once", () => {
  /** A stored library with one exhibit of `images` images. Every image has a thumbnail. */
  async function stored(images: number, tag = "old"): Promise<MemoryFilesystem> {
    const fs = new MemoryFilesystem();
    const project = await (await fs.root()).getDirectory(WORKING_PROJECT, { create: true });
    const put = async (dir: FsDirectory, name: string, text: string) => {
      const w = await (await dir.getFile(name, { create: true })).writable();
      await w.write(text);
      await w.close();
    };
    const names = Array.from({ length: images }, (_, n) => `${n}.jpg`);
    const exhibit = await (await project.getDirectory("exhibits", { create: true })).getDirectory("mine", { create: true });
    for (const sub of ["assets", "assets-thumb"]) {
      const dir = await exhibit.getDirectory(sub, { create: true });
      for (const name of names) await put(dir, name, `${tag} ${sub} ${name}`);
    }
    await put(project, "library.json", JSON.stringify({ exhibits: [{
      id: "e", slug: "mine", title: "Mine",
      objects: names.map((name) => ({ id: name, source: `/assets/${name}`, label: name, width: 2, height: 2, thumbnail: `/assets-thumb/${name}` })),
    }] }));
    return fs;
  }
  /** The same files, with a count of the directories that were opened. `refuse` names one that cannot be. */
  function watched(fs: Filesystem, refuse?: { name: string; error: Error }) {
    const opened: string[] = [];
    const wrap = (inner: FsDirectory): FsDirectory => ({
      getDirectory: async (name, opts) => {
        opened.push(name);
        if (name === refuse?.name) throw refuse.error;
        return wrap(await inner.getDirectory(name, opts));
      },
      getFile: (name, opts) => inner.getFile(name, opts),
      entries: () => inner.entries(), remove: (name) => inner.remove(name),
    });
    return { opened, fs: { root: async () => wrap(await fs.root()) } satisfies Filesystem };
  }
  async function project(fs: Filesystem): Promise<MemoryFilesystem> {
    const w = (await loadWorkingLibrary(fs))!;
    const tree = new MemoryFilesystem();
    await publishLibrary(tree, w.library, w.getLog, { baseUrl: BASE, getAsset: w.getAsset, getThumbnail: w.getThumbnail });
    return tree;
  }

  it("twelve images need no more directory opens than one image", async () => {
    const one = watched(await stored(1)), twelve = watched(await stored(12));
    await project(one.fs);
    await project(twelve.fs);
    expect(twelve.opened).toEqual(one.opened);
  });

  it.each(["assets", "assets-thumb"])("a directory %s that cannot be read is a failure, not an exhibit without images", async (name) => {
    const error = new DOMException("permission revoked", "NotAllowedError");
    await expect(project(watched(await stored(2), { name, error }).fs)).rejects.toBe(error);
  });

  it("an exhibit without media directories has no media, and that is no failure", async () => {
    const w = (await loadWorkingLibrary(await seedWorkingStore([])))!;
    expect(await w.getThumbnail(SLUG, ASSET_NAME)).toBeNull();
    expect(await w.getAsset("no-such-exhibit", ASSET_NAME)).toBeNull();
  });

  it("the next read of the library opens the directories again", async () => {
    let now = await stored(1, "old");
    const fs: Filesystem = { root: () => now.root() };
    const first = (await loadWorkingLibrary(fs))!;
    expect(await (await first.getAsset("mine", "0.jpg"))!.text()).toBe("old assets 0.jpg");
    now = await stored(1, "new");
    const second = (await loadWorkingLibrary(fs))!;
    expect(await (await second.getAsset("mine", "0.jpg"))!.text()).toBe("new assets 0.jpg");
  });
});

describe("Issue 21 — Library↔Working round trip is lossless for cover/format/originalName", () => {
  it("libraryToWorking → workingToLibrary preserves Exhibit.cover and AObject.format/originalName", () => {
    const library: Library = {
      id: asLibraryId("demo"),
      exhibits: [
        {
          id: asExhibitId("ex1"),
          slug: "ex1",
          title: "Covered",
          cover: "https://cdn.example/cover.jpg",
          objects: [
            { id: asObjectId("o1"), source: "https://cdn.example/a.jpg", label: "A", format: "image/jpeg", originalName: "A-original.tiff" },
          ],
        },
      ],
    };
    const working = libraryToWorking(library);
    expect(working.exhibits[0]!.cover).toBe("https://cdn.example/cover.jpg");
    expect(working.exhibits[0]!.objects[0]!.format).toBe("image/jpeg");
    expect(working.exhibits[0]!.objects[0]!.originalName).toBe("A-original.tiff");

    const back = workingToLibrary(working);
    expect(back.exhibits[0]!.cover).toBe("https://cdn.example/cover.jpg"); // the live-drop that used to VANISH
    expect(back.exhibits[0]!.objects[0]!.format).toBe("image/jpeg");
    expect(back.exhibits[0]!.objects[0]!.originalName).toBe("A-original.tiff");
  });
});

// A read fault at any directory depth must propagate through the cold-read composition.
describe("working store: absence is distinct from failure", () => {
  it.each(["project", "annotations"])("refuses inaccessible %s directories", async (location) => {
    const fs = await seedWorkingStore(buildLog("canvas"));
    const failure = new DOMException("permission revoked", "NotAllowedError");
    const wrap = (inner: FsDirectory): FsDirectory => ({
      getDirectory: async (name, opts) => {
        if (name === (location === "project" ? WORKING_PROJECT : "annotations")) throw failure;
        return wrap(await inner.getDirectory(name, opts));
      },
      getFile: (name, opts) => inner.getFile(name, opts),
      entries: () => inner.entries(), remove: (name) => inner.remove(name),
    });
    await expect(loadWorkingLibrary({ root: async () => wrap(await fs.root()) })).rejects.toBe(failure);
  });

  it("refuses malformed working metadata instead of claiming no working store exists", async () => {
    const fs = await seedWorkingStore([]);
    const dir = await (await fs.root()).getDirectory(WORKING_PROJECT);
    const writer = await (await dir.getFile("library.json")).writable();
    await writer.write("{broken");
    await writer.close();
    await expect(loadWorkingLibrary(fs)).rejects.toThrow(SyntaxError);
  });
});
