import { describe, expect, it } from "vitest";
import {
  AnnotationSession, appendDelete, appendDeleteSection, appendEdit, appendNew, appendEditSection, appendNewSection, asClientId, asExhibitId, headsByLogicalId, libraryToWorking, loadLibrary, MemoryFilesystem, projectHeads, publishLibrary, readdressLog, sectionKey, workingToLibrary, writeStructure,
  type AnnotationLog, type ClientId, type LogicalId, type SectionLog, type WorkingExhibitMeta, type WorkingObjectMeta,
} from "@render/core";
import { createUndoWire } from "./undo-wire.js";
import { copyOfExample } from "./keep-copy.js";
import { readIncomingStructure } from "./structure-import.js";
import { joinLines } from "./join-question.js";
import { planJoin, type JoinPlan, type JoinSide } from "./library-join.js";
import { headsNow, workingStructure } from "./structure-reconcile.js";

const BASE = "https://archie.demo/", ada = asClientId("Ada"), bo = asClientId("Bo");
const item = (id: string, more: object = {}): WorkingObjectMeta => ({ id, source: `/assets/${id}.jpg`, label: `Item ${id}`, width: 400, height: 300, ...more });
const exhibit = (slug: string, objects: WorkingObjectMeta[], more: Partial<WorkingExhibitMeta> = {}): WorkingExhibitMeta => ({ id: `ex-${slug}`, slug, title: `Exhibit ${slug}`, objects, ...more });
const side = (exhibits: WorkingExhibitMeta[], logs: Record<string, AnnotationLog> = {}, sections: Record<string, SectionLog> = {}): JoinSide => ({ meta: { title: "L", exhibits }, logs, sections });
const at = (slug: string, id: string, box = "1,2,30,40") => ({ type: "SpecificResource" as const, source: `${BASE}${slug}/canvas/${id}`, selector: { type: "FragmentSelector" as const, value: `xywh=pixel:${box}` } });
const text = (value: string) => ({ type: "TextualBody" as const, value });
const add = (log: AnnotationLog, slug: string, id: string, value: string, by: ClientId = ada, more: object = {}) => {
  const r = appendNew(log, { target: at(slug, id), body: text(value), lastEditor: by, ...more });
  return { log: r.log, id: r.record.logicalId };
};
const edit = (log: AnnotationLog, id: LogicalId, value: string, by: ClientId) => appendEdit(log, id, { body: text(value), lastEditor: by }).log;
const remove = (log: AnnotationLog, id: LogicalId, by: ClientId) => appendDelete(log, id, { lastEditor: by }).log;
const join = (here: JoinSide, there: JoinSide, more: object = {}) => planJoin(here, there, { base: BASE, you: ada, ...more });
const said = (log: AnnotationLog | undefined) => projectHeads(log ?? []).map((r) => (r.body as { value: string }).value).sort();
/** What a file does to a library: an exhibit has its address as its id. */
const asFile = (s: JoinSide): JoinSide => structuredClone({
  meta: { ...s.meta, exhibits: s.meta.exhibits.map((e) => ({ ...e, id: e.slug })) }, logs: s.logs,
  sections: Object.fromEntries(Object.entries(s.sections).map(([slug, log]) => [slug, log.map((v) => ({ ...v, logicalId: sectionKey(asExhibitId(slug), v.logicalId.split("/")[1]!) }))])),
});
const renamed = (s: JoinSide, from: string, to: string): JoinSide => ({
  meta: { ...s.meta, exhibits: s.meta.exhibits.map((e) => (e.slug === from ? { ...e, slug: to, title: "Another name" } : e)) },
  logs: Object.fromEntries(Object.entries(s.logs).map(([slug, log]) => [slug === from ? to : slug, readdressLog(log, [{ from: { slug: from }, to: { slug: to } }], BASE, () => undefined)])),
  sections: Object.fromEntries(Object.entries(s.sections).map(([slug, log]) => [slug === from ? to : slug, log])),
});
const twiceIsOnce = (here: JoinSide, there: JoinSide, more: object = {}) => {
  const once = join(here, there, more), again = join(once.joined, there, more);
  expect(again.changes).toBe(false);
  expect(again.joined).toBe(once.joined);
  return once;
};

describe("which exhibit is which", () => {
  it("one with an item or a version of a note in common is the same, whatever its name", () => {
    const n = add([], "a", "1", "note"), here = side([exhibit("a", [item("1")])], { a: n.log });
    const plan = twiceIsOnce(here, asFile(side([exhibit("b", [item("1"), item("2")], { title: "Other" })], { b: readdressLog(n.log, [{ from: { slug: "a" }, to: { slug: "b" } }], BASE, () => undefined) })));
    expect(plan.joined.meta.exhibits.map((e) => [e.slug, e.title, e.objects.map((o) => o.id)])).toEqual([["a", "Exhibit a", ["1", "2"]]]);
    expect(plan.items).toEqual([{ title: "Item 2", exhibit: "a", item: "2" }]);
    expect(plan.media).toEqual([{ item: "2", from: "b", to: "a" }]);
    expect(plan.exhibits).toEqual([]);
    const byNote = join(side([exhibit("a", [])], { a: n.log }), asFile(side([exhibit("b", [])], { b: n.log })));
    expect(byNote.changes).toBe(false);
  });
  it("a copy of an example has the item ids of the example: the notes stay with the copy", () => {
    const n = add([], "a-copy", "1", "mine"), here = side([exhibit("a-copy", [item("1")]), exhibit("a", [item("1")], { seedVersion: 1 })], { "a-copy": n.log });
    const more = add(n.log, "a-copy", "1", "theirs", bo);
    const plan = twiceIsOnce(here, asFile(side([exhibit("a-copy", [item("1")])], { "a-copy": edit(more.log, n.id, "mine, by Bo", bo) })));
    expect(Object.keys(plan.joined.logs)).toEqual(["a-copy"]);
    expect(said(plan.joined.logs["a-copy"])).toEqual(["mine, by Bo", "theirs"]);
  });
  it("the same address alone is chance: the other one comes at a free address, with its notes and links", () => {
    const mine = add([], "a", "1", "mine"), theirs = add([], "a", "9", "see [it](archie:a/#/o/9)", bo);
    const here = side([exhibit("a", [item("1")]), exhibit("c", [item("3")], { id: "ex-a-2" })], { a: mine.log });
    const plan = twiceIsOnce(here, asFile(side([exhibit("a", [item("9")], { summary: "[all](archie:a/)" })], { a: theirs.log })));
    expect(plan.joined.meta.exhibits.map((e) => e.slug)).toEqual(["a", "c", "a-3"]); // a-2 was the first address of another one
    expect(plan.joined.meta.exhibits[2]!.summary).toBe("[all](archie:a-3/)");
    expect(plan.joined.logs["a-3"]![0]!.target).toMatchObject({ source: `${BASE}a-3/canvas/9` });
    expect(said(plan.joined.logs["a-3"])).toEqual(["see [it](archie:a-3/#/o/9)"]);
    expect(plan.joined.logs.a).toBe(here.logs.a);
  });
  it("an exhibit that the colleague made from moved items does not become the one that they came from", () => {
    const here = side([exhibit("a", [item("1"), item("2"), item("3")])]);
    const plan = twiceIsOnce(here, asFile(side([exhibit("new", [item("2"), item("3"), item("4")], { cover: "/assets/2.jpg" }), exhibit("a", [item("1")])])));
    expect(plan.joined.meta.exhibits.map((e) => [e.slug, e.objects.map((o) => o.id)])).toEqual([["a", ["1", "2", "3"]], ["new", ["4"]]]);
    expect(plan.joined.meta.exhibits[1]!.cover).toBeUndefined();
  });
  it("one whose items are all here in others does not come, and is named; its story brings it", () => {
    const here = side([exhibit("a", [item("1"), item("2")])]), there = (more = {}) => asFile(side([exhibit("a", [item("1")]), exhibit("new", [item("2")], more)]));
    expect(join(here, there())).toMatchObject({ changes: false, leftOut: [{ title: "Exhibit new", why: "items are here" }] });
    const plan = twiceIsOnce(here, there({ sections: [{ id: "s-1", title: "Told", objectId: "2" }] }));
    expect(plan.joined.meta.exhibits[1]).toMatchObject({ slug: "new", objects: [], sections: [{ title: "Told" }] });
  });
  it("an id from a migration can be equal by chance: then nothing is mixed, and the exhibit is named", () => {
    const here = side([exhibit("a", [item("a.o1", { source: "/assets/o1-dog.jpg" })])]);
    expect(join(here, asFile(side([exhibit("a", [item("a.o1", { source: "/assets/o1-cat.jpg" })])])))).toMatchObject({ changes: false, leftOut: [{ why: "ids in use" }] });
    expect(join(here, asFile(here)).leftOut).toEqual([]);
  });
  it("an exhibit with nothing in it comes once", () => {
    expect(twiceIsOnce(side([exhibit("a", [item("1")])]), asFile(side([exhibit("a", [], { title: "Empty" })]))).joined.meta.exhibits.map((e) => e.slug)).toEqual(["a", "a-2"]);
  });
});

