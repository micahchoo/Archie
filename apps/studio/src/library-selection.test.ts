// Phase 2 — LibraryHome exhibit multi-select. The selection GRAMMAR is exercised by
// overview-selection.test.ts (imported here, not re-tested); this file covers only what library-selection
// adds: the selectable-in-view derivation (display order + template exclusion), plus the bar's helper
// predicates.
import { describe, it, expect } from "vitest";
import {
  selectableSlugs,
  allSelected,
  reconcileSelection,
  applyClick,
  selectAll,
  pickAcross,
  selectAcross,
} from "./library-selection.js";

type Ex = { slug: string };
const ex = (...slugs: string[]): Ex[] => slugs.map((slug) => ({ slug }));
// Examples/templates in these fixtures: any slug starting with "ex-".
const isTemplate = (slug: string) => slug.startsWith("ex-");

describe("selectableSlugs — display order + template exclusion", () => {
  it("returns the shown slugs in display order, dropping templates", () => {
    const shown = ex("a", "ex-voynich", "b", "ex-beowulf", "c");
    expect(selectableSlugs(shown, isTemplate)).toEqual(["a", "b", "c"]);
  });

  it("an all-template view is not selectable at all", () => {
    expect(selectableSlugs(ex("ex-a", "ex-b"), isTemplate)).toEqual([]);
  });

  it("feeds the shared reducers: select-all over the selectable list excludes templates", () => {
    const shown = ex("a", "ex-t", "b");
    const s = selectAll(selectableSlugs(shown, isTemplate));
    expect([...s.selection]).toEqual(["a", "b"]);
    expect(s.anchor).toBe("b"); // last selectable, so a following shift-click ranges from there
  });

  it("feeds the shared reducers: a shift-range over the selectable list can never pick a template", () => {
    const shown = ex("a", "ex-t", "b", "c");
    const selectable = selectableSlugs(shown, isTemplate); // ["a","b","c"] — template gone from the order
    const r = applyClick({ selection: new Set(["a"]), anchor: "a" }, "c", { meta: false, shift: true }, selectable);
    expect([...r.selection]).toEqual(["a", "b", "c"]);
  });
});

describe("allSelected — Select-all disabled state", () => {
  const selectable = ["a", "b", "c"];
  it("true only when every selectable slug is selected", () => {
    expect(allSelected(new Set(["a", "b", "c"]), selectable)).toBe(true);
    expect(allSelected(new Set(["a", "b", "c", "extra"]), selectable)).toBe(true); // extras off-view don't matter
    expect(allSelected(new Set(["a", "b"]), selectable)).toBe(false);
  });
  it("empty selectable set is false (nothing to have selected)", () => {
    expect(allSelected(new Set(), [])).toBe(false);
    expect(allSelected(new Set(["a"]), [])).toBe(false);
  });
});

describe("reconcileSelection — one source of truth after a removal", () => {
  it("drops removed slugs from the selection AND clears a now-dangling anchor, reporting a change", () => {
    const r = reconcileSelection({ selection: new Set(["a", "gone"]), anchor: "gone" }, ["a", "b"]);
    expect(r.state.selection).toEqual(new Set(["a"]));
    expect(r.state.anchor).toBeNull(); // anchor's exhibit is gone → dropped, so no phantom shift-range origin
    expect(r.selectionChanged).toBe(true);
  });

  it("keeps a still-live anchor", () => {
    const r = reconcileSelection({ selection: new Set(["a", "gone"]), anchor: "a" }, ["a", "b"]);
    expect(r.state.selection).toEqual(new Set(["a"]));
    expect(r.state.anchor).toBe("a");
  });

  it("reports NO change when nothing was removed (the reactive write-back must not self-trigger)", () => {
    const state = { selection: new Set(["a", "b"]), anchor: "b" };
    const r = reconcileSelection(state, ["a", "b", "c"]);
    expect(r.selectionChanged).toBe(false);
    expect(r.state.selection).toEqual(new Set(["a", "b"]));
    expect(r.state.anchor).toBe("b");
  });

  it("is pure — inputs untouched", () => {
    const sel = new Set(["a", "gone"]);
    const r = reconcileSelection({ selection: sel, anchor: "gone" }, ["a"]);
    expect(sel).toEqual(new Set(["a", "gone"]));
    expect(r.state.selection).not.toBe(sel);
  });
});

describe("items that stay chosen while the search changes", () => {
  const plain = { meta: false, shift: false }, shift = { meta: false, shift: true };
  const at = (...ids: string[]) => ({ selection: new Set(ids), anchor: ids.at(-1) ?? null });
  it("a press adds one or takes it away, and leaves those that the search hides", () => {
    expect([...pickAcross(at("x", "a"), "b", plain, ["a", "b"]).selection]).toEqual(["x", "a", "b"]);
    expect([...pickAcross(at("x", "a"), "a", plain, ["a", "b"]).selection]).toEqual(["x"]);
  });
  it("Shift takes the row between, and leaves those that the search hides", () => {
    expect([...pickAcross(at("x", "a"), "c", shift, ["a", "b", "c"]).selection]).toEqual(["x", "a", "b", "c"]);
  });
  it("Shift takes none away that is on the screen", () => {
    expect([...pickAcross(at("a", "c"), "d", shift, ["a", "b", "c", "d"]).selection]).toEqual(["a", "c", "d"]);
  });
  it("Shift after a new search has no first one to count from, so it adds one", () => {
    expect([...pickAcross(at("x"), "c", shift, ["a", "b", "c"]).selection]).toEqual(["x", "c"]);
  });
  it("Select all adds what is on the screen", () => {
    expect([...selectAcross(at("x"), ["a", "b"]).selection]).toEqual(["x", "a", "b"]);
  });
});
