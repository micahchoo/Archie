import { describe, it, expect } from "vitest";
import {
  serializePlace, parsePlace, resolvePlace, librarySnapshot,
  LIBRARY, type Place, followAddress, wordsForPlace,
} from "./place.js";

const overview = (slug: string): Place => ({ kind: "overview", slug });
const narrative = (slug: string, sectionId?: string): Place => ({ kind: "narrative", slug, ...(sectionId ? { sectionId } : {}) });
const editor = (slug: string, objectId: string): Place => ({ kind: "editor", slug, objectId });

describe("serialize ↔ parse round trips", () => {
  const cases: Place[] = [
    LIBRARY,
    overview("voynich"),
    editor("voynich", "o1"),
    editor("voynich-rosettes", "p-abc123"),
    narrative("voynich"),
    narrative("voynich", "s-1"),
    { kind: "notes", slug: "voynich" },
    { kind: "about", slug: "voynich" },
  ];
  it("round-trips every place kind", () => {
    for (const p of cases) expect(parsePlace(serializePlace(p)), JSON.stringify(p)).toEqual(p);
  });

  it("serializes each kind to the archie-viewer cite-ladder grammar (ADR-0021 rungs)", () => {
    expect(serializePlace(LIBRARY)).toBe("#/");
    expect(serializePlace(overview("voynich"))).toBe("#/voynich"); // Exhibit rung
    expect(serializePlace(editor("voynich", "o1"))).toBe("#/voynich/o/o1"); // Object rung
    expect(serializePlace(narrative("voynich"))).toBe("#/voynich/narrative");
    expect(serializePlace({ kind: "notes", slug: "voynich" })).toBe("#/voynich/notes");
    expect(serializePlace({ kind: "about", slug: "voynich" })).toBe("#/voynich/about");
    expect(serializePlace(narrative("voynich", "s2"))).toBe("#/voynich/s/s2"); // Section rung
  });

  it("percent-encodes/decodes segments with reserved characters", () => {
    const p = editor("a b/c", "o?1");
    const url = serializePlace(p);
    expect(url).not.toContain(" ");
    expect(parsePlace(url)).toEqual(p);
  });
});

describe("parsePlace tolerance", () => {
  it("treats empty / bare-hash as the library (a bare URL is Library Home, ADR-0024 #5)", () => {
    expect(parsePlace("")).toEqual(LIBRARY);
    expect(parsePlace("#")).toEqual(LIBRARY);
    expect(parsePlace("#/")).toEqual(LIBRARY);
    expect(parsePlace("/")).toEqual(LIBRARY);
  });
  it("accepts a bare fragment without the leading #", () => {
    expect(parsePlace("/voynich")).toEqual(overview("voynich"));
    expect(parsePlace("voynich/o/o1")).toEqual(editor("voynich", "o1"));
  });
  it("degrades a deeper viewer rung UP to the exhibit overview (Studio does not address a note)", () => {
    expect(parsePlace("#/voynich/a/n5")).toEqual(overview("voynich")); // Note rung → overview
    expect(parsePlace("#/voynich/o1")).toEqual(overview("voynich")); // 2-seg, no /o/ → overview
  });
  it("ignores extra segments past the object id", () => {
    expect(parsePlace("#/voynich/o/o1/xywh")).toEqual(editor("voynich", "o1"));
  });
  it("drops empty segments from doubled slashes", () => {
    expect(parsePlace("#//voynich")).toEqual(overview("voynich")); // leading double slash
    expect(parsePlace("#/voynich//o//o1")).toEqual(editor("voynich", "o1")); // internal empties collapse
    expect(parsePlace("#///")).toEqual(LIBRARY); // nothing but slashes → library
  });
  it("does not throw on a malformed percent-escape", () => {
    expect(() => parsePlace("#/%E0%A4%A")).not.toThrow();
  });
});