describe("notes", () => {
  const start = () => { const one = add([], "a", "1", "one"), two = add(one.log, "a", "1", "two"); return { log: two.log, one: one.id, two: two.id }; };
  const lib = (log: AnnotationLog, objects = [item("1")]) => side([exhibit("a", objects)], { a: log });
  it("a change of one side counts, also a deletion; two changes wait for Review", () => {
    const { log, one, two } = start();
    const theirs = asFile(lib(remove(edit(add(log, "a", "1", "three", bo).log, one, "one, Bo", bo), two, bo)));
    const plan = twiceIsOnce(lib(log), theirs);
    expect(said(plan.joined.logs.a)).toEqual(["one, Bo", "three"]);
    expect(plan).toMatchObject({ notes: { came: 1, back: 0 }, cameBy: { Bo: 1 }, review: { notes: 0 } });
    expect(plan.newer).toEqual([{ title: "Item 1", exhibit: "a", item: "1", note: "one", next: "one, Bo", wrote: "you", by: "Bo" }]);
    const both = twiceIsOnce(lib(edit(edit(log, one, "one, Ada", ada), two, "two, Ada", ada)), theirs);
    expect(said(both.joined.logs.a)).toEqual(["one, Ada", "one, Bo", "three", "two, Ada"]);
    expect(both.review.notes).toBe(2); // one of them is a deletion against a change
  });
  it("a renamed exhibit with notes that both changed: every version, at the address here", () => {
    const { log, one } = start(), here = lib(edit(log, one, "Ada", ada));
    const there = asFile(renamed(lib(edit(log, one, "Bo", bo)), "a", "post"));
    const plan = twiceIsOnce(here, there);
    expect(said(plan.joined.logs.a)).toEqual(["Ada", "Bo", "two"]);
    expect(JSON.stringify(plan.joined)).not.toContain("post/");
    expect(plan.joined.meta.exhibits).toHaveLength(1);
    expect(plan.differs).toEqual([expect.objectContaining({ title: "Exhibit a", exhibit: "a", field: "title", mine: "Exhibit a", theirs: "Another name" })]);
  });
  it("two changes that say the same are settled, and no person is asked", () => {
    const { log, one } = start(), a = lib(edit(log, one, "better", ada)), b = lib(edit(log, one, "better", bo));
    const plan = twiceIsOnce(a, asFile(b)), other = twiceIsOnce(b, asFile(a));
    const [head, ...more] = headsByLogicalId(plan.joined.logs.a!).get(one)!;
    expect(more).toEqual([]);
    expect([head!.parent, ...head!.mergeParents!].sort()).toEqual([a.logs.a!.at(-1)!.rev, b.logs.a!.at(-1)!.rev].sort());
    expect(headsByLogicalId(other.joined.logs.a!).get(one)).toEqual([head]); // both people make the same version
    expect(plan.review.notes).toBe(0);
    expect(join(plan.joined, asFile(other.joined)).changes).toBe(false);
    const gone = join(lib(remove(log, one, ada)), asFile(lib(remove(log, one, bo))));
    expect([headsByLogicalId(gone.joined.logs.a!).get(one)!.length, said(gone.joined.logs.a)]).toEqual([1, ["two"]]);
  });
  it.each([
    ["words", { body: text("other") }], ["a tag", { body: [text("better"), { ...text("t"), purpose: "tagging" as const }] }], ["the place", { target: at("a", "1", "9,9,9,9") }], ["the reading", { reading: "r" }], ["the emphasis", { emphasis: "strong" as const }],
  ])("another %s is not the same", (_, more) => {
    const { log, one } = start();
    expect(join(lib(edit(log, one, "better", ada)), asFile(lib(appendEdit(log, one, { body: text("better"), ...more, lastEditor: bo }).log))).review.notes).toBe(1);
  });
  it("an item keeps its notes when the other side removed it, with their last words", () => {
    const { log, one, two } = start(), kept = lib(log, [item("1"), item("2")]);
    const removed = lib(remove(remove(edit(log, one, "one, Bo", bo), one, bo), two, bo), [item("2")]);
    const here = twiceIsOnce(kept, asFile(removed)), there = twiceIsOnce(removed, asFile(kept));
    for (const plan of [here, there]) {
      expect(said(plan.joined.logs.a)).toEqual(["one, Bo", "two"]);
      expect(plan.notes.back).toBe(2);
      expect(plan.review.notes).toBe(0);
    }
    expect(projectHeads(here.joined.logs.a!)).toEqual(projectHeads(there.joined.logs.a!)); // so a later join asks nothing
    expect(there.items.map((i) => i.title)).toEqual(["Item 1"]);
    // A note that is deleted after that stays deleted.
    const later = { ...here.joined, logs: { a: remove(here.joined.logs.a!, one, ada) } };
    expect(join(later, asFile(removed)).changes).toBe(false);
  });
  it("a copy that was once a website lacks the old versions, and that asks nothing", () => {
    const { log, one } = start(), whole = lib(edit(edit(log, one, "v2", ada), one, "v3", ada)), site = lib(projectHeads(whole.logs.a!).map((r) => ({ ...r, parent: null }))); // as presentLog makes it
    for (const plan of [twiceIsOnce(site, asFile(whole)), join(whole, asFile(site))]) {
      expect(said(plan.joined.logs.a)).toEqual(["two", "v3"]);
      expect(plan.review.notes).toBe(0);
    }
  });
  it("of an item that the colleague moved go to where the item is here, with their reading", () => {
    const moved = add([], "b", "2", "on 2", bo, { reading: "r" }), linked = add(moved.log, "b", "3", "[2](archie:b/#/o/2)", bo);
    const here = side([exhibit("a", [item("1"), item("2")]), exhibit("b", [item("3")])]);
    const there = asFile(side([exhibit("a", [item("1")]), exhibit("b", [item("3"), item("2")], { readings: [{ id: "r", name: "Cipher" }] })], { b: linked.log }));
    const plan = twiceIsOnce(here, there);
    expect(plan.joined.meta.exhibits.map((e) => e.objects.map((o) => o.id))).toEqual([["1", "2"], ["3"]]);
    expect(plan.joined.logs.a!.map((r) => [r.target, r.reading])).toEqual([[at("a", "2"), "r"]]);
    expect(said(plan.joined.logs.b)).toEqual(["[2](archie:a/#/o/2)"]);
    expect(plan.joined.meta.exhibits[0]!.readings).toEqual([{ id: "r", name: "Cipher" }]);
    const taken = twiceIsOnce({ ...here, meta: { ...here.meta, exhibits: [{ ...here.meta.exhibits[0]!, readings: [{ id: "r", name: "Hoax" }] }, here.meta.exhibits[1]!] } }, there);
    const [hoax, cipher] = taken.joined.meta.exhibits[0]!.readings!;
    expect([hoax!.name, cipher!.name, cipher!.id === "r", taken.joined.logs.a![0]!.reading === cipher!.id]).toEqual(["Hoax", "Cipher", false, true]);
  });
});

