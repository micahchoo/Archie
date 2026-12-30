// ADR-0028: a copy for the public holds what a visitor can see now. Each test looks through EVERY file of the tree.
import { beforeEach, describe, expect, it } from "vitest";
import { loadLibrary, publishLibrary, type PublishOptions } from "./site.js";
import { collectFiles } from "./snapshot.js";
import { MemoryFilesystem } from "../fs/memory.js";
import { appendDelete, appendEdit, appendNew } from "../spine/log.js";
import { appendDeleteSection, appendEditSection, appendNewSection, sectionKey, type SectionLog } from "../spine/structure.js";
import { projectHeads } from "../spine/heads.js";
import { asClientId, asExhibitId, asLibraryId, asObjectId, type LogicalId } from "../wadm/brand.js";
import type { Library } from "../model/model.js";
import type { AnnotationLog } from "../wadm/types.js";

const BASE = "https://u.gh.io/lib/";
const [ada, bob] = [asClientId("Ada"), asClientId("SECRET-bob")];
const EX = asExhibitId("ex1");
const on = (item: string, value?: string) => {
  const source = `https://archie.demo/plates/canvas/${item}`;
  return value === undefined ? source : { type: "SpecificResource" as const, source, selector: { type: value.startsWith("<svg") ? "SvgSelector" as const : "FragmentSelector" as const, value } };
};
const text = (value: string) => ({ type: "TextualBody" as const, value });

let library: Library, log: AnnotationLog, sections: SectionLog, note: LogicalId;
beforeEach(() => {
  library = {
    id: asLibraryId("lib"), title: "L",
    exhibits: [{
      id: EX, slug: "plates", title: "Plates",
      objects: [
        { id: asObjectId("o1"), source: "https://img/one.webp", label: "One", width: 2400, height: 1600 },
        { id: asObjectId("map"), source: "https://tiles/{z}/{x}/{y}.png", label: "Map", width: 100, height: 100 },
        { id: asObjectId("av"), source: "https://img/three.opus", label: "Three", mediaType: "sound", duration: 60 },
      ],
      sections: [{ id: "s1", title: "Now", objectId: "o1", start: "xywh=pixel:1200,800,600,400", prose: "Shown [gone](archie:SECRET-exhibit/) [here](archie:plates/#/o/o1)" }],
    }],
  };
  const first = appendNew([], { target: on("o1", "xywh=pixel:1200,800,600,400"), body: text("SECRET first wording"), lastEditor: bob, modifiedAt: "2026-01-01T00:00:00Z", now: 1 });
  note = first.record.logicalId;
  log = appendEdit(first.log, note, { body: text("Shown note [gone](archie:SECRET-exhibit/) [here](archie:plates/#/o/o1)"), lastEditor: ada, modifiedAt: "2026-02-01T00:00:00Z" }).log;
  let now = 2; // the notes sort by the time in their ids
  const add = (target: ReturnType<typeof on>, body: string, extra = {}) => { const r = appendNew(log, { target, body: text(body), lastEditor: ada, now: now++, modifiedAt: "2026-02-01T00:00:00Z", ...extra }); log = r.log; return r.record.logicalId; };
  add(on("o1", `<svg><polygon points="1200,800 1800,800 1500,1600" /></svg>`), "Shown outline");
  add(on("map", "xywh=pixel:10,10,5,5"), "Shown place", { geo: { type: "bbox", west: -0.1, south: 51.4, east: 0.1, north: 51.6 } });
  add(on("av", "t=12.5,30"), "Shown time");
  const deleted = add(on("o1"), "SECRET deleted note");
  log = appendDelete(log, deleted, { lastEditor: ada }).log;
  add(on("removed-item"), "SECRET note on an item that is gone");
  add(on("o1"), "SECRET note of a deleted section", { section: "s2" });
  const [k1, k2] = [sectionKey(EX, "s1"), sectionKey(EX, "s2")];
  sections = appendNewSection([], { key: k1, order: "i", objectId: "o1", title: "SECRET old title", lastEditor: bob }).log;
  sections = appendEditSection(sections, k1, { title: "Now", lastEditor: ada }).log;
  sections = appendNewSection(sections, { key: k2, order: "m", objectId: "o1", title: "SECRET deleted section", prose: "SECRET", lastEditor: bob }).log;
  sections = appendDeleteSection(sections, k2, { lastEditor: ada }).log;
});

