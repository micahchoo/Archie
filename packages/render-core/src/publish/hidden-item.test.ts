// D1: "Hide from visitors" is a promise about privacy. Each test looks through EVERY file of a copy for the words, the
// numbers and the bytes of a hidden item, so a kind of file that somebody adds later is looked through as well.
// The copies that Studio makes from this, one by one: apps/studio/src/hidden-item-copies.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { publishLibrary, loadLibrary, type LogLookup, type PublishOptions } from "./site.js";
import { loadPortableExhibit, loadPortableGallery, openedSource } from "./portable.js";
import { shownSource } from "./shown-source.js";
import { fsJsonSource, readExhibitTree } from "./read.js";
import { writeBag } from "./bag.js";
import { collectFiles } from "./snapshot.js";
import { MemoryFilesystem } from "../fs/memory.js";
import { ZipFilesystem } from "../fs/zip.js";
import type { Filesystem } from "../fs/seam.js";
import { appendEdit, appendNew } from "../spine/log.js";
import { appendEditSection, appendNewSection, orderKeyBetween, sectionKey, type SectionLog } from "../spine/structure.js";
import { asClientId, asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import type { AObject, Exhibit, Library } from "../model/model.js";
import type { AnnotationLog } from "../wadm/types.js";

const BASE = "https://u.gh.io/lib/";
const ada = asClientId("Ada");

/** Every field of an item. A field that is added to the type has to be added here, with something to look for. */
const everyField = {
  id: asObjectId("SECRET-id"), source: "/assets/SECRET-file.jpg", label: "SECRET title", summary: "SECRET description",
  mediaType: "image", width: 7919, height: 6271, duration: 4273, format: "image/x-SECRET", originalName: "SECRET original.tif", fileName: "SECRET on disk.tif",
  tileSource: { kind: "dzi", width: 7919, height: 6271, tileSize: 254, overlap: 1, format: "jpg", filesPath: "/SECRET-tiles" },
  bakeTiles: false, thumbnail: "/assets-thumb/SECRET-file.jpg", hidden: true, turned: 3, replaced: "SECRET", asAdded: { width: 15838, height: 12542, type: "image/x-SECRET", kept: true },
  rights: "https://SECRET.example/licence", requiredStatement: { label: "SECRET label", value: "SECRET credit" },
  metadata: [{ property: "dcterms:creator", label: "SECRET role", value: "SECRET maker" }],
} satisfies Required<AObject>;
const { tileSource: _tiles, ...picture } = everyField; // its tiles are made at the publish
const map = { kind: "xyz" as const, template: "https://SECRET.example/{z}/{x}/{y}.png", maxZoom: 9, attribution: "SECRET attribution" };
const secrets: AObject[] = [
  picture,
  { ...everyField, id: asObjectId("SECRET-tiled"), source: "/assets/SECRET-tiled.jpg" },
  { ...picture, id: asObjectId("SECRET-film"), source: "/assets/SECRET-film.mp4", thumbnail: "/assets-thumb/SECRET-film.mp4", mediaType: "video" },
  { id: asObjectId("SECRET-map"), source: map.template, label: "SECRET map", width: 7919, height: 6271, hidden: true, tileSource: map },
  { id: asObjectId("SECRET-iiif"), source: "https://SECRET.example/iiif/info.json", label: "SECRET scan", hidden: true },
];
const SECRET = /SECRET|(?<![\w.])(?:7919|6271|4273)(?!\w)/i;

let library: Library, logs: Record<string, AnnotationLog>;
const plain = (id: string, more: Partial<AObject> = {}): AObject => ({ id: asObjectId(id), source: "/assets/one.jpg", thumbnail: "/assets-thumb/one.jpg", originalName: "one original.jpg", label: "Item one", width: 800, height: 600, ...more });
beforeEach(() => {
  const at = (id: string, value?: string) => {
    const source = `https://archie.demo/plates/canvas/${id}`;
    return value === undefined ? source : { type: "SpecificResource" as const, source, selector: { type: "FragmentSelector" as const, value } };
  };
  const words = (value: string) => ({ type: "TextualBody" as const, value });
  let log: AnnotationLog = [], now = 1;
  const add = (more: Partial<Parameters<typeof appendNew>[1]> & Pick<Parameters<typeof appendNew>[1], "target">) => {
    const r = appendNew(log, { lastEditor: ada, now: now++, ...more });
    log = r.log;
    return r.record.logicalId;
  };
  const note = add({ target: at("SECRET-id", "xywh=pixel:7919,6271,1,1"), body: words("SECRET note"), lastEditor: asClientId("SECRET person"), reading: "r", section: "s1", geo: { type: "bbox", west: 7919, south: 6271, east: 7919, north: 6271 } });
  add({ target: at("SECRET-id"), body: [{ ...words("SECRET-tag"), purpose: "tagging" as const }] });
  const moved = add({ target: at("SECRET-id"), body: words("SECRET, before it moved to item one") });
  log = appendEdit(log, moved, { target: at("o1"), body: words("Shown, moved"), lastEditor: ada }).log;
  const links = `Shown [linked item](archie:plates/#/o/SECRET-id) and [linked note](archie:plates/#/a/${note}) ![pictured](${BASE}plates/assets/SECRET-file.jpg) ${BASE}#/plates/o/SECRET-film`;
  add({ target: at("o1"), body: words(links), reading: "r" });
  const plates: Exhibit = {
    id: asExhibitId("ex1"), slug: "plates", title: "Plates", summary: links, cover: "https://SECRET.example/iiif/full/480,/0/default.jpg", coverItem: "SECRET-id",
    objects: [secrets[0]!, plain("o1"), ...secrets.slice(1)],
    sections: [{ id: "s1", title: "Section one", objectId: "SECRET-id", start: "xywh=pixel:7919,6271,1,1", prose: `Words that stay. ${links}` }, { id: "s2", title: "Section two", objectId: "o1", prose: links }],
    readings: [{ id: "r", name: "A reading", prose: links, description: links }],
  };
  library = { id: asLibraryId("lib"), title: "L", summary: links, metadata: [{ property: "dcterms:creator", value: "Riverside Group" }], exhibits: [
    plates,
    { id: asExhibitId("ex2"), slug: "other", title: "Other", summary: links, objects: [plain("o9", { summary: links })] },
    { id: asExhibitId("ex3"), slug: "nothing-left", title: "Nothing left", coverItem: "SECRET-only", objects: [{ ...picture, id: asObjectId("SECRET-only") }] },
  ] };
  logs = { ex1: log, ex2: appendNew([], { target: "https://archie.demo/other/canvas/o9", body: words(links), lastEditor: ada, now: 99 }).log };
});

const asked: string[] = [];
const file = (kind: string) => async (_slug: string, name: string) => { asked.push(name); return new Blob([`${kind} bytes of ${name}`]); };
/** Everything that a publish can add to a site is on, so that every kind of file is there. */
const FULL: PublishOptions = {
  baseUrl: BASE, publishedAt: "2026-12-28T00:00:00Z", notFoundPage: true, fixity: true, renderBody: (md) => md,
  getAsset: file("master"), getOriginal: file("original"), getThumbnail: file("thumbnail"),
  tileObject: async (_slug, name) => ({ descriptor: { kind: "dzi", width: 800, height: 600, tileSize: 254, overlap: 1, format: "jpg", filesPath: "" }, tiles: new Map([["0/0_0.jpg", new Blob([`tile of ${name}`])]]) }),
  getViewerBundle: async () => new Map([["archie-viewer.js", "/* reader */"]]),
};
const without = (...keys: (keyof PublishOptions)[]): PublishOptions => Object.fromEntries(Object.entries(FULL).filter(([k]) => !keys.includes(k as keyof PublishOptions)));
const getLog: LogLookup = (id) => logs[id] ?? [];
async function forPublic<F extends Filesystem>(fs: F, opts: PublishOptions = FULL): Promise<F> {
  await publishLibrary(fs, library, getLog, { ...opts, presentOnly: true });
  return fs;
}
/** The path and the content of every file, whatever it is. */
const filesIn = async (fs: Filesystem) => new Map(Object.entries(await collectFiles(await fs.root())).map(([path, c]) => [path, "text" in c ? c.text : Buffer.from(c.bytes).toString("latin1")]));
const withSecret = async (fs: Filesystem) => [...await filesIn(fs)].filter(([path, body]) => SECRET.test(path) || SECRET.test(body)).map(([path]) => path);
const showAll = () => { library = { ...library, exhibits: library.exhibits.map((e) => ({ ...e, objects: e.objects.map(({ hidden: _, ...o }) => o) })) }; };

describe("a hidden item", () => {
  it("would be in every kind of file, so this look can find it", async () => {
    showAll();
    const found = (await withSecret(await forPublic(new MemoryFilesystem()))).join("\n");
    for (const kind of [/^plates\/manifest\.json$/m, /^plates\/index\.html$/m, /^index\.html$/m, /^exhibits\.json$/m, /^images\.json$/m, /^search\.json$/m, /^collection\.json$/m, /^manifest-sha256\.txt$/m, /^archie-files\.json$/m,
      /\/assets\//, /\/assets-thumb\//, /_files\/0\//, /\/canvas\//, /\/annotations\/history\//, /\/annotations\/narrative\.json$/m, /\/readings\.json$/m, /\/annotations\/readings\//]) expect(found).toMatch(kind);
  });

  it("is in no file of a public copy, and its files are not even read", async () => {
    asked.length = 0;
    const fs = await forPublic(new MemoryFilesystem());
    expect(await withSecret(fs)).toEqual([]);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.filter((name) => SECRET.test(name))).toEqual([]);
    const files = await filesIn(fs);
    expect(files.get("plates/index.html")).toContain("Words that stay.");
    expect(files.get("plates/index.html")).toContain("linked item and linked note");
    expect(JSON.parse(files.get("exhibits.json")!).exhibits[0].cover).toContain("o1.jpg");
    expect(JSON.parse(files.get("images.json")!).images).toHaveLength(2);
  });

  it.each<[string, PublishOptions]>([
    ["without an address", { ...FULL, baseUrl: "" }],
    ["without a reader of its own", { ...without("getViewerBundle"), viewerBase: "https://v/" }],
    ["without the picture files", without("getAsset", "getThumbnail", "getOriginal", "tileObject")],
    ["with smaller pictures", { ...FULL, scaleSelectors: () => ({ sx: 0.5, sy: 0.5 }) }],
    ["without checksums and originals", without("fixity", "getOriginal")],
  ])("is in no file of a copy %s", async (_, opts) => expect(await withSecret(await forPublic(new MemoryFilesystem(), opts))).toEqual([]));

  it.each(secrets.map((o) => o.id))("is in no file when it was the cover: %s", async (coverItem) => {
    library = { ...library, exhibits: library.exhibits.map((e) => (e.slug === "plates" ? { ...e, coverItem } : e)) };
    const fs = await forPublic(new MemoryFilesystem());
    expect(await withSecret(fs)).toEqual([]);
    expect(JSON.parse((await filesIn(fs)).get("exhibits.json")!).exhibits[0].cover).toContain("o1.jpg");
  });

  it("is in no file of a zip that is opened again", async () => {
    const fs = ZipFilesystem.fromZip((await forPublic(new ZipFilesystem())).toZip());
    expect((await filesIn(fs)).size).toBeGreaterThan(20);
    expect(await withSecret(fs)).toEqual([]);
  });

  it("goes from the folder where it was public before, with its files", async () => {
    const before = library;
    showAll();
    const fs = await forPublic(new MemoryFilesystem());
    expect((await withSecret(fs)).length).toBeGreaterThan(20);
    library = before;
    await forPublic(fs);
    expect(await withSecret(fs)).toEqual([]);
  });

  it("leaves a public copy that opens again, with the words of its section", async () => {
    const { library: back } = await loadLibrary(await forPublic(new MemoryFilesystem()));
    expect(back.exhibits.map((e) => e.objects.length)).toEqual([1, 1, 0]);
    expect(back.exhibits[0]!.sections!.map((s) => [s.title, s.objectId])).toEqual([["Section one", ""], ["Section two", "o1"]]);
  });

  it("stays in the author's own copies, with its mark", async () => {
    const own = new MemoryFilesystem();
    await publishLibrary(own, library, getLog, FULL);
    const back = (await loadLibrary(own)).library.exhibits[0]!.objects;
    expect(back.map((o) => [o.id, o.hidden])).toEqual([["SECRET-id", true], ["o1", undefined], ["SECRET-tiled", true], ["SECRET-film", true], ["SECRET-map", true], ["SECRET-iiif", true]]);
  });

  const sections: SectionLog = appendEditSection(appendNewSection([], { key: sectionKey(asExhibitId("ex1"), "s1"), order: orderKeyBetween(null, null), objectId: "SECRET-id", start: "xywh=pixel:7919,6271,1,1", title: "Section one", prose: "Words that stay. [linked](archie:plates/#/o/SECRET-id)", lastEditor: ada, now: 1 }).log, sectionKey(asExhibitId("ex1"), "s1"), { objectId: "o1", start: "xywh=pixel:1,1,1,1", lastEditor: ada, now: 2 }).log;
  const deposit = async () => {
    const bag = new MemoryFilesystem();
    await writeBag(bag, library, getLog, { ...without("fixity"), getStructure: (_id, slug) => (slug === "plates" ? sections : null) }, { baggingDate: "2026-12-28" });
    return bag;
  };
  it("is in no file of a deposit, which still has the history of the rest", async () => {
    const before = library;
    showAll();
    expect(await withSecret(await deposit())).toEqual(expect.arrayContaining(["data/plates/manifest.json", "data/plates/structure/history/s1.json", "data/plates/assets/SECRET-id.SECRET.r3.jpg"]));
    library = before;
    const bag = await deposit(), files = await filesIn(bag);
    expect(await withSecret(bag)).toEqual([]);
    expect(files.get("data/plates/structure/history/s1.json")).toContain("Words that stay. linked");
    const moved = logs.ex1!.find((r) => JSON.stringify(r.body).includes("Shown, moved"))!.logicalId;
    expect(files.get(`data/plates/annotations/history/${moved}.json`)).toContain(`${moved}/v2`); // a citation still finds it
  });

  it("is in nothing that a reader reads of an author's own copy, in a file or on a server", async () => {
    const own = new MemoryFilesystem(), said: unknown[] = [];
    await publishLibrary(own, library, getLog, FULL);
    expect((await withSecret(own)).length).toBeGreaterThan(20); // the file has all of it
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    for (const source of [await openedSource(own), shownSource(fsJsonSource(own))]) {
      for (const path of ["exhibits.json", "images.json", "search.json", "plates/readings.json", "plates/manifest.json", "other/manifest.json", "nothing-left/manifest.json"]) said.push(await source.get(path));
      for (const slug of ["plates", "other", "nothing-left"]) said.push(await readExhibitTree(source, slug));
    }
    said.push(await loadPortableGallery(own));
    for (const slug of ["plates", "other", "nothing-left"]) said.push((await loadPortableExhibit(own, slug)).exhibit);
    expect(said.filter((s) => SECRET.test(JSON.stringify(s)))).toEqual([]);
    const [gallery, , , , , , , plates] = said as [{ exhibits: { cover?: string }[] }, ...unknown[]] & [unknown, unknown, unknown, unknown, unknown, unknown, unknown, { objects: unknown[]; sections: { title: string; prose: string }[] }];
    expect(gallery.exhibits.map((e) => e.cover)).toEqual([expect.stringContaining("one.jpg"), expect.stringContaining("one.jpg"), undefined]);
    expect(plates.objects).toHaveLength(1);
    expect(plates.sections[0]).toMatchObject({ title: "Section one", objectId: "", prose: expect.stringContaining("Words that stay. Shown linked item and linked note") });
  });

  it("costs a public site no request", async () => {
    const fs = await forPublic(new MemoryFilesystem()), paths: string[] = [], from = fsJsonSource(fs);
    const counted = { get: <T>(p: string) => { paths.push(p); return from.get<T>(p); }, getOptional: <T>(p: string) => { paths.push(p); return from.getOptional<T>(p); } };
    await shownSource(counted, await from.get("archie.json")).get("plates/manifest.json");
    expect(paths).toEqual(["plates/manifest.json"]);
  });

  it("asks another site once for the list of its images, also when the reader wants that list itself", async () => {
    const paths: string[] = [], from = fsJsonSource(await forPublic(new MemoryFilesystem())); let lost = true;
    const once = async <T>(p: string) => { paths.push(p); if (p === "images.json" && lost) { lost = false; throw new Error("the network changed"); } return from.getOptional<T>(p); };
    const site = shownSource({ get: from.get, getOptional: once }, null);
    const asked = () => paths.filter((p) => p === "images.json").length;
    await expect(site.getOptional("images.json")).rejects.toThrow("the network changed"); // this answer is not kept
    paths.length = 0;
    const next = shownSource({ get: from.get, getOptional: once }, null);
    await next.get("exhibits.json");
    await next.get("plates/manifest.json");
    expect(await next.getOptional("images.json")).not.toBeNull();
    expect(asked()).toBe(1);
    await next.getOptional("images.json"); // later, when the site can have been published anew
    expect(asked()).toBe(2);
  });
});