describe("an example that both people kept", () => {
  // "Keep a copy" gives each note a new id, so no id says that the two are one.
  const EX = "ex-guide.o1", example = exhibit("guide", [item(EX), item("ex-guide.o2")], { seedVersion: 1, sections: [{ id: "s", title: "One", objectId: EX, prose: "" }] });
  const shown = (() => {
    const a = add([], "guide", EX, "Red ink"), b = add(a.log, "guide", EX, `As [there](archie:guide/#/a/${a.id})`), c = add(b.log, "guide", "ex-guide.o2", "Red ink");
    return { log: c.log, first: a.id };
  })();
  const kept = (by: ClientId, taken: string[] = []) => {
    const { exhibit: copy, notes } = copyOfExample({ ...example, sections: [{ ...example.sections![0]!, prose: `See [it](archie:guide/#/a/${shown.first})` }] }, shown.log, (slug) => taken.includes(slug));
    const ids: LogicalId[] = [], log = notes.reduce((l, n) => { const r = appendNew(l, { ...n, lastEditor: by }); ids.push(r.record.logicalId); return r.log; }, [] as AnnotationLog);
    return { lib: (more = log) => side([copy], { [copy.slug]: more }), log, ids, slug: copy.slug };
  };
  const mine = kept(ada), theirs = kept(bo, ["guide-copy"]);
  const notesOf = (plan: ReturnType<typeof join>) => said(plan.joined.logs["guide-copy"]).map((t) => t.replace(/\(.*/, ""));

  it("has each note once, and there is nothing to add", () => {
    expect(theirs.slug).toBe("guide-copy-2");
    expect(join(mine.lib(), asFile(theirs.lib()))).toMatchObject({ changes: false, notes: { came: 0 }, review: { notes: 0, sections: 0 } });
  });
  it("what only one of them changed, wrote or deleted counts, on either side", () => {
    const [one, two, three] = theirs.ids as [LogicalId, LogicalId, LogicalId];
    const work = add(remove(edit(theirs.log, one, "Red ink, faded", bo), three, bo), theirs.slug, EX, `New, see [that](archie:${theirs.slug}/#/a/${two})`, bo).log;
    const plan = twiceIsOnce(mine.lib(), asFile(theirs.lib(work)));
    expect(notesOf(plan)).toEqual(["As [there]", "New, see [that]", "Red ink, faded"]);
    expect(plan).toMatchObject({ notes: { came: 1 }, newer: [{ next: "Red ink, faded" }], review: { notes: 0 }, gone: [{ note: "Red ink" }] });
    expect(said(plan.joined.logs["guide-copy"])[1]).toContain(`archie:guide-copy/#/a/${mine.ids[1]}`); // the link leads to the note as it is here
    const back = twiceIsOnce(theirs.lib(work), asFile(mine.lib()));
    expect(back.changes).toBe(false);
  });
  it("two changes of one note wait for Review", () => {
    const plan = twiceIsOnce(mine.lib(edit(mine.log, mine.ids[0]!, "Ada's", ada)), asFile(theirs.lib(edit(theirs.log, theirs.ids[0]!, "Bo's", bo))));
    expect(plan).toMatchObject({ notes: { came: 0 }, review: { notes: 1, sections: 0 } });
  });
  it("the same words on an item of one's own are two notes", () => {
    const a = add([], "a", "01KX0000000000000000000001", "?"), b = add([], "a", "01KX0000000000000000000001", "?", bo), of = (log: AnnotationLog) => side([exhibit("a", [item("01KX0000000000000000000001")])], { a: log });
    expect(join(of(a.log), asFile(of(b.log))).notes.came).toBe(1);
  });
});

describe("details, marks and pictures", () => {
  it("the name that Archie writes for a library without one is no name", () => {
    const named = (title = "") => { const s = side([exhibit("a", [item("1")])]); return { ...s, meta: { ...s.meta, title } }; };
    expect(join(named(), asFile(named("Archie Library")))).toMatchObject({ changes: false, filled: [], differs: [] });
    expect(join(named("Mill"), asFile(named("Archie Library")))).toMatchObject({ differs: [] });
    expect(join(named(), asFile(named("Mill"))).joined.meta.title).toBe("Mill");
  });
  const tags = (...values: string[]) => values.map((value) => ({ property: "dcterms:subject", value }));
  it("one's own stay, empty ones are filled, and each is named", () => {
    const here = side([exhibit("a", [item("1", { summary: "Mine", metadata: tags("choir") }), item("2")], { summary: " " })]);
    const there = asFile(side([exhibit("a", [
      item("1", { summary: "Theirs", metadata: [...tags("people"), { property: "dcterms:created", value: "1961" }] }),
      item("2", { summary: "[1](archie:a/#/o/1)", rights: "https://x/by", requiredStatement: { label: "", value: "Bo" } }),
    ], { summary: "About" })]));
    const plan = twiceIsOnce(here, there), [one, two] = plan.joined.meta.exhibits[0]!.objects;
    expect(one).toMatchObject({ summary: "Mine", metadata: [...tags("choir"), { property: "dcterms:created", value: "1961" }] });
    expect(two).toMatchObject({ summary: "[1](archie:a/#/o/1)", rights: "https://x/by", requiredStatement: { value: "Bo" } });
    expect(plan.joined.meta.exhibits[0]!.summary).toBe("About");
    expect(plan.filled).toEqual([
      { title: "Item 1", exhibit: "a", item: "1", fields: ["Date Created"] }, { title: "Item 2", exhibit: "a", item: "2", fields: ["description", "licence", "credit"] },
      { title: "Exhibit a", exhibit: "a", fields: ["description"] },
    ]);
    expect(plan.differs).toEqual([
      expect.objectContaining({ title: "Item 1", exhibit: "a", item: "1", field: "description", mine: "Mine", theirs: "Theirs" }),
      expect.objectContaining({ title: "Item 1", exhibit: "a", item: "1", field: "Tags", mine: "choir", theirs: "people" }),
    ]);
  });
  it("the colleague's details come where the person takes them, one by one or all, and the rest stays", () => {
    const by = (value: string) => ({ requiredStatement: { label: "Credit", value } });
    const here = side([exhibit("a", [item("1", { summary: "Mine", metadata: [...tags("choir"), { property: "dcterms:created", value: "1960" }, { label: "Shelf", value: "4" }] }), item("2")], { ...by("Ada"), readings: [{ id: "r", name: "Colour", prose: "red" }] })]);
    const there = asFile(side([exhibit("a", [
      item("1", { label: "Bill for the snowfall, 1916", summary: "See [2](archie:a/#/o/2)", metadata: [...tags("people", "song"), { property: "dcterms:created", value: "1961" }] }), item("2", { label: "Two" }),
    ], { ...by("Bo"), readings: [{ id: "r", name: "Colour", prose: "blue" }] })]));
    const { changes, differs } = join(here, there);
    expect(changes).toBe(false); // nothing comes by itself
    expect(differs.map((d) => [d.item, d.field])).toEqual([["1", "title"], ["1", "description"], ["1", "Tags"], ["1", "Date Created"], ["2", "title"], [undefined, "credit"], [undefined, "reading “Colour”"]]);
    expect(new Set(differs.map((d) => d.key)).size).toBe(differs.length);

    const one = twiceIsOnce(here, there, { take: new Set([differs[0]!.key]) });
    expect(one.joined.meta.exhibits[0]!.objects.map((o) => [o.label, o.summary])).toEqual([["Bill for the snowfall, 1916", "Mine"], ["Item 2", undefined]]);
    expect(one.taken).toEqual([{ title: "Item 1", exhibit: "a", item: "1", fields: ["title"] }]);
    expect(one.differs.map((d) => d.key)).toEqual(differs.slice(1).map((d) => d.key));

    const all = twiceIsOnce(here, there, { take: new Set(differs.map((d) => d.key)) }), [a] = all.joined.meta.exhibits;
    expect(all.differs).toEqual([]);
    expect(a).toMatchObject({ ...by("Bo"), readings: [{ id: "r", name: "Colour", prose: "blue" }] });
    // In the order that the item had, and what only is here stays.
    expect(a!.objects[0]!.metadata).toEqual([...tags("people", "song"), { property: "dcterms:created", value: "1961" }, { label: "Shelf", value: "4" }]);
  });
  it("the cover that only the colleague chose comes, and of two the person takes one", () => {
    const items = [item("1"), item("2"), item("3")], of = (coverItem?: string, objects = items) => side([exhibit("a", objects, coverItem ? { coverItem } : {})]);
    const coverIn = (plan: ReturnType<typeof join>) => plan.joined.meta.exhibits[0]!.coverItem;
    const filled = twiceIsOnce(of(), asFile(of("2")));
    expect(filled).toMatchObject({ filled: [{ exhibit: "a", fields: ["cover"] }], differs: [] });
    expect(coverIn(filled)).toBe("2");
    const two = twiceIsOnce(of("3"), asFile(of("2")));
    expect(two.differs).toMatchObject([{ exhibit: "a", field: "cover", mine: "Item 3", theirs: "Item 2" }]);
    expect(coverIn(two)).toBe("3");
    const taken = join(of("3"), asFile(of("2")), { take: new Set([two.differs[0]!.key]) });
    expect(taken).toMatchObject({ taken: [{ exhibit: "a", fields: ["cover"] }], differs: [] });
    expect(coverIn(taken)).toBe("2");
    expect(join(of("3"), asFile(of(undefined))).changes).toBe(false);
  });
  it("one's own order stays, and another one there is told: of the items, and of the exhibits", () => {
    const [a, b, c, d] = ["a1", "b1", "c1", "d1"].map((id) => item(id)) as [WorkingObjectMeta, WorkingObjectMeta, WorkingObjectMeta, WorkingObjectMeta];
    const here = side([exhibit("maps", [a, b, d]), exhibit("mill", [c])]);
    const plan = join(here, side([exhibit("mill", [c]), exhibit("maps", [b, a])]));
    expect(plan.reordered).toMatchObject([{ title: "Exhibit maps", exhibit: "maps" }, { title: "L" }]);
    expect(plan.changes).toBe(false);
    // What only one of them has changes no order.
    expect(join(here, side([exhibit("new", [item("n1")]), exhibit("maps", [item("n2"), a, b]), exhibit("mill", [c])])).reordered).toEqual([]);
    expect(plan.isSameWork).toBe(true);
    expect(join(here, side([exhibit("new", [item("n1")])])).isSameWork).toBe(false);
  });
  it("hidden on either side stays hidden, and an item that comes keeps its mark", () => {
    const here = side([exhibit("a", [item("1"), item("2", { hidden: true })])]);
    const plan = twiceIsOnce(here, asFile(side([exhibit("a", [item("1", { hidden: true }), item("2"), item("3", { hidden: true }), item("4")], { unlisted: true })])));
    expect(plan.joined.meta.exhibits[0]!.objects.map((o) => (o as { hidden?: true }).hidden)).toEqual([true, true, true, undefined]);
    expect(plan.joined.meta.exhibits[0]!.unlisted).toBe(true);
    expect(plan.hidden.map((h) => h.item).sort()).toEqual(["1", "3"]);
  });
  const upright = { width: 300, height: 400 }; // the size of an item after one turn
  it("the colleague's notes and story follow a picture that one side turned", () => {
    const known = add([], "a", "1", "known"), theirs = add(known.log, "a", "1", "new", bo);
    const here = side([exhibit("a", [item("1", { turned: 1, ...upright })])], { a: known.log });
    const there = asFile(side([exhibit("a", [item("1", { turned: 2 })], { sections: [{ id: "s", title: "T", objectId: "1", start: "xywh=1,2,30,40" }] })], { a: theirs.log }));
    const plan = twiceIsOnce(here, there);
    expect(plan.turned).toEqual([{ title: here.meta.exhibits[0]!.objects[0]!.label, exhibit: "a", item: "1" }]);
    // From two quarters to one is one back.
    expect(plan.joined.logs.a!.map((r) => r.target)).toEqual([at("a", "1"), at("a", "1", "2,369,40,30")]);
    expect(plan.joined.meta.exhibits[0]!.sections![0]!.start).toBe("xywh=2,369,40,30");
    expect(plan.joined.meta.exhibits[0]!.objects[0]).toBe(here.meta.exhibits[0]!.objects[0]);
  });
  it("a turn is no change of a note: what only the colleague wrote meanwhile asks nothing", () => {
    const n = add([], "a", "1", "one"), right = at("a", "1", "258,1,40,30"), turnedHere = n.log.map((r) => ({ ...r, target: right })); // in place, with the same rev
    const plan = twiceIsOnce(side([exhibit("a", [item("1", { turned: 1, ...upright })])], { a: turnedHere }), asFile(side([exhibit("a", [item("1")])], { a: edit(n.log, n.id, "one, Bo", bo) })));
    expect(plan.joined.logs.a!.map((r) => r.target)).toEqual([right, right]);
    expect([said(plan.joined.logs.a), plan.review.notes]).toEqual([["one, Bo"], 0]);
  });
  it("a file that one side replaced is still the same item, and what comes stands on the same thing", () => {
    const large = { width: 800, height: 1200, replaced: "3fa9c1d2" }, old = { width: 400, height: 600 };
    const known = add([], "a", "1", "one"), theirs = appendNew(known.log, { target: at("a", "1", "10,20,30,40"), body: text("from Bo"), lastEditor: bo });
    const there = asFile(side([exhibit("a", [item("1", old)], { sections: [{ id: "s", title: "T", objectId: "1", start: "xywh=1,2,30,40" }] })], { a: theirs.log }));
    const plan = twiceIsOnce(side([exhibit("a", [item("1", large)])], { a: known.log }), there), made = plan.joined.meta.exhibits[0]!;
    expect(made.objects.map((o) => [o.id, o.width, o.replaced])).toEqual([["1", 800, "3fa9c1d2"]]);
    expect(plan.replaced.map((t) => t.item)).toEqual(["1"]);
    expect(plan.media).toEqual([]);
    expect(JSON.stringify(plan.joined.logs.a)).toContain("20,40,60,80");
    expect(made.sections![0]!.start).toBe("xywh=2,4,60,80");
    // The colleague joins the library with the new file: their picture stays, and our places come to it.
    const other = twiceIsOnce(side([exhibit("a", [item("1", old)])], { a: known.log }), asFile(side([exhibit("a", [item("1", large)])], { a: appendNew(known.log, { target: at("a", "1", "20,40,60,80"), body: text("from Ada"), lastEditor: ada }).log })));
    expect(other.joined.meta.exhibits[0]!.objects.map((o) => o.width)).toEqual([400]);
    expect(JSON.stringify(other.joined.logs.a)).toContain("10,20,30,40");
    // It was turned upright here, and then the new file came: so the places turn, and then they grow.
    const upright = join(side([exhibit("a", [item("1", { ...large, turned: 1, width: 1200, height: 800 })])], { a: known.log }), there);
    expect(upright.joined.meta.exhibits[0]!.sections![0]!.start).toBe("xywh=1116,2,80,60");
    expect([upright.turned, upright.replaced.length]).toEqual([[], 1]);
  });

  it("a place that cannot be turned waits, and is named", () => {
    const n = appendNew([], { target: { ...at("a", "1"), selector: { type: "SvgSelector", value: "<svg/>" } }, body: text("odd"), lastEditor: bo });
    const here = side([exhibit("a", [item("1", { turned: 1, ...upright })])]);
    const plan = join(here, asFile(side([exhibit("a", [item("1")])], { a: n.log })));
    expect(plan).toMatchObject({ changes: false, waits: [{ title: "Item 1", item: "1", text: "odd", why: "SVG selector carries no geometry" }] });
    // One that is here already does not move, so it does not wait.
    expect(join({ ...here, logs: { a: n.log } }, asFile(side([exhibit("a", [item("1")])], { a: n.log })))).toMatchObject({ changes: false, waits: [] });
  });
  it("an item that comes back has the notes as they are on the picture that comes", () => {
    const n = add([], "a", "1", "one"), turnedHere = n.log.map((r) => ({ ...r, target: at("a", "1", "9,9,9,9") }));
    const plan = join(side([exhibit("a", [item("2")])], { a: remove(turnedHere, n.id, ada) }), asFile(side([exhibit("a", [item("1"), item("2")])], { a: n.log })));
    expect(projectHeads(plan.joined.logs.a!).map((r) => r.target)).toEqual([at("a", "1")]);
  });
});

describe("the story", () => {
  const key = sectionKey(asExhibitId("ex-a"), "s-1");
  const log = () => appendNewSection([], { key, order: "i", objectId: "1", title: "T", prose: "p", lastEditor: ada }).log;
  const lib = (l: SectionLog, title = "T"): JoinSide => side([exhibit("a", [item("1")], { sections: [{ id: "s-1", title, objectId: "1", prose: "p" }] })], {}, l.length > 0 ? { a: l } : {});
  const titled = (l: SectionLog, title: string, by: ClientId) => appendEditSection(l, key, { title, lastEditor: by }).log;
  const titles = (p: { joined: JoinSide }) => [...headsByLogicalId(p.joined.sections.a ?? []).values()].map((h) => h.map((v) => v.title).sort());
  it("a change of one side counts, two wait for Review, two that say the same do not", () => {
    const l = log();
    const one = twiceIsOnce(lib(l), asFile(lib(titled(l, "Bo", bo), "Bo")));
    expect([titles(one), one.joined.meta.exhibits[0]!.sections!.map((s) => s.title), one.review.sections]).toEqual([[["Bo"]], ["Bo"], 0]);
    const two = twiceIsOnce(lib(titled(l, "Ada", ada), "Ada"), asFile(lib(titled(l, "Bo", bo), "Bo")));
    expect([titles(two), two.review.sections]).toEqual([[["Ada", "Bo"]], 1]);
    const same = twiceIsOnce(lib(titled(l, "X", ada), "X"), asFile(lib(titled(l, "X", bo), "X")));
    expect([titles(same), same.review.sections]).toEqual([[["X"]], 0]);
  });
  it("without a history the words are compared, and none goes without a question", () => {
    const l = log();
    expect(join(lib([]), asFile(lib([]))).changes).toBe(false);
    expect(join(lib(titled(l, "Ada", ada), "Ada"), asFile(lib([]))).changes).toBe(false); // it has the older words
    expect(titles(twiceIsOnce(lib([]), asFile(lib(titled(l, "Bo", bo), "Bo"))))).toEqual([["Bo"]]); // and here one's own are the older ones
    const two = twiceIsOnce(lib([]), asFile(lib([], "Other")));
    expect([titles(two), two.review.sections]).toEqual([[["Other", "T"]], 1]);
  });
  // A page that closes with the cursor in a section stores the text in library.json, and not in the history.
  const open = (l: SectionLog, more: object): JoinSide => side([exhibit("a", [item("1"), item("2")], { sections: [{ id: "s-1", title: "T", objectId: "1", prose: "p", ...more }] })], {}, { a: l });
  const other = (l: SectionLog, by = bo) => appendNewSection(l, { key: sectionKey(asExhibitId("ex-a"), "s-9"), order: "z", objectId: "1", title: "Other", lastEditor: by }).log;
  const shown = (p: { joined: JoinSide }) => p.joined.meta.exhibits[0]!.sections!;
  for (const [what, more] of Object.entries({ text: { prose: "p and more" }, title: { title: "Named" }, item: { objectId: "2" }, start: { start: "xywh=pixel:1,2,3,4" } }))
    it(`the last ${what} of a section that the history has not stays, of both people`, () => {
      const l = log(), had = { id: "s-1", title: "T", objectId: "1", prose: "p" };
      const mine = twiceIsOnce(open(l, more), asFile(lib(other(l))));
      expect([shown(mine)[0], mine.review.sections]).toEqual([{ ...had, ...more }, 0]);
      const theirs = twiceIsOnce(open(other(l, ada), {}), asFile(open(l, more)));
      expect([shown(theirs)[0], theirs.review.sections]).toEqual([{ ...had, ...more }, 0]);
      const both = twiceIsOnce(open(l, more), asFile(open(l, { prose: "Bo's own" })));
      expect(both.review.sections).toBe(1);
      expect(titles(both)[0]).toHaveLength(2);
      const same = twiceIsOnce(open(other(l), more), asFile(open(l, more)));
      expect([shown(same)[0], same.review.sections]).toEqual([{ ...had, ...more }, 0]);
    });
  // The author went back to words that the history has too. Only the mark in library.json can tell.
  for (const [what, was, more] of [["a sentence deleted", { prose: "p. Private." }, {}], ["an emptied text", { prose: "Private." }, { prose: "" }], ["a title put back", { title: "Wrong" }, {}]] as const)
    it(`${what} stays out, also when the colleague changed something else, and Review gets the open words`, () => {
      const l = appendEditSection(log(), key, { ...was, lastEditor: ada }).log, had = { id: "s-1", title: "T", objectId: "1", prose: "p", ...more };
      const marked = (): JoinSide => { const s = open(l, more); s.meta.exhibits[0]!.sectionsFrom = headsNow(l); return s; };
      const plan = twiceIsOnce(marked(), asFile(lib(other(l))));
      expect([shown(plan)[0], plan.review.sections, plan.changed]).toEqual([had, 0, []]);
      expect(plan.joined.meta.exhibits[0]!.sectionsFrom).toEqual(headsNow(plan.joined.sections.a!));
      const both = twiceIsOnce(marked(), asFile(lib(titled(l, "Bo's", bo), "Bo's")));
      expect(both.review.sections).toBe(1);
      expect([...headsByLogicalId(both.joined.sections.a!).values()][0]!.map((v) => [v.title, v.prose])).toContainEqual([had.title, had.prose]);
    });
  it("a new section that has its text in library.json only comes with it", () => {
    const empty = appendNewSection(log(), { key: sectionKey(asExhibitId("ex-a"), "s-2"), order: "z", objectId: "1", title: "", prose: "", lastEditor: bo }).log;
    const there = open(empty, {});
    there.meta.exhibits[0]!.sections!.push({ id: "s-2", title: "", objectId: "1", prose: "Text of Bo" });
    expect(shown(twiceIsOnce(open(log(), {}), asFile(there))).map((s) => s.prose)).toContain("Text of Bo");
  });
  it("an order that the history has not stays; an old one does not come back, and no old text", () => {
    const l = other(log()), rows = [{ id: "s-1", title: "T", objectId: "1", prose: "p" }, { id: "s-9", title: "Other", objectId: "1" }];
    const turned = side([exhibit("a", [item("1"), item("2")], { sections: [rows[1]!, rows[0]!] })], {}, { a: l });
    const theirs = asFile(lib(appendNewSection(l, { key: sectionKey(asExhibitId("ex-a"), "s-5"), order: "zz", objectId: "1", title: "Five", lastEditor: bo }).log));
    theirs.meta.exhibits[0]!.sections = [...rows, { id: "s-5", title: "Five", objectId: "1" }];
    expect(shown(twiceIsOnce(turned, theirs)).map((s) => s.id).filter((id) => id !== "s-5")).toEqual(["s-9", "s-1"]);
    // The browser died after the history was written, and before library.json was.
    const newer = titled(l, "Newer", ada), stale = side([exhibit("a", [item("1"), item("2")], { sections: rows })], {}, { a: newer });
    expect(shown(twiceIsOnce(stale, theirs)).find((s) => s.id === "s-1")!.title).toBe("Newer");
  });
  it("two versions that wait for Review both stay", () => {
    const l = log(), bos = appendEditSection(l, key, { title: "Bo", lastEditor: bo, now: Date.now() + 9 }).log, waits = twiceIsOnce(lib(titled(l, "Ada", ada), "Ada"), asFile(lib(bos, "Bo"))).joined;
    const row = waits.meta.exhibits[0]!.sections![0]!;
    const typed = { ...waits, meta: { ...waits.meta, exhibits: [{ ...waits.meta.exhibits[0]!, sections: [{ ...row, prose: "more" }] }] } };
    const plan = twiceIsOnce(typed, asFile(lib(other(bos), "Bo")));
    expect(titles(plan)[0]).toEqual(["Ada", "Bo"]);
    expect(shown(plan)[0]).toEqual({ ...row, prose: "more" });
  });
  it("a section that only one side has stays", () => {
    const here = lib(log()), there = asFile(side([exhibit("a", [item("1")], { sections: [{ id: "s-2", title: "New", objectId: "1" }] })]));
    const plan = twiceIsOnce(here, there);
    expect([plan.joined.meta.exhibits[0]!.sections!.map((s) => s.title).sort(), plan.sections]).toEqual([["New", "T"], 1]);
  });
});

describe("a class: the teacher tags every note, adds two files, and settles Review", () => {
  it("every note has the name of who wrote it, and none is missing", () => {
    const [anna, emil, cem] = ["Anna", "Emil", "Cem"].map(asClientId) as [ClientId, ClientId, ClientId];
    const a1 = add([], "a", "1", "A quay", anna), a2 = add(a1.log, "a", "1", "A mill", anna), e1 = add(a2.log, "a", "1", "Smoke", emil), c1 = add(e1.log, "a", "1", "A dog", cem);
    const lib = (log: AnnotationLog) => side([exhibit("a", [item("1")])], { a: log });
    let desk: AnnotationSession;
    const wire = createUndoWire(() => desk, () => {}), open = (log: AnnotationLog) => { desk = new AnnotationSession(ada, log); };
    const names = () => projectHeads(desk.entries).map((n) => `${[n.body].flat().map((b) => (b as { value: string }).value).join(" #")} by ${n.lastEditor}`).sort();
    open(c1.log);
    wire.changeNotes(wire.notes().map((n) => n.logicalId), (n) => ({ body: [n.body!].flat().concat({ type: "TextualBody", value: "4", purpose: "tagging" }) }));
    expect(names()).toEqual(["A dog #4 by Cem", "A mill #4 by Anna", "A quay #4 by Anna", "Smoke #4 by Emil"]);

    // Emil opened the class copy from before the tags: he deleted a note of Anna and wrote one. Anna wrote one again, and one more.
    const emils = asFile(lib(add(remove(c1.log, a2.id, emil), "a", "1", "A kite", emil).log));
    const annas = asFile(lib(add(edit(c1.log, a1.id, "A quay at noon", anna), "a", "1", "Rain", anna).log));
    for (const file of [emils, annas]) open(twiceIsOnce(lib(desk!.entries), file).joined.logs.a!);
    expect(new Set(wire.conflicts())).toEqual(new Set([a1.id, a2.id]));
    wire.keepVersion(a2.id, wire.conflictHeads(a2.id).find((h) => !h.deleted)!.rev);
    wire.keepAllVersions(a1.id, wire.conflictHeads(a1.id)[0]!.rev);
    const all = ["A dog #4 by Cem", "A kite by Emil", "A mill #4 by Anna", "A quay #4 by Anna", "A quay at noon by Anna", "Rain by Anna", "Smoke #4 by Emil"];
    expect(names()).toEqual(all);
    for (const file of [annas, emils]) { // once more, in the other order: nothing changes, and nothing is asked again
      const again = join(lib(desk!.entries), file);
      expect([again.changes, again.review.notes]).toEqual([false, 0]);
    }
    open(join(emils, asFile(lib(desk!.entries))).joined.logs.a!); // and back to a pupil
    expect(names()).toEqual(all);
  });
});

describe("what a third person deleted (rule 13)", () => {
  // Bo wrote it, Cem deleted it in Bo's copy, and Ada adds both files.
  const cem = asClientId("Cem"), id = asExhibitId("ex-a"), key = sectionKey(id, "s");
  const n = add([], "a", "1", "Bo's **note**", bo), story = appendNewSection([], { key, order: "a", objectId: "1", title: "Bo's part", lastEditor: bo }).log;
  const lib = (log: AnnotationLog, l: SectionLog, items = [item("1")]) => side([exhibit("a", items, { sections: workingStructure(l, new Set()).sections })], { a: log }, l.length > 0 ? { a: l } : {});
  const ada0 = lib([], []), bos = asFile(lib(n.log, story)), cems = asFile(lib(remove(n.log, n.id, cem), appendDeleteSection(story, key, { lastEditor: cem }).log));
  const note = { title: "Item 1", exhibit: "a", item: "1", note: "Bo's note", wrote: "Bo", by: "Cem" }, part = { title: "Bo's part", exhibit: "a", section: true, wrote: "Bo", by: "Cem" };
  const keys = (list: readonly { key?: string }[]) => new Set(list.map((d) => d.key!));
  const has = (s: JoinSide) => [said(s.logs.a), (s.meta.exhibits[0]!.sections ?? []).map((x) => x.title)];

  it("each order says it, and the person brings it back; then it stays", () => {
    const first = twiceIsOnce(ada0, cems);
    expect(first.deleted).toMatchObject([{ ...note, where: "there" }, { ...part, where: "there" }]);
    expect(has(first.joined)).toEqual([[], []]);
    const second = join(first.joined, bos);
    expect(second.changes).toBe(false);
    expect(second.deleted).toMatchObject([{ ...note, where: "here" }, { ...part, where: "here" }]);
    for (const [here, there, list] of [[ada0, cems, first.deleted], [first.joined, bos, second.deleted]] as const) {
      const back = join(here, there, { take: keys(list) });
      expect([back.changes, back.deleted, back.kept]).toEqual([true, [], { notes: 1, sections: 1 }]);
      expect(has(back.joined)).toEqual([["Bo's **note**"], ["Bo's part"]]);
      expect(projectHeads(back.joined.logs.a!)[0]!.lastEditor).toBe(bo);
      for (const file of [cems, bos]) expect(join(back.joined, file)).toMatchObject({ changes: false, deleted: [], gone: [] });
    }
  });
  it("what goes from here can stay, with the words that are here", () => {
    const here = twiceIsOnce(ada0, bos).joined, plan = join(here, cems);
    expect(plan.gone).toMatchObject([note, part]);
    const kept = join(here, cems, { take: keys(plan.gone) });
    expect([has(kept.joined), kept.gone]).toEqual([[["Bo's **note**"], ["Bo's part"]], []]);
    expect(join(kept.joined, cems).changes).toBe(false);
  });
  it("what one deleted here does not come by itself, and is said as one's own act", () => {
    const own = lib(remove(n.log, n.id, ada), []);
    expect(join(own, asFile(lib(n.log, [])))).toMatchObject({ changes: false, deleted: [{ by: "you", wrote: "Bo", where: "here" }] });
    expect(join(own, asFile(own)).deleted).toEqual([]); // both have it deleted
  });
  it("a note that its only writer deleted is no news; one without names is", () => {
    const one = add([], "a", "1", "typo", bo), none = add([], "a", "1", "typo", asClientId("anonymous"));
    expect(join(ada0, asFile(lib(remove(one.log, one.id, bo), []))).deleted).toEqual([]);
    expect(join(ada0, asFile(lib(remove(none.log, none.id, asClientId("anonymous")), []))).deleted).toMatchObject([{ note: "typo" }]);
  });
  it("a note that went with its item is said where the item is here, and comes with the item where it is not", () => {
    const without = asFile(lib(remove(n.log, n.id, cem), [], [item("2")]));
    expect(join(ada0, without).deleted).toMatchObject([note]);
    const second = join(join(lib([], [], [item("2")]), without).joined, bos);
    expect([second.items.map((i) => i.title), said(second.joined.logs.a)]).toEqual([["Item 1"], ["Bo's **note**"]]);
  });
  it("without the old versions nothing can come back, and it is said", () => {
    const bare = asFile(lib(remove(n.log, n.id, cem).slice(-1), [])), { deleted } = join(ada0, bare);
    expect(deleted).toMatchObject([{ note: "", by: "Cem" }]);
    expect(deleted[0]!.key).toBeUndefined();
  });
});

describe("what comes back, and what is only told", () => {
  const cem = asClientId("Cem"), key = sectionKey(asExhibitId("ex-a"), "s");
  const n = add([], "a", "1", "Bo's note", bo), story = appendNewSection([], { key, order: "a", objectId: "1", title: "Bo's part", lastEditor: bo }).log;
  const lib = (log: AnnotationLog, l: SectionLog) => side([exhibit("a", [item("1")], { sections: workingStructure(l, new Set()).sections })], { a: log }, l.length > 0 ? { a: l } : {});
  const keys = (list: readonly { key?: string }[]) => new Set(list.map((d) => d.key!));
  const has = (s: JoinSide) => [said(s.logs.a), (s.meta.exhibits[0]!.sections ?? []).map((x) => x.title)];

  it("what I deleted and the colleague kept comes back, is named, and can be left out for good", () => {
    const mine = lib(remove(n.log, n.id, ada), appendDeleteSection(story, key, { lastEditor: ada }).log), theirs = lib(n.log, story);
    const asked = join(theirs, asFile(mine)), kept = join(theirs, asFile(mine), { take: keys(asked.gone) }).joined;
    const plan = twiceIsOnce(mine, asFile(kept));
    expect(plan.returns).toMatchObject([{ title: "Item 1", exhibit: "a", item: "1", note: "Bo's note", wrote: "Bo", by: "you" }, { title: "Bo's part", section: true, wrote: "Bo", by: "you" }]);
    expect([has(plan.joined), plan.sections, plan.notes.came]).toEqual([[["Bo's note"], ["Bo's part"]], 0, 0]);
    const out = join(mine, asFile(kept), { take: keys(plan.returns) });
    expect([has(out.joined), out.returns, out.out]).toEqual([[[], []], [], { notes: 1, sections: 1 }]);
    expect(join(out.joined, asFile(kept))).toMatchObject({ changes: false, returns: [] });
    expect(join(kept, asFile(out.joined)).gone).toHaveLength(2); // and the colleague is asked again
  });
  it("another address of the same exhibit is told, and stays", () => {
    const here = side([exhibit("a", [item("1")])]), plan = join(here, asFile(side([exhibit("letters", [item("1")])])));
    expect(plan).toMatchObject({ changes: false, addresses: [{ title: "Exhibit a", exhibit: "a", theirs: "letters" }] });
    expect(join(here, asFile(here)).addresses).toEqual([]);
  });
  it("their order can be taken, of items and of exhibits; what only one side has keeps its place", () => {
    const here = side([exhibit("a", ["1", "2", "9", "3"].map((id) => item(id))), exhibit("b", [item("5")]), exhibit("c", [item("6")])]);
    const there = asFile(side([exhibit("c", [item("6")]), exhibit("a", ["3", "4", "2", "1"].map((id) => item(id))), exhibit("b", [item("5")])]));
    const plan = join(here, there), order = (p: JoinPlan) => p.joined.meta.exhibits.map((e) => [e.slug, e.objects.map((o) => o.id).join("")]);
    expect(plan.reordered.map((t) => t.exhibit)).toEqual(["a", undefined]);
    expect(order(plan)).toEqual([["a", "12934"], ["b", "5"], ["c", "6"]]);
    const taken = join(here, there, { take: keys(plan.reordered) });
    expect(order(taken)).toEqual([["c", "6"], ["a", "34921"], ["b", "5"]]);
    expect([taken.changes, taken.reordered]).toEqual([true, []]);
    expect(join(taken.joined, there)).toMatchObject({ changes: false, reordered: [] });
  });
  it("says when somebody last worked on that copy", () => {
    const old = add([], "a", "1", "x", bo).log.map((v) => ({ ...v, modifiedAt: "2026-01-02T00:00:00.000Z" }));
    expect(join(lib([], []), asFile(side([exhibit("a", [item("1")], { changedAt: "2026-01-05T00:00:00.000Z" })], { a: old }))).lastWork).toBe("2026-01-05T00:00:00.000Z");
    expect(join(lib([], []), asFile(lib([], []))).lastWork).toBe("");
  });

  /** Without what only says that the two are not the same. */
  const changing = (plan: JoinPlan) => joinLines({ ...plan, differs: [], reordered: [], addresses: [], turned: [], replaced: [], leftOut: [], waits: [] }, (slug) => slug);
  const one = (more: Partial<WorkingExhibitMeta> = {}, items = [item("1")], log: AnnotationLog = []) => side([exhibit("a", items, more)], { a: log });
  const reading = { id: "r", name: "Ink" }, same = (by: ClientId) => edit(n.log, n.id, "The same words", by);
  const cases: Record<string, [JoinSide, JoinSide]> = {
    "a new exhibit": [one(), side([exhibit("b", [item("2")])])], "a new item": [one(), one({}, [item("1"), item("2")])],
    "a new note": [one(), one({}, undefined, n.log)], "a changed note": [one({}, undefined, n.log), one({}, undefined, edit(n.log, n.id, "New", bo))],
    "a deleted note": [one({}, undefined, n.log), one({}, undefined, remove(n.log, n.id, cem))],
    "a note that was written and deleted there": [one(), one({}, undefined, remove(n.log, n.id, bo))],
    "a note that both deleted": [one({}, undefined, remove(n.log, n.id, ada)), one({}, undefined, remove(n.log, n.id, bo))],
    "a note that both changed": [one({}, undefined, edit(n.log, n.id, "A", ada)), one({}, undefined, edit(n.log, n.id, "B", bo))],
    "a note that both changed in the same way": [one({}, undefined, same(ada)), one({}, undefined, same(bo))],
    "a note that was changed and changed back": [one({}, undefined, n.log), one({}, undefined, edit(edit(n.log, n.id, "Oh", bo), n.id, "Bo's note", bo))],
    "a new section": [lib([], []), lib([], story)], "a deleted section": [lib([], story), lib([], appendDeleteSection(story, key, { lastEditor: cem }).log)],
    "a section that was written and deleted there": [lib([], []), lib([], appendDeleteSection(story, key, { lastEditor: bo }).log)],
    "a changed section": [lib([], story), lib([], appendEditSection(story, key, { title: "New", lastEditor: bo }).log)],
    "a reading": [one(), one({ readings: [reading] })], "an empty detail": [one(), one({ summary: "About" })], "an empty detail of an item": [one(), one({}, [item("1", { summary: "About" })])],
    "a cover": [one(), one({ coverItem: "1" })], "a hidden item": [one(), one({}, [item("1", { hidden: true })])], "an exhibit out of the gallery": [one(), one({ unlisted: true })],
  };
  for (const [what, [here, there]] of Object.entries(cases)) it(`${what} changes the library, and has a line`, () => {
    const plan = join(here, asFile(there));
    expect(plan.changes).toBe(true);
    expect(changing(plan)).not.toEqual([]);
  });
  it("two people send each other files for weeks: no change is without a line", () => {
    let seed = 11, silent = 0, changed = 0;
    const random = (k: number) => (seed = (seed * 48271) % 2147483647) % k;
    for (let round = 0; round < 40; round++) {
      let base: AnnotationLog = [];
      for (let i = 0; i < 4; i++) base = add(base, "a", "1", `n${i}`).log;
      const sides = [lib(base, story), lib(base, story)], by = [ada, bo];
      for (let step = 0; step < 14; step++) {
        const me = random(2), own = sides[me]!, log = own.logs.a!, notes = [...headsByLogicalId(log)], [id, heads] = notes[random(notes.length)]!, act = random(6);
        if (act >= 4) {
          const you = by[me]!, there = asFile(sides[1 - me]!), plan = join(own, there, { you }), choices = [...plan.gone, ...plan.deleted, ...plan.returns].flatMap((d) => d.key ?? []).filter(() => random(2) === 0);
          if (plan.changes) { changed++; if (changing(plan).length === 0) silent++; }
          sides[me] = join(own, there, { you, take: new Set(choices) }).joined;
        } else if (act === 0) sides[me] = { ...own, logs: { a: add(log, "a", "1", `new ${step}`, by[me]).log } };
        else if (heads.length === 1 && !heads[0]!.deleted) sides[me] = { ...own, logs: { a: act === 1 ? remove(log, id, by[me]!) : edit(log, id, act === 2 ? "the same words" : `${step}`, by[me]!) } };
      }
    }
    expect([silent, changed > 100]).toEqual([0, true]);
  });
});

describe("the plan names what goes and what changes", () => {
  it("a note that goes, and one that both changed counts once", () => {
    const n = add([], "a", "1", "Old **map**"), m = add(n.log, "a", "1", "both"), here = side([exhibit("a", [item("1")])], { a: edit(m.log, m.id, "by Ada", ada) });
    const plan = join(here, asFile(side([exhibit("a", [item("1")])], { a: remove(edit(m.log, m.id, "by Bo", bo), n.id, bo) })));
    expect(plan.gone).toMatchObject([{ title: "Item 1", exhibit: "a", item: "1", note: "Old map", wrote: "you", by: "Bo" }]);
    expect(plan).toMatchObject({ notes: { came: 0, back: 0 }, newer: [], review: { notes: 1, sections: 0, in: ["a"] } });
    expect(plan.came).toEqual([expect.stringMatching(new RegExp(`^${m.id} \\d{4}-`))]); // only Bo's version of the one that waits
  });
  it("a section that goes, one that gets the other text, and one that both changed", () => {
    const id = asExhibitId("ex-a"), made = (l: SectionLog, n: string) => appendNewSection(l, { key: sectionKey(id, n), order: n, objectId: "1", title: n, lastEditor: ada }).log;
    const to = (l: SectionLog, n: string, title: string, by: ClientId) => appendEditSection(l, sectionKey(id, n), { title, lastEditor: by }).log;
    const base = ["one", "three", "two"].reduce(made, [] as SectionLog), lib = (l: SectionLog) => side([exhibit("a", [item("1")], { sections: workingStructure(l, new Set()).sections })], {}, { a: l });
    const theirs = to(to(appendDeleteSection(base, sectionKey(id, "two"), { lastEditor: bo }).log, "three", "Third", bo), "one", "Bo's", bo);
    const plan = twiceIsOnce(lib(to(base, "one", "Ada's", ada)), asFile(lib(theirs)));
    expect(plan.gone).toMatchObject([{ title: "two", exhibit: "a", section: true, by: "Bo" }]);
    expect(plan.changed).toEqual([{ title: "Third", exhibit: "a", section: true }]);
    expect(plan).toMatchObject({ sections: 0, review: { notes: 0, sections: 1, in: ["a"] } });
    expect(plan.came).toEqual([expect.stringMatching(/^one \d{4}-/)]);
  });
  it("an exhibit that is taken out of the gallery", () => {
    const here = side([exhibit("a", [item("1")])]), there = asFile(side([exhibit("a", [item("1")], { unlisted: true })]));
    expect(twiceIsOnce(here, there).unlisted).toEqual([{ title: "Exhibit a", exhibit: "a" }]);
  });
});

it("two people work for a while, and each joins the other's copy: the same versions of every note, and twice changes nothing", () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 25; round++) {
    let base: AnnotationLog = [];
    const ids: LogicalId[] = [], where = ["1", "2", "3", "4"];
    for (let i = 0; i < 12; i++) { const n = add(base, "a", where[random(4)]!, `n${i}`); base = n.log; ids.push(n.id); }
    const work = (by: ClientId): AnnotationLog => {
      let log = base;
      for (let i = 0; i < 15; i++) {
        const id = ids[random(ids.length)]!, act = random(4);
        if (act === 0) log = add(log, "a", where[random(4)]!, `new ${by} ${i}`, by).log;
        else if (headsByLogicalId(log).get(id)![0]!.deleted) continue;
        else log = act === 1 ? remove(log, id, by) : edit(log, id, act === 2 ? "the same words" : `${by} ${i}`, by);
      }
      return log;
    };
    const all = where.map((id) => item(id));
    const a = side([exhibit("a", all)], { a: work(ada) });
    // Bo removed item 4 with its notes, and gave the exhibit another address.
    let bos = work(bo);
    for (const r of projectHeads(bos)) if (JSON.stringify(r.target).includes("canvas/4")) bos = remove(bos, r.logicalId, bo);
    const b = renamed(side([exhibit("a", all.slice(0, 3))], { a: bos }), "a", "letters");
    const intoA = twiceIsOnce(a, asFile(b)).joined, intoB = twiceIsOnce(b, asFile(a)).joined;
    const versions = (log: AnnotationLog) => log.map((r) => r.rev).sort();
    expect(versions(intoA.logs.a!)).toEqual(versions(intoB.logs.letters!));
    for (const r of [...a.logs.a!, ...b.logs.letters!]) expect(intoA.logs.a!.some((x) => x.rev === r.rev)).toBe(true);
    expect(said(intoA.logs.a)).toEqual(said(intoB.logs.letters));
    expect(join(intoA, asFile(intoB)).changes).toBe(false);
    expect(JSON.stringify(intoA)).not.toContain("letters/canvas");
  }
});