describe("resolvePlace degrades to the nearest surviving ancestor (ADR-0024 #4)", () => {
  const lib = librarySnapshot([
    { slug: "voynich", objects: [{ id: "o1" }, { id: "o2" }], sections: [{ id: "s1" }] },
    { slug: "bidar", objects: [] },
  ]);

  it("an unknown section falls back to the narrative, or to the exhibit when it has none", () => {
    const missing = (slug: string) => ({ kind: "section", slug, sectionId: "gone" });
    expect(resolvePlace(narrative("voynich", "s1"), lib)).toEqual({ place: narrative("voynich", "s1"), missing: null, degraded: false });
    expect(resolvePlace(narrative("voynich", "gone"), lib)).toEqual({ place: narrative("voynich"), missing: missing("voynich"), degraded: true });
    expect(resolvePlace(narrative("bidar", "gone"), lib)).toEqual({ place: overview("bidar"), missing: missing("bidar"), degraded: true });
  });
  it("the narrative of an exhibit without sections is a place: it is where the first one is written", () => {
    expect(resolvePlace(narrative("bidar"), lib)).toEqual({ place: narrative("bidar"), missing: null, degraded: false });
  });
  it("the notes and the facts of any exhibit are places, also when it is empty", () => {
    for (const kind of ["notes", "about"] as const) {
      expect(resolvePlace({ kind, slug: "bidar" }, lib)).toEqual({ place: { kind, slug: "bidar" }, missing: null, degraded: false });
      expect(resolvePlace({ kind, slug: "gone" }, lib).place).toEqual(LIBRARY);
    }
  });
  it("passes the library through unchanged", () => {
    expect(resolvePlace(LIBRARY, lib)).toEqual({ place: LIBRARY, missing: null, degraded: false });
  });
  it("keeps a live overview / editor", () => {
    expect(resolvePlace(overview("voynich"), lib).degraded).toBe(false);
    expect(resolvePlace(editor("voynich", "o1"), lib).degraded).toBe(false);
  });
  it("missing exhibit → library, naming the exhibit", () => {
    const r = resolvePlace(overview("gone"), lib);
    expect(r).toEqual({ place: LIBRARY, missing: { kind: "exhibit", slug: "gone" }, degraded: true });
  });
  it("missing object (exhibit survives) → that exhibit's overview, naming the object", () => {
    const r = resolvePlace(editor("voynich", "o9"), lib);
    expect(r).toEqual({
      place: overview("voynich"),
      missing: { kind: "object", slug: "voynich", objectId: "o9" },
      degraded: true,
    });
  });
  it("editor of a live-but-empty exhibit → its overview (a 0-object overview is valid, ADR-0024 #2)", () => {
    const r = resolvePlace(editor("bidar", "o1"), lib);
    expect(r.place).toEqual(overview("bidar"));
    expect(r.degraded).toBe(true);
  });
  it("editor whose exhibit is gone → library, naming the exhibit (not the object)", () => {
    const r = resolvePlace(editor("gone", "o1"), lib);
    expect(r.place).toEqual(LIBRARY);
    expect(r.missing).toEqual({ kind: "exhibit", slug: "gone" });
  });
});

it("says a place in words, and nothing for one that is gone", () => {
  const exhibits = [{ slug: "harvest", title: "Harvest", objects: [{ id: "o1", label: "Barn" }] }];
  expect(wordsForPlace(overview("harvest"), exhibits)).toBe("Harvest, Items");
  expect(wordsForPlace(editor("harvest", "o1"), exhibits)).toBe("Harvest, Barn");
  for (const gone of [LIBRARY, overview("gone"), editor("harvest", "o9")]) expect(wordsForPlace(gone, exhibits)).toBeNull();
});

describe("following the address at the end of a move", () => {
  const lib = librarySnapshot([{ slug: "voynich", objects: [{ id: "o1" }], sections: [{ id: "s1" }] }]);
  /** As applyPlace in App.svelte. `takes`: does the browser take the corrected address? */
  async function follow(first: string, { takes = true, goes = [] as string[], fails = false } = {}) {
    let hash = first, shown: string | null = null, rounds = 0;
    const done = followAddress(() => hash, async (place) => {
      if (++rounds > 20) throw new Error("it does not end");
      shown = serializePlace(resolvePlace(place, lib).place);
      if (takes) hash = shown;
      await Promise.resolve();
      if (fails) throw new Error("the exhibit did not load");
      hash = goes.shift() ?? hash;
    }, () => shown);
    return { ended: await done.then(() => true, (e: Error) => e.message), rounds, shown };
  }
  const ODD = ["", "#", "#/", "#/gone", "#/gone/o/x", "#/voynich", "#/voynich/", "#//voynich//o//o1/", "#/voynich/o/gone", "#/voynich/o/o1/more", "#/voynich/o", "#/voynich/s/gone", "#/voynich/a/n1", "#/voynich/unknown", "#/%E0%A4%A", "#/voynich?x=1", "#/v%6Fynich"];

  it("reads an address once, whatever is wrong with it, also when the browser refuses the corrected one", async () => {
    for (const takes of [true, false]) for (const address of ODD) expect(await follow(address, { takes }), `${address} ${takes}`).toMatchObject({ ended: true, rounds: 1 });
  });
  it("reads it again for each time that somebody goes elsewhere, and ends on the last page", async () => {
    for (const takes of [true, false]) expect(await follow("#/gone", { takes, goes: ["#/voynich/about", "#/voynich/o/gone", "#/voynich/notes"] })).toEqual({ ended: true, rounds: 4, shown: "#/voynich/notes" });
  });
  it("ends when a page cannot be shown", async () => {
    expect(await follow("#/voynich", { fails: true })).toMatchObject({ ended: "the exhibit did not load", rounds: 1 });
  });
});
