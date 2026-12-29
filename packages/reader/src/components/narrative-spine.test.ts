// @vitest-environment happy-dom
//
// The narrative's sections, mounted: how a section is labelled, and where the choice to hide it is kept.
// Its scrolling needs layout and stays in e2e/narrative-coupling.spec.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asObjectId, type AObject, type Section } from "@render/core";
import NarrativeReader from "./NarrativeReader.svelte";
import { all, click, hide, one, show } from "./mounted.js";
import { sessionFor } from "./session-for.js";

vi.mock("svelte", () => vi.importActual("../../node_modules/svelte/src/index-client.js"));
vi.mock("@render/svelte/ReadCanvas.svelte", () => ({ default: () => ({}) }));

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(hide);

const object = (id: string, label: string): AObject => ({ id: asObjectId(id), label, source: `${id}.jpg` });
const section = (id: string, title: string, objectId: string): Section => ({ id, title, objectId: asObjectId(objectId), prose: "" });

const narrative = () => show(NarrativeReader, {
  slug: "x",
  objects: [object("o1", "f1r — Herbal"), object("o2", "The foldout")],
  sections: [section("s1", "Herbal", "o1"), section("s2", "Astronomy", "o2")],
  session: sessionFor({ o1: [], o2: [] }),
});

describe("a section's label", () => {
  it("names the object beside the title, unless the object's name already says the title", () => {
    narrative();
    expect(all(".sections li").map((li) => li.querySelector(".item")?.textContent ?? null)).toEqual([null, "The foldout"]);
  });
});

describe("the way from section to section", () => {
  it("tells which section came, because the button that keeps the focus names the one after it", () => {
    narrative();
    const told = one('.told[role="status"]');
    expect(told.textContent).toBe("");
    click('[aria-label="Next section: Astronomy"]');
    expect(told.textContent).toBe("Section 2 of 2: Astronomy");
    click('[aria-label="Previous section: Herbal"]');
    expect(told.textContent).toBe("Section 1 of 2: Herbal");
  });
});

describe("hiding the panel", () => {
  const KEY = "archie.panelHidden.v1:x";

  it("lasts for the visit: it is kept in sessionStorage only", () => {
    narrative();
    click('[aria-label="Hide narrative"]');
    expect(one(".panel").classList).toContain("collapsed");
    expect(sessionStorage.getItem(KEY)).toBe("1");
    expect(Object.keys(localStorage).filter((k) => /collapsed/i.test(k))).toEqual([]);
  });

  it("a value an older visit left in localStorage does not hide it", () => {
    localStorage.setItem(KEY, "1");
    narrative();
    expect(one(".panel").classList).not.toContain("collapsed");
  });
});
