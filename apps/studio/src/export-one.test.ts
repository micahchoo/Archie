// A copy of one exhibit, looked through file by file for the other one. The rule and its hard cases are in render-core
// (`part-of-library.ts`). Each way out of the Export window that takes the choice is in WAYS, so a new one has to be added.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MemoryFilesystem, ZipFilesystem, appendEdit, appendEditSection, appendNew, appendNewSection, asClientId, asExhibitId, asLibraryId, asObjectId, collectFiles, libraryToWorking, loadLibrary, mintObjectId, sectionKey, writeStructure,
  type FileContent, type Filesystem, type Library, type SectionLog,
} from "@render/core";

const h = vi.hoisted(() => ({ zip: null as ZipFilesystem | null, zipName: "", picked: null as Filesystem | null, html: "", htmlName: "", sections: {} as Record<string, unknown>, size: 1000 }));
vi.mock("./store.js", async (original) => ({
  ...(await original<typeof import("./store.js")>()),
  assetSize: async () => h.size,
  readAssetBlob: async (slug: string, name: string) => new Blob([`master of ${slug} ${name}`]),
  readThumbBytes: async () => null,
  openExhibitStructureDirIfExists: async (slug: string) => {
    const log = h.sections[slug];
    if (!log) return null;
    const dir = await new MemoryFilesystem().root();
    await writeStructure(dir, "working", log as SectionLog);
    return dir;
  },
  readOriginalBlob: async () => null,
}));
vi.mock("./binding.js", async (original) => ({
  ...(await original<typeof import("./binding.js")>()),
  supportsStreamingZipSave: () => false,
  saveZipToDisk: async (fs: ZipFilesystem, name: string) => { h.zip = fs; h.zipName = name; return { name }; },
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
import { stubLocalStorage } from "./stub-local-storage.js";
import { sectionsStayText } from "./hidden-texts.js";
import { planJoin } from "./library-join.js";
import { readIncomingStructure } from "./structure-import.js";

const BASE = "https://me.example/lib/", me = asClientId("Ada");
const text = (value: string) => ({ type: "TextualBody" as const, value });
const letter = mintObjectId(), cutting = mintObjectId();
/** Every way in which a text can name the exhibit that stays here. */
const LINKS = `[SECRET Cuttings](archie:SECRET-cuttings/) and [the mill](archie:SECRET-cuttings/#/o/${cutting}), ![mill](../SECRET-cuttings/assets/SECRET.jpg), ${BASE}SECRET-cuttings/ or [here](${BASE}viewer.html#/SECRET-cuttings)`;
const old = appendNew([], { target: `${BASE}letters/canvas/${letter}`, body: text(`Old: ${LINKS}`), lastEditor: me, now: 1 });
const log = appendEdit(old.log, old.record.logicalId, { body: text(`Now: ${LINKS}`), lastEditor: me, now: 2 }).log;
const other = appendNew([], { target: `${BASE}SECRET-cuttings/canvas/${cutting}`, body: text("SECRET note"), lastEditor: me, now: 3 }).log;
const key = sectionKey(asExhibitId("ex-l"), "s");
const told = appendNewSection([], { key, order: "m", objectId: letter, title: "Told", prose: `Old: ${LINKS}`, lastEditor: me, now: 1 }).log;
const section = { id: "s", title: "Told", objectId: letter, prose: `Now: ${LINKS}` };
const library = (): Library => ({
  id: asLibraryId("lib"), title: "My papers", summary: `All: ${LINKS}`,
  exhibits: [
    { id: asExhibitId("ex-l"), slug: "letters", title: "Letters", summary: LINKS, objects: [{ id: letter, source: "/assets/letter.txt", label: "Letter", summary: LINKS, width: 10, height: 10 }], sections: [section] },
    { id: asExhibitId("ex-c"), slug: "SECRET-cuttings", title: "SECRET Cuttings", objects: [{ id: cutting, source: "/assets/SECRET.jpg", label: "SECRET mill", width: 10, height: 10 }] },
  ],
});
const logs = { "ex-l": log, "ex-c": other };
const flowsFor = () => createPublishFlows(publishDeps(library, { publishBase: () => BASE, canFolder: () => true, loadAllLogs: async () => logs }));
type Flows = ReturnType<typeof flowsFor>;
type Files = Record<string, FileContent>;
const filesOf = async (fs: Filesystem): Promise<Files> => collectFiles(await fs.root());
const ONE = { slugs: ["letters"] };

const WAYS: [string, (flows: Flows, slugs: { slugs?: string[] }) => Promise<Files>][] = [
  ["the file to read", async (flows, o) => {
    expect(await flows.exportSelfContained(o)).toEqual({ ok: true });
    const parts = [...h.html.matchAll(/<script class="archie-library"[^>]*>([^<]*)</g)].map((m) => Buffer.from(m[1]!, "base64"));
    return { ...await filesOf(ZipFilesystem.fromZip(new Uint8Array(Buffer.concat(parts)))), "library.html": { text: h.html.replace(/<script class="archie-library"[^>]*>[^<]*</g, "") } };
  }],
  ["the folder with the reader", async (flows, o) => { await flows.localPublishFolder(o); return filesOf(h.picked!); }],
  ["the file for visitors", async (flows, o) => { expect(await flows.downloadForVisitors(o)).not.toBeNull(); return filesOf(h.zip!); }],
  ["the copy to work on", async (flows, o) => { expect(await flows.download(o)).not.toBeNull(); return filesOf(h.zip!); }],
  ["the deposit copy", async (flows, o) => { await flows.depositBag(o); return filesOf(h.zip!); }],
];
const wordsIn = (c: FileContent) => ("text" in c ? c.text : Buffer.from(c.bytes).toString("latin1"));
const withSecret = (files: Files) => Object.entries(files).filter(([path, c]) => /SECRET/i.test(path + wordsIn(c))).map(([path]) => path.replace(/^data\//, ""));

beforeEach(() => {
  Object.assign(h, { zip: null, zipName: "", picked: null, html: "", size: 1000 });
  h.sections = { letters: appendEditSection(told, key, { prose: section.prose, lastEditor: me, now: 2 }).log };
  for (const m of ["warn", "info"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  vi.stubGlobal("document", { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } });
  vi.stubGlobal("fetch", async () => new Response(""));
});

describe.each(WAYS)("%s", (_name, make) => {
  it("has both exhibits when the whole library goes, so this look can find the other one", async () => {
    expect(withSecret(await make(flowsFor(), {}))).toEqual(expect.arrayContaining(["collection.json", "exhibits.json", "SECRET-cuttings/manifest.json", ...(_name === "the copy to work on" ? [] : ["index.html", "search.json"])]));
  });
  it("names nothing of the other exhibit when one goes, and keeps the words of the author", async () => {
    const files = await make(flowsFor(), ONE);
    expect(withSecret(files)).toEqual([]);
    const all = Object.values(files).map(wordsIn).join("\n");
    expect(all).toContain("another exhibit and the mill, mill");
  });
});

describe("the copy of one exhibit", () => {
  it("is called what the exhibit is called, in the file to read", async () => {
    await flowsFor().exportSelfContained(ONE);
    expect(h.html).toContain("<title>Letters</title>");
    await flowsFor().exportSelfContained();
    expect(h.html).toContain("<title>My papers</title>");
  });

  it("joined back, takes nothing away and changes nothing", async () => {
    await flowsFor().download(ONE);
    const { library: read, logs: noted } = await loadLibrary(h.zip!), root = await h.zip!.root();
    expect(read.exhibits.map((e) => e.slug)).toEqual(["letters"]);
    const structure = (await readIncomingStructure(root, "letters", read.exhibits[0]!.id)).log;
    expect(structure.map((v) => v.version)).toEqual([1, 2]);
    const here = { meta: libraryToWorking(library()), logs: { letters: log, "SECRET-cuttings": other }, sections: h.sections as Record<string, SectionLog> };
    const there = { meta: libraryToWorking(read), logs: noted, sections: { letters: structure } };
    const plan = planJoin(here, there, { base: BASE, you: me });
    expect(plan.changes).toBe(false);
    expect(plan.joined).toEqual(here);
    const more = appendNew(noted.letters!, { target: `${BASE}letters/canvas/${letter}`, body: text("From Bo"), lastEditor: asClientId("Bo"), now: 9 }).log;
    const back = planJoin(here, { ...there, logs: { letters: more } }, { base: BASE, you: me });
    expect(back).toMatchObject({ notes: { came: 1, back: 0 }, newer: [] });
    const facts = (meta: typeof here.meta) => meta.exhibits.map(({ changedAt: _, ...facts }) => facts);
    expect(facts(back.joined.meta)).toEqual(facts(here.meta));
    expect(back.joined.logs["SECRET-cuttings"]).toEqual(other);
    expect(back.joined.logs.letters!.slice(0, 2)).toEqual(log); // with the links that the copy did not have
  });
});

describe("the window of Export", () => {
  const opened = async (slug?: string) => { const flows = flowsFor(); flows.openMenu("export", slug); await flows.probeLibrary(); await vi.waitFor(() => expect(flows.toKnow).not.toBeNull()); return flows; };
  it("stands on the exhibit that it was opened from, and on the library otherwise", async () => {
    expect((await opened("letters")).only).toBe("letters");
    expect((await opened()).only).toBeNull();
    const web = flowsFor();
    web.openMenu("publish", "letters"); // on the web, one exhibit would take the others off the site
    expect(web.only).toBeNull();
  });
  it("has no choice when there is one exhibit, nor for an example, which is in no copy", async () => {
    const one = createPublishFlows(publishDeps(() => ({ ...library(), exhibits: library().exhibits.slice(0, 1) })));
    one.openMenu("export", "letters");
    expect([one.only, one.about]).toEqual([null, null]);
    expect((await opened("voynich")).about).toBeNull();
  });
  it("tells the names under the notes that go, and none of those that stay or that nobody signed", async () => {
    expect((await opened("letters")).toKnow!.names).toEqual(["Ada"]);
    const signed = (who: string) => appendEdit(log, old.record.logicalId, { body: text("New"), lastEditor: asClientId(who), now: 9 }).log;
    const names = async (notes: typeof log) => { const flows = createPublishFlows(publishDeps(library, { loadAllLogs: async () => ({ "ex-l": notes, "ex-c": [] }) })); flows.openMenu("publish"); await vi.waitFor(() => expect(flows.toKnow).not.toBeNull()); return flows.toKnow!.names; };
    expect(await names(signed("Sam"))).toEqual(["Sam"]); // Ada wrote the version before
    expect(await names(signed("anonymous"))).toEqual([]); // no name was given
  });
  it("measures and warns for what goes: also after another choice, without a new look into the files", async () => {
    const flows = await opened("letters");
    const one = flows.probe!.tiers.archival.zipBytes;
    expect(flows.toKnow!.left?.map((l) => l.name)).toEqual(expect.arrayContaining(["My papers", "Letters"]));
    h.size = 0; // a second look would now find nothing
    await flows.choosePart(null);
    expect(flows.probe!.tiers.archival.zipBytes).toBeGreaterThan(one);
    await vi.waitFor(() => expect(flows.toKnow?.left).toEqual([]));
    await flows.choosePart("letters");
    expect(flows.probe!.tiers.archival.zipBytes).toBe(one);
  });

  it("follows the ticks in the window of a file, and goes back to the choice after it", async () => {
    h.size = 1000;
    const flows = await opened("letters"), one = flows.probe!.tiers.archival.zipBytes;
    expect(flows.toKnow!.left).not.toEqual([]);
    await flows.tick(undefined); // both: the link leads somewhere now
    await vi.waitFor(() => expect(flows.toKnow!.left).toEqual([]));
    expect(flows.probe!.tiers.archival.zipBytes).toBeGreaterThan(one);
    await flows.tick(["letters"]);
    await vi.waitFor(() => expect(flows.toKnow!.left).not.toEqual([]));
    await flows.tick(undefined);
    await flows.tick(null);
    await vi.waitFor(() => expect(flows.toKnow!.left).not.toEqual([]));
    expect(flows.probe!.tiers.archival.zipBytes).toBe(one);
    expect(flows.only).toBe("letters");
  });

  it("begins a file for visitors with the exhibits that it had the last time, and only that file", async () => {
    stubLocalStorage();
    const last = async (slug?: string) => (await opened(slug)).lastForVisitors;
    const save = async (from: string | undefined, slugs?: string[]) => { await (await opened(from)).downloadForVisitors({ name: "a.archie.zip", ...(slugs ? { slugs } : {}) }); };
    expect(await last("letters")).toBeNull();
    await save("letters"); // the other one was ticked too
    expect(await last("letters")).toEqual(["letters", "SECRET-cuttings"]);
    expect(await last()).toBeNull();
    await save(undefined, ["SECRET-cuttings"]); // one that was left out does not come back by itself
    expect(await last()).toEqual(["SECRET-cuttings"]);
    await save("letters", ["letters"]);
    await save(undefined);
    expect([await last("letters"), await last()]).toEqual([null, null]); // as it begins anyway
    vi.unstubAllGlobals();
  });

  it("measures again what an import still added while it was measured, and only the exhibit that goes", async () => {
    h.size = 1000;
    const small = (await opened("letters")).probe!.tiers.archival.zipBytes, flows = flowsFor();
    h.size = 0; // not stored yet
    flows.openMenu("export", "letters");
    const first = flows.probeLibrary();
    h.size = 1000; // the import ends
    await flows.probeLibrary();
    await first;
    expect(flows.probe!.tiers.archival.zipBytes).toBe(small);
    await flows.choosePart(null);
    expect(flows.probe!.tiers.archival.zipBytes).toBeGreaterThan(small);
  });

  it("measures the exhibit that is chosen while the library is still measured", async () => {
    h.size = 1000;
    const one = (await opened("letters")).probe!.tiers.archival.zipBytes, flows = flowsFor();
    flows.openMenu("export");
    const walk = flows.probeLibrary(), chosen = flows.choosePart("letters"), again = flows.probeLibrary();
    await chosen;
    for (const answer of await Promise.all([walk, again])) expect(answer!.tiers.archival.zipBytes).toBe(one);
    expect(flows.probe!.tiers.archival.zipBytes).toBe(one);
  });

  it("warns of the sections about hidden items only in the exhibit that goes", async () => {
    const all = library(), hides = (which: number, title: string) => { const e = all.exhibits[which]!; e.objects[0]!.hidden = true; e.sections = [{ id: `s${which}`, title, objectId: e.objects[0]!.id, prose: "" }]; };
    hides(0, "The letter"); hides(1, "The mill");
    const flows = createPublishFlows(publishDeps(() => all, { loadAllLogs: async () => logs })), told = () => flows.toKnow && sectionsStayText(flows.toKnow.hidden);
    flows.openMenu("export", "letters");
    await vi.waitFor(() => expect(told()).toBe("1 section is about a hidden item. Visitors still read its title and text: “The letter”."));
    await flows.choosePart(null);
    await vi.waitFor(() => expect(told()).toContain("“The letter” and “The mill”"));
  });
});

describe("an exhibit that is hidden from the public gallery", () => {
  /** `all`: the other exhibit is hidden there too. */
  const flowsOf = (all = false) => createPublishFlows(publishDeps(() => { const l = library(); return { ...l, exhibits: l.exhibits.map((e, i) => (all || i === 0 ? { ...e, unlisted: true } : e)) }; },
    { publishBase: () => BASE, canFolder: () => true, loadAllLogs: async () => logs }));
  /** What the pages of the copy, its gallery and its search show, and whether the mark is in it. */
  const looks = (files: Files) => {
    const of = (path: string) => JSON.parse(wordsIn(files[path] ?? files[`data/${path}`]!));
    return { items: of("collection.json").items.length, marks: of("exhibits.json").exhibits.filter((e: { unlisted?: boolean }) => e.unlisted).length };
  };
  it.each(WAYS.slice(0, 3))("is seen in %s, when it is the one that was chosen", async (_way, make) => {
    expect(looks(await make(flowsOf(), ONE))).toEqual({ items: 1, marks: 0 });
  });
  it.each(WAYS.slice(3))("keeps the mark in %s", async (_way, make) => {
    expect(looks(await make(flowsOf(), ONE))).toEqual({ items: 0, marks: 1 });
  });
  it.each(WAYS)("stays hidden in %s of the whole library", async (_way, make) => {
    expect(looks(await make(flowsOf(), {}))).toEqual({ items: 1, marks: 1 });
  });
  it("is told before the copy, when no other exhibit would be on the first page either", async () => {
    const found = async (flows: Flows, slug?: string) => { flows.openMenu("export", slug); await vi.waitFor(() => expect(flows.toKnow).not.toBeNull()); return flows.toKnow!.unseen!.map((e) => e.slug); };
    expect(looks(await WAYS[0]![1](flowsOf(true), {}))).toEqual({ items: 0, marks: 2 }); // an empty first page
    expect(await found(flowsOf(true))).toEqual(["letters", "SECRET-cuttings"]);
    expect(await found(flowsOf(true), "letters")).toEqual([]); // it is seen then
    expect(await found(flowsOf())).toEqual([]);
  });
});

it("the window names the items on other servers in what goes, and no hidden one", async () => {
  const all = library(), map = (label: string, hidden = false) => ({ id: mintObjectId(), label, source: "https://t.example/{z}/{x}/{y}.png", tileSource: { kind: "xyz" as const, template: "https://t.example/{z}/{x}/{y}.png", maxZoom: 9 }, ...(hidden ? { hidden: true as const } : {}) });
  all.exhibits[0]!.objects.push(map("Here"), map("Hidden", true)); all.exhibits[1]!.objects.push(map("There"));
  const flows = createPublishFlows(publishDeps(() => all)), labels = () => flows.toKnow?.elsewhere?.map((e) => e.label);
  flows.openMenu("export", "letters");
  await vi.waitFor(() => expect(labels()).toEqual(["Here"]));
  await flows.choosePart(null);
  await vi.waitFor(() => expect(labels()).toEqual(["Here", "There"]));
});