const publish = async (fs: MemoryFilesystem, opts: PublishOptions = {}) => { await publishLibrary(fs, library, () => log, { baseUrl: BASE, viewerBase: "https://v/", getStructure: () => sections, ...opts }); return fs; };
const readAll = async (fs: MemoryFilesystem) => Object.entries(await collectFiles(await fs.root())).map(([path, c]) => [path, "text" in c ? c.text : Buffer.from(c.bytes).toString()] as const);
const secretsIn = async (fs: MemoryFilesystem) => (await readAll(fs)).filter(([path, body]) => /SECRET/.test(path + body)).map(([path]) => path);
const scaleSelectors = (_: string, id: string) => (id === "o1" ? { sx: 0.4, sy: 0.4 } : null);
const targets = (l: AnnotationLog) => projectHeads(l).map((n) => [(n.body as { value: string }).value.slice(0, 13), typeof n.target === "string" ? n.target : (n.target.selector as { value: string }).value, n.geo]);

describe("a copy for the public", () => {
  it("keeps a note on the exhibit as a whole, which its text page shows", async () => {
    log = appendNew(log, { target: `${BASE}plates/manifest.json`, body: text("Shown about all of it"), lastEditor: ada }).log;
    const fs = await publish(new MemoryFilesystem(), { presentOnly: true, scaleSelectors });
    expect(new Map(await readAll(fs)).get("plates/index.html")).toContain("Shown about all of it");
    expect(projectHeads((await loadLibrary(fs)).logs.plates!)).toHaveLength(5);
  });

  it("has no text, title or name that a visitor cannot see, in any file", async () => {
    expect((await secretsIn(await publish(new MemoryFilesystem()))).length).toBeGreaterThan(5); // the look finds them
    const fs = await publish(new MemoryFilesystem(), { presentOnly: true });
    expect(await secretsIn(fs)).toEqual([]);
    const files = new Map(await readAll(fs));
    expect(files.get("plates/index.html")).toContain("Shown note");
    expect(files.get("plates/index.html")).not.toContain("earlier version");
    expect(JSON.parse(files.get("archie.json")!).history).toBe("present"); // the next publish to GitHub reads it
    expect([...files].filter(([, body]) => /archie:(parent|deleted|mergeParents)": ("|true|\[)|wasRevisionOf/.test(body))).toEqual([]);
  });

  it("has each word of an item and a note that a visitor can look for in search.json, and of no hidden exhibit", async () => {
    const item = library.exhibits[0]!;
    library = { ...library, exhibits: [
      { ...item, objects: item.objects.map((o) => (o.id === "o1" ? { ...o, originalName: "SECRET folder name.tif", summary: "A plate", metadata: [{ property: "dcterms:date", value: "3 May 1887" }] } : o)) },
      { ...item, id: asExhibitId("hidden"), slug: "HIDDEN-slug", title: "HIDDEN exhibit", unlisted: true },
    ] };
    log = appendNew(log, { target: on("o1"), body: [text("**Bold** ![](https://img/x.jpg) word"), { ...text("gold"), purpose: "tagging" as const }], lastEditor: ada, now: 99 }).log;
    for (const presentOnly of [true, undefined] as const) {
      const fs = await publish(new MemoryFilesystem(), presentOnly ? { presentOnly } : {});
      const body = new Map(await readAll(fs)).get("search.json")!;
      expect(body).not.toMatch(presentOnly ? /SECRET|HIDDEN/ : /SECRET (first|deleted note|note on)|HIDDEN/); // a save shows a note whose section is gone
      const { items, schemaVersion } = JSON.parse(body);
      expect(schemaVersion).toBe(1);
      expect(items.map((i: { exhibitSlug: string; objectId: string }) => [i.exhibitSlug, i.objectId])).toEqual([["plates", "o1"], ["plates", "map"], ["plates", "av"]]);
      expect(items[0].words).toBe("One\nA plate\n3 May 1887");
      expect(items[0].notes[0]).toEqual({ id: note, text: "Shown note gone here" });
      expect(items[0].notes).toContainEqual({ id: expect.any(String), text: "Bold word", tags: ["gold"] });
      expect(items[1].notes).toEqual([{ id: expect.any(String), text: "Shown place" }]);
      // Nothing beside these fields, and each word of them is on a page that a visitor reads anyway.
      const fields = new Set<string>(["schemaVersion"]);
      JSON.stringify(items, (key, value) => { if (key && !/^\d+$/.test(key)) fields.add(key); return value; });
      expect([...fields].sort()).toEqual(["exhibitSlug", "id", "notes", "objectId", "schemaVersion", "tags", "text", "words"]);
      const manifest = new Map(await readAll(fs)).get("plates/manifest.json")!;
      for (const item of items) for (const word of [item.words, ...(item.notes ?? []).flatMap((n: { text: string; tags?: string[] }) => [n.text, ...(n.tags ?? [])])].join(" ").split(/\s+/)) expect(manifest).toContain(word);
    }
  });

  it("has each credit once in search.json, and no name of a file, though the author can search for it", async () => {
    const now = library.exhibits[0]!, credit = (value: string) => ({ requiredStatement: { label: "Credit", value } });
    library = { ...library, exhibits: [
      { ...now, ...credit("The parish"), objects: now.objects.map((o, i) => ({ ...o, fileName: "SECRET-0257.tif", asAdded: { width: 9, height: 9, type: "image/SECRET" }, ...credit(o.id === "av" ? "SECRET credit" : "Tollmar Studio"), ...(i === 2 ? { hidden: true as const } : {}) })) },
      { ...now, id: asExhibitId("hidden"), slug: "HIDDEN-slug", title: "HIDDEN exhibit", unlisted: true, ...credit("HIDDEN credit") },
    ] };
    const fs = await publish(new MemoryFilesystem(), { presentOnly: true });
    const file = JSON.parse(new Map(await readAll(fs)).get("search.json")!);
    expect(file.credits).toEqual(["The parish", "Tollmar Studio"]);
    expect([file.exhibits, file.items].map((of) => of.map((e: { credit?: number }) => e.credit))).toEqual([[0], [1, 1]]);
    expect(await secretsIn(fs)).toEqual([]);
  });

  it("has the narrative, the readings and the details of an exhibit in search.json, as a visitor reads them", async () => {
    const now = library.exhibits[0]!;
    const reading = (id: string, more: object) => ({ id, name: `Reading ${id}`, ...more });
    library = { ...library, exhibits: [
      { ...now, metadata: [{ property: "dcterms:creator", value: "Riverside Group" }, { property: "dcterms:date", value: "1874" }],
        readings: [reading("engineer", { prose: "He came **in May**.", description: "SECRET-not, the short one" }), reading("empty", { prose: "SECRET reading without a note" })] },
      { ...now, id: asExhibitId("hidden"), slug: "HIDDEN-slug", title: "HIDDEN exhibit", unlisted: true, metadata: [{ property: "dcterms:creator", value: "HIDDEN name" }] },
      { id: asExhibitId("bare"), slug: "bare", title: "Bare", objects: [] },
    ] };
    const add = (more: object) => { const r = appendNew(log, { target: on("o1"), body: text("Shown"), lastEditor: ada, now: 100 + log.length, reading: "engineer", ...more }); log = r.log; return r.record.logicalId; };
    const gone = add({}); // the reading's first note
    log = appendDelete(log, gone, { lastEditor: ada }).log;
    const first = add({});
    for (const presentOnly of [true, undefined] as const) {
      const files = new Map(await readAll(await publish(new MemoryFilesystem(), presentOnly ? { presentOnly } : {})));
      const { exhibits } = JSON.parse(files.get("search.json")!);
      const shown = [...files].filter(([path]) => path.startsWith("plates/")).map(([, body]) => body).join("\n");
      expect(exhibits).toEqual([
        { slug: "plates", words: "Riverside Group\n1874", texts: [{ title: "Now", text: "Shown gone here", sectionId: "s1" }, { title: "Reading engineer", text: "He came in May.", noteId: first }] },
        { slug: "bare", words: "" },
      ]);
      for (const word of [exhibits[0].words, ...exhibits[0].texts.flatMap((t: { title: string; text: string }) => [t.title, t.text])].join(" ").split(/\s+/)) expect(shown, word).toContain(word.replace(/\.$/, ""));
    }
  });

  it("removes what an earlier publish left: histories, pages of gone items, and histories of gone exhibits", async () => {
    const fs = new MemoryFilesystem();
    const now = library;
    library = { ...now, exhibits: [
      { ...now.exhibits[0]!, objects: [...now.exhibits[0]!.objects, { id: asObjectId("removed-item"), source: "/assets/SECRET.jpg", label: "SECRET item", width: 1, height: 1 }] },
      { ...now.exhibits[0]!, id: asExhibitId("ex2"), slug: "gone", title: "Gone" },
    ] };
    await publish(fs, { getAsset: async () => new Blob(["SECRET bytes"]) });
    const w = await (await (await (await fs.root()).getDirectory("mine", { create: true })).getFile("SECRET.txt", { create: true })).writable();
    await w.write("the author's own file"); await w.close();
    // The author's own folder, with a manifest that another program made.
    const other = await (await (await (await fs.root()).getDirectory("atlas", { create: true })).getFile("manifest.json", { create: true })).writable();
    await other.write(JSON.stringify({ id: "https://museum.example/iiif/7/manifest.json", type: "Manifest", label: { en: ["Atlas"] }, items: [] })); await other.close();
    library = now;
    const { leftExhibits } = await publishLibrary(fs, library, () => log, { baseUrl: BASE, viewerBase: "https://v/", presentOnly: true, getStructure: () => sections });
    expect(leftExhibits).toEqual([{ slug: "gone", title: "Gone" }]); // the author is told of this one, and of no other folder
    // The list of Archie's own files names what is still there, so that a later publish can remove it.
    const lists = (await readAll(fs)).filter(([path]) => !/^(gone|plates|mine|atlas)\/|^archie-files\.json$/.test(path));
    expect(lists.map(([path]) => path)).toEqual(expect.arrayContaining(["index.html", "collection.json", "exhibits.json", "images.json", "search.json", "sitemap.txt", "sitemap.xml"]));
    expect(lists.filter(([, body]) => /Gone|gone[/"]/.test(body)).map(([path]) => path)).toEqual([]);
    expect((await secretsIn(fs)).filter((path) => !path.startsWith("gone/"))).toEqual(["mine/SECRET.txt"]);
    const left = (await readAll(fs)).map(([path]) => path).filter((path) => path.startsWith("gone/"));
    expect(left).toContain("gone/manifest.json"); // its page stays: only the author can say that it must go
    expect(left.filter((path) => /history|structure/.test(path))).toEqual([]);
  });

  it("keeps the address of each version, also when the earlier ones are not there", async () => {
    const ids = async (fs: MemoryFilesystem) => (await readAll(fs)).filter(([p]) => p.endsWith("/annotations.json")).flatMap(([, body]) => [...body.matchAll(/"id": "([^"]*\/v\d[^"]*)"/g)].map((m) => m[1])).sort();
    const whole = await ids(await publish(new MemoryFilesystem()));
    const present = await ids(await publish(new MemoryFilesystem(), { presentOnly: true }));
    expect(present.length).toBe(4);
    expect(whole).toEqual(expect.arrayContaining(present));
    expect(present.some((id) => id!.endsWith(`${note}/v2`))).toBe(true);
  });

  it("opens again with each mark on the same place of the images that it carries", async () => {
    const whole = await loadLibrary(await publish(new MemoryFilesystem(), { presentOnly: true }));
    expect(targets(whole.logs.plates!)).toEqual(expect.arrayContaining([
      ["Shown note go", "xywh=1200,800,600,400", undefined],
      ["Shown time", "t=12.5,30", undefined],
    ]));
    expect((projectHeads(whole.logs.plates!)[0]!.body as { value: string }).value).toBe("Shown note gone [here](archie:plates/#/o/o1)");
    expect(whole.library.exhibits[0]!.sections![0]!.prose).toBe("Shown gone [here](archie:plates/#/o/o1)");

    const small = await loadLibrary(await publish(new MemoryFilesystem(), { presentOnly: true, scaleSelectors }));
    expect(targets(small.logs.plates!).map((t) => t[1])).toEqual([
      "xywh=480,320,240,160", `<svg><polygon points="480,320 720,320 600,640" /></svg>`, "xywh=10,10,5,5", "t=12.5,30",
    ]);
    expect(targets(small.logs.plates!)[2]![2]).toEqual({ type: "bbox", west: -0.1, south: 51.4, east: 0.1, north: 51.6 });
    expect(small.library.exhibits[0]!.sections![0]!.start).toBe("xywh=pixel:480,320,240,160");
  });

  it("writes a box in pixels without the unit, which other viewers read; every other place, and a copy to work on, as it is", async () => {
    for (const target of [on("o1", "xywh=percent:10,10,20,20"), on("av", "t=1,2&xywh=percent:10,10,20,20")]) log = appendNew(log, { target, body: text("Shown"), lastEditor: ada }).log;
    const valuesIn = async (opts: PublishOptions) => (await readAll(await publish(new MemoryFilesystem(), opts))).filter(([path]) => /annotations\/history\/0|\/canvas\/|manifest\.json/.test(path)).flatMap(([, body]) => {
      const found: string[] = [];
      JSON.parse(body, (key, value) => { if (key === "target") for (const s of [value.selector ?? []].flat()) found.push(s.value); return value; });
      return found;
    });
    const site = await valuesIn({ presentOnly: true }), work = await valuesIn({});
    const others = [`<svg><polygon points="1200,800 1800,800 1500,1600" /></svg>`, "t=1,2&xywh=percent:10,10,20,20", "t=12.5,30", "xywh=percent:10,10,20,20"];
    expect([...new Set(site)].sort()).toEqual([...others, "xywh=10,10,5,5", "xywh=1200,800,600,400"].sort());
    expect([...new Set(work)].sort()).toEqual([...others, "xywh=pixel:10,10,5,5", "xywh=pixel:1200,800,600,400"].sort());
  });

  it("opens with its notes when it has no history files at all", async () => {
    const fs = await publish(new MemoryFilesystem(), { presentOnly: true, scaleSelectors });
    const before = targets((await loadLibrary(fs)).logs.plates!);
    await (await (await fs.root()).getDirectory("plates")).remove("annotations");
    const { logs } = await loadLibrary(fs);
    expect(targets(logs.plates!)).toEqual(before);
    expect(projectHeads(logs.plates!).map((n) => [n.version, n.lastEditor])).toEqual([[2, "Ada"], [1, "Ada"], [1, "Ada"], [1, "Ada"]]);
  });
});
