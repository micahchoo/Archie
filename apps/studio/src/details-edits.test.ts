import { describe, expect, it } from "vitest";
import { detailsAct, type DetailsOf, type DetailsPatch } from "./details-edits.js";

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
    expect(act.message()).toBe("Changed the license of 2 media items.");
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
