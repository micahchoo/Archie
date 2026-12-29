import { describe, expect, it } from "vitest";
import { itemKey, libraryItemDetails, together } from "./library-items.js";
import { createDetailsEdits, type DetailsPatches } from "./details-edits.js";
import { patchExhibitsIn, patchItemsIn, patchObjectsIn } from "./library-meta-reducers.js";
import type { LibraryMeta } from "./store.js";
import type { Act } from "./undo-line.svelte.js";

const library = () => {
  const item = (id: string, label: string) => ({ id, source: `/assets/${id}.jpg`, label });
  let meta = { exhibits: [
    { id: "e1", slug: "one", title: "One", objects: [item("o1", "IMG_1"), item("o2", "IMG_2")] },
    { id: "e2", slug: "two", title: "Two", objects: [item("o1", "IMG_1")] },
    { id: "e3", slug: "example", title: "Example", objects: [item("o1", "IMG_1")] },
  ] } as unknown as LibraryMeta;
  const acts: Act[] = [], shown: string[][] = [], writes: string[] = [];
  const of = libraryItemDetails({
    exhibits: () => meta.exhibits.filter((e) => e.slug !== "example"),
    patchItems: (bySlug) => { writes.push([...bySlug.keys()].join()); meta = patchItemsIn(meta, bySlug, "now"); },
    offer: (act) => void acts.push(act),
    show: (keys) => void shown.push([...keys]),
  });
  const edits = createDetailsEdits({ addEventListener() {} } as unknown as Window);
  return { act: (patches: DetailsPatches, said: string) => { edits.many(of, patches, said); return acts.at(-1); }, labels: () => meta.exhibits.map((e) => e.objects.map((o) => o.label)), rename: (slug: string, id: string, label: string) => { meta = patchObjectsIn(meta, slug, new Map([[id, { label }]])); }, shown, writes };
};

describe("one act on items of many exhibits", () => {
  it("changes each item in its own exhibit, though two have the same id, and one Undo takes all back", () => {
    const lib = library();
    const act = lib.act(new Map([[itemKey("one", "o1"), { label: "A" }], [itemKey("one", "o2"), { label: "B" }], [itemKey("two", "o1"), { label: "C" }]]), "Updated 3 items in 2 exhibits.")!;
    expect(lib.labels()).toEqual([["A", "B"], ["C"], ["IMG_1"]]);
    expect(lib.writes).toEqual(["one,two"]); // all in one write, however many exhibits
    expect(act.message()).toBe("Updated 3 items in 2 exhibits.");
    void act.undo();
    expect(lib.labels()).toEqual([["IMG_1", "IMG_2"], ["IMG_1"], ["IMG_1"]]);
    expect(lib.shown).toEqual([["one/o1", "one/o2", "two/o1"]]);
  });
  it("Undo leaves what was changed since", () => {
    const lib = library();
    const act = lib.act(new Map([[itemKey("one", "o1"), { label: "A" }], [itemKey("two", "o1"), { label: "C" }]]), "x")!;
    lib.rename("two", "o1", "Mine");
    void act.undo();
    expect(lib.labels()).toEqual([["IMG_1", "IMG_2"], ["Mine"], ["IMG_1"]]);
  });
});

it("exhibits and items in one act: one Undo takes both back, and leaves what was changed since", () => {
  let meta = { exhibits: [{ id: "e1", slug: "one", title: "One", objects: [{ id: "o1", source: "", label: "A" }, { id: "o2", source: "", label: "B" }] }] } as unknown as LibraryMeta;
  const acts: Act[] = [], shown: string[][] = [];
  const items = libraryItemDetails({ exhibits: () => meta.exhibits, patchItems: (bySlug) => { meta = patchItemsIn(meta, bySlug, "now"); }, offer: () => { throw new Error("one line, that of the exhibits"); }, show: () => {} });
  const exhibits = {
    many: "exhibits", now: () => new Map(meta.exhibits.map((e) => [e.id as string, e])), offer: (act: Act) => void acts.push(act), show: (ids: readonly string[]) => void shown.push([...ids]),
    put: (patches: DetailsPatches) => { meta = patchExhibitsIn(meta, new Map([...patches].map(([, patch]) => ["one", patch]))); },
  };
  const rights = () => [meta.exhibits[0]!.rights, ...meta.exhibits[0]!.objects.map((o) => o.rights)];
  const { of, patches } = together([exhibits, new Map([["e1", { rights: "by" }]])], [items, new Map([["one/o1", { rights: "by" }], ["one/o2", { rights: "by" }]])]);
  createDetailsEdits({ addEventListener() {} } as unknown as Window).many(of, patches, "Both.");
  expect([rights(), acts.map((a) => a.message())]).toEqual([["by", "by", "by"], ["Both."]]);
  meta = patchObjectsIn(meta, "one", new Map([["o2", { rights: "mine" }]]));
  void acts[0]!.undo();
  expect(rights()).toEqual([undefined, undefined, "mine"]);
  expect([shown, acts[0]!.kept!()]).toEqual([[["e1"]], "“B” keeps what you changed later."]);
});