it("a real file of this library brings nothing, and one of a colleague only their work", async () => {
  const saved = async (s: JoinSide): Promise<JoinSide> => {
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, workingToLibrary(s.meta), (id) => s.logs[s.meta.exhibits.find((e) => e.id === id)!.slug] ?? [], { baseUrl: "https://ada.example/lib/", getAsset: async () => new Blob(["x"]) });
    for (const [slug, log] of Object.entries(s.sections)) await writeStructure(await (await (await fs.root()).getDirectory(slug)).getDirectory("structure", { create: true }), "published", log);
    const { library, logs } = await loadLibrary(fs), root = await fs.root();
    const sections = await Promise.all(library.exhibits.map(async (e) => [e.slug, (await readIncomingStructure(root, e.slug, e.id)).log] as const));
    return { meta: libraryToWorking(library), logs, sections: Object.fromEntries(sections.filter(([, log]) => log.length > 0)) };
  };
  const key = sectionKey(asExhibitId("ex-a"), "s-1"), prose = "See [it](archie:a/#/o/1).";
  const story = appendNewSection([], { key, order: "i", objectId: "1", title: "", prose, lastEditor: ada }).log;
  const n = add([], "a", "1", "note [b](archie:b/)", ada, { reading: "r" });
  const here = side([
    exhibit("a", [item("1", { summary: "[b](archie:b/)", rights: "https://creativecommons.org/licenses/by/4.0/", requiredStatement: { label: "", value: "Ada" }, metadata: [{ property: "dcterms:subject", value: "Hession, Tom" }] }), item("2", { label: "" })],
      { summary: "About **a** [b](archie:b/)", sections: [{ id: "s-1", title: "", objectId: "1", prose }], readings: [{ id: "r", name: "Cipher", prose: "[1](archie:a/#/o/1)" }] }),
    exhibit("b", [item("3")], { title: "" }), exhibit("c", []),
  ], { a: n.log }, { a: story });
  const own = join(here, await saved(here));
  expect(own).toMatchObject({ filled: [], differs: [], exhibits: [], items: [], waits: [] });
  expect(own.changes).toBe(false);
  const theirs = renamed({ ...here, logs: { a: edit(n.log, n.id, "Bo", bo) }, sections: { a: appendEditSection(story, key, { title: "Named", lastEditor: bo }).log } }, "a", "post");
  theirs.meta.exhibits[0]!.sections = [{ id: "s-1", title: "Named", objectId: "1", prose }];
  const plan = twiceIsOnce(here, await saved(theirs));
  expect(said(plan.joined.logs.a)).toEqual(["Bo"]);
  expect(plan.joined.meta.exhibits.map((e) => [e.slug, e.sections])).toEqual([["a", [{ id: "s-1", title: "Named", objectId: "1", prose }]], ["b", undefined], ["c", undefined]]);
  expect(plan).toMatchObject({ review: { notes: 0, sections: 0 }, filled: [], newer: [{ next: "Bo" }] });
});

