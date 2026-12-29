// Phase 4 — in-exhibit nav step/position math (filmstrip jump, ←/→ stepping, position indicators).
import { describe, it, expect } from "vitest";
import { stepObjectId, positionLabel, foundItems } from "./exhibit-nav.js";

const objs = [{ id: "o1" }, { id: "o2" }, { id: "o3" }];

describe("stepObjectId — ±1 over siblings, no wrap", () => {
  it("steps forward and back between neighbours", () => {
    expect(stepObjectId(objs, "o1", 1)).toBe("o2");
    expect(stepObjectId(objs, "o2", 1)).toBe("o3");
    expect(stepObjectId(objs, "o2", -1)).toBe("o1");
  });

  it("returns null at the ends (no wrap-around)", () => {
    expect(stepObjectId(objs, "o1", -1)).toBeNull();
    expect(stepObjectId(objs, "o3", 1)).toBeNull();
  });

  it("returns null when there is no current object (grid overview) or an unknown id", () => {
    expect(stepObjectId(objs, null, 1)).toBeNull();
    expect(stepObjectId(objs, "nope", 1)).toBeNull();
  });
});

describe("foundItems — what a grid's search shows, and what Previous and Next go through", () => {
  const many = Array.from({ length: 25 }, (_, i) => ({ id: `o${i}`, label: `Harbour ${i}` }));
  it("keeps the matches in the exhibit's order", () => {
    expect(foundItems(many, "HARBOUR 1").map((o) => o.id)).toEqual(["o1", ...Array.from({ length: 10 }, (_, i) => `o${10 + i}`)]);
  });
  it("finds an item by its description and its details too", () => {
    const dated = many.map((o) => (o.id === "o7" ? { ...o, summary: "The old quay", metadata: [{ property: "dcterms:date", value: "3 May 1887" }] } : o));
    const credited = many.map((o, i) => (i === 4 ? { ...o, requiredStatement: { label: "Credit", value: "Tollmar" } } : o));
    expect(foundItems(credited, "tollmar").map((o) => o.id)).toEqual(["o4"]);
    expect(foundItems(dated, "1887").map((o) => o.id)).toEqual(["o7"]);
    expect(foundItems(dated, "harbour quay").map((o) => o.id)).toEqual(["o7"]);
  });
  it("is every item without a search, and in an exhibit too small to have one", () => {
    expect(foundItems(many, " ")).toBe(many);
    expect(foundItems(many.slice(0, 24), "Harbour 1")).toHaveLength(24);
  });
});

describe("positionLabel — 1-based 'Unit N of M'", () => {
  it("formats objects and sections", () => {
    expect(positionLabel(13, 32, "Object")).toBe("Object 14 of 32");
    expect(positionLabel(2, 7, "Section")).toBe("Section 3 of 7");
  });
});
