import { afterEach, describe, expect, it } from "vitest";
import { setWriterGate } from "./save-queue.svelte.js";
import { createDetailsEdits, detailsAct, type DetailsOf, type DetailsPatch } from "./details-edits.js";

const CC = "http://creativecommons.org/licenses/by/4.0/";
function media(start: Record<string, DetailsPatch>) {
  const things = new Map(Object.entries(start));
  let shown: readonly string[] = [];
  let reads = 0;
  const of: DetailsOf = {
    many: "media items",
    now: () => { reads++; return things; },
    put: (patches) => { for (const [id, patch] of patches) things.set(id, { ...things.get(id), ...patch }); },
    offer: () => {},
    show: (ids) => { shown = ids; },
  };
  return { of, things, shown: () => shown, reads: () => reads };
}

describe("detailsAct", () => {
  it("puts every old value back, also where there was none", () => {
    const { of, things, shown } = media({ a: { label: "A", rights: CC }, b: { label: "B" } });
    of.put(new Map([["a", { rights: "new" }], ["b", { rights: "new" }]]));
    const act = detailsAct(of, new Map([["a", { rights: CC }], ["b", { rights: undefined }]]))!;
    expect(act.message()).toBe("Changed the licence of 2 media items.");
    void act.undo();
    expect([things.get("a")!.rights, things.get("b")!.rights]).toEqual([CC, undefined]);
    expect(shown()).toEqual(["a", "b"]);
  });

  it("leaves what somebody changed since, and has nothing to offer when nothing of it is left", () => {
    const { of, things } = media({ a: { label: "A2" }, b: { label: "B2" } });
    const act = detailsAct(of, new Map([["a", { label: "A" }], ["b", { label: "B" }]]))!;
    of.put(new Map([["a", { label: "Mine" }]]));
    void act.undo();
    expect([things.get("a")!.label, things.get("b")!.label]).toEqual(["Mine", "B"]);
    things.delete("a");
    expect(act.message()).toBeNull();
  });

  it("names what it leaves by the title that the thing has after it, so that the person finds it", () => {
    const { of } = media({ a: { label: "From the list", summary: "List" }, b: { label: "Kept" } });
    const act = detailsAct(of, new Map([["a", { label: "IMG_001", summary: "" }]]))!;
    of.put(new Map([["a", { summary: "Mine" }]]));
    void act.undo();
    expect(act.kept!()).toBe("“IMG_001” keeps what you changed later.");
  });

  it("names the one thing by the title it had, and only the fields that are different", () => {
    const { of } = media({ a: { label: "New", rights: CC, requiredStatement: { label: "Attribution", value: "Ada" } } });
    const act = detailsAct(of, new Map([["a", { label: "Old", rights: CC, requiredStatement: undefined }]]))!;
    expect(act.message()).toBe("Changed the title and credit of “Old”.");
  });

  it("is no act when an empty field stays empty", () => {
    const { of } = media({ a: { label: "A", summary: "" } });
    expect(detailsAct(of, new Map([["a", { summary: undefined }]]))).toBeNull();
  });

  it("reads the list a fixed number of times, however many things change", () => {
    const ids = Array.from({ length: 500 }, (_, i) => `m${i}`);
    const { of, reads } = media(Object.fromEntries(ids.map((id) => [id, { rights: "new" }])));
    const act = detailsAct(of, new Map(ids.map((id) => [id, { rights: CC }])))!;
    of.put(new Map(ids.map((id) => [id, { rights: "newer" }])));
    expect(act.message()).toBeNull();
    void act.undo();
    expect(reads()).toBeLessThanOrEqual(3);
  });
});