it("a public copy and the library that it came from say the same, though the copy writes a box without its unit", async () => {
  const n = add([], "a", "1", "one"), both = add(edit(n.log, n.id, "one, corrected", ada), "a", "1", "two"), here = side([exhibit("a", [item("1")])], { a: both.log });
  /** With `history` false, a copy that lost its history files: each note has a new version id. */
  const copy = async (history: boolean): Promise<JoinSide> => {
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, workingToLibrary(here.meta), () => both.log, { baseUrl: "https://ada.example/lib/", presentOnly: true, getAsset: async () => new Blob(["x"]) });
    if (!history) await (await (await fs.root()).getDirectory("a")).remove("annotations");
    const { library, logs } = await loadLibrary(fs);
    return { meta: libraryToWorking(library), logs: { a: readdressLog(logs.a!, [], BASE, () => undefined).map((v) => ({ ...v, target: { ...(v.target as object), source: `${BASE}a/canvas/1` } as typeof v.target })) }, sections: {} };
  };
  const heads = projectHeads(both.log).map((v) => v.rev), site = await copy(true);
  expect(site.logs.a!.map((v) => [v.rev, (v.target as { selector: { value: string } }).selector.value])).toEqual(heads.map((rev) => [rev, "xywh=1,2,30,40"]));
  for (const [mine, theirs] of [[here, site], [site, here], [here, await copy(false)], [await copy(false), here]] as const) {
    const plan = join(mine, theirs);
    expect(plan).toMatchObject({ notes: { came: 0, back: 0 }, newer: [], review: { notes: 0, sections: 0 }, gone: [], changed: [], differs: [] });
    expect(said(plan.joined.logs.a)).toEqual(["one, corrected", "two"]);
  }
  expect(join(here, site).changes).toBe(false);
});