describe("Undo of metadata goes value by value", () => {
  const of = (property: string) => (value: string) => ({ property: `dcterms:${property}`, value });
  const T = of("subject"), D = of("date"), C = of("creator"), folder = { property: "dcterms:isPartOf", label: "Folder", value: "1961" };
  /** `was` became `wrote`, then somebody made it `mine`: what is there after Undo, and what the line says then. */
  const back = (was: unknown[], wrote: unknown[], mine: unknown[]) => {
    const { of: list, things } = media({ a: { label: "Quay", metadata: wrote } });
    const act = detailsAct(list, new Map([["a", { metadata: was }]]))!;
    list.put(new Map([["a", { metadata: mine }]]));
    void act.undo();
    return [things.get("a")!.metadata, act.kept!()];
  };
  const SAID = "“Quay” keeps what you changed later.";

  it("one tag changed by hand stays, and the date and the other tags go back", () => {
    expect(back([folder, D("1960"), T("x")], [folder, D("1961"), T("a"), T("b")], [folder, D("1961"), T("a"), T("b by hand")])).toEqual([[folder, D("1960"), T("b by hand"), T("x")], SAID]);
    expect(back([folder], [folder, D("1961"), T("a"), T("b")], [folder, D("1961"), T("a"), T("mine")])).toEqual([[folder, T("mine")], SAID]);
  });

  it("a date changed by hand stays alone: the old one does not come beside it", () => {
    expect(back([D("1960"), C("A")], [D("1961"), C("B")], [D("1962"), C("B")])).toEqual([[D("1962"), C("A")], SAID]);
    expect(back([D("1960"), C("A")], [D("1961"), C("B")], [C("B")])).toEqual([[C("A")], SAID]); // it was taken away
  });

  it("what was added later stays, and nothing is said of it when all goes back", () => {
    expect(back([T("x")], [T("x"), T("a")], [T("x"), T("a"), T("later"), D("1970")])).toEqual([[T("x"), T("later"), D("1970")], null]);
    expect(back([T("a"), T("b")], [T("a")], [T("a"), T("c")])).toEqual([[T("a"), T("c"), T("b")], null]); // the act took one away
    expect(back([D("1960")], [D("1961")], [D("1961")])).toEqual([[D("1960")], null]);
  });

  // One act is offered in two lines, on the exhibit's page and on the library's.
  it("is over after its Undo, where there was no metadata before", () => {
    const { of } = media({ a: { label: "A" }, b: { label: "B" } });
    const wrote = [{ label: "Creator", value: "Ada" }, { label: "Date", value: "1931" }];
    of.put(new Map([["a", { label: "New", metadata: wrote }], ["b", { metadata: wrote }]]));
    const act = detailsAct(of, new Map([["a", { label: "A", metadata: undefined }], ["b", { metadata: undefined }]]))!;
    void act.undo();
    expect([act.message(), act.kept!()]).toEqual([null, null]);
    void act.undo(); // pressed in the other line
    expect(act.kept!()).toBeNull();
  });
  it("is over when somebody cleared all that it wrote", () => {
    const { of } = media({ a: { label: "A", metadata: [{ label: "Creator", value: "Ada" }] } });
    const act = detailsAct(of, new Map([["a", { metadata: undefined }]]))!;
    of.put(new Map([["a", { metadata: [] }]]));
    expect(act.message()).toBeNull();
  });

  it("offers nothing when each value was changed by hand", () => {
    const { of: list } = media({ a: { label: "Quay", metadata: [D("1961")] } });
    const act = detailsAct(list, new Map([["a", { metadata: [D("1960")] }]]))!;
    list.put(new Map([["a", { metadata: [D("1962")] }]]));
    expect(act.message()).toBeNull();
  });

  it("names the items that kept something, for a title too", () => {
    const { of: list } = media(Object.fromEntries(["a", "b", "c"].map((id) => [id, { label: "new", summary: "new" }])));
    const act = detailsAct(list, new Map(["a", "b", "c"].map((id) => [id, { label: id, summary: "" }])))!;
    list.put(new Map([["a", { label: "Mine" }], ["b", { label: "Ours" }]]));
    void act.undo();
    expect(act.kept!()).toBe("“Mine” and “Ours” keep what you changed later.");
  });
});

describe("a tab that can only read", () => {
  afterEach(() => setWriterGate(null));
  it("refuses the act where it is stored: nothing changes, and the caller knows it", () => {
    const { of, things } = media({ a: { label: "A" } }), offered: unknown[] = [];
    of.offer = (act) => { offered.push(act); };
    const edits = createDetailsEdits({ addEventListener() {}, document: { activeElement: null } } as unknown as Window);
    setWriterGate(() => false);
    expect(edits.many(of, new Map([["a", { label: "B" }]]))).toBe(false);
    expect([things.get("a")!.label, offered.length]).toEqual(["A", 0]);
    edits.one(of, "a", { summary: "The last words" }); // typed before the tab lost its turn: they are parked
    expect(things.get("a")!.summary).toBe("The last words");
    offered.length = 0;
    setWriterGate(() => true);
    expect(edits.many(of, new Map([["a", { label: "B" }]]))).toBe(true);
    expect([things.get("a")!.label, offered.length]).toEqual(["B", 1]);
  });
});
