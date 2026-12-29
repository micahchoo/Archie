import { describe, it, expect } from "vitest";
import type { W3CAnnotation } from "@render/core";
import { buildSearchIndex, filterResults, locateNotes } from "./search-index.js";
import { flattenNotes } from "../note-tree.js";

/** Minimal published-shape annotation: a commenting body + optional tag bodies. */
function note(id: string, comment: string, tags: string[] = []): W3CAnnotation {
  return {
    id,
    type: "Annotation",
    target: "canvas#xywh=0,0,10,10",
    body: [
      { type: "TextualBody", value: comment, purpose: "commenting" },
      ...tags.map((t) => ({ type: "TextualBody", value: t, purpose: "tagging" })),
    ],
  } as W3CAnnotation;
}

describe("buildSearchIndex", () => {
  const annotations = [
    note("n1", "the hidden door"),
    note("n2", "an unrelated note", ["cipher"]),
    note("n3", "## Heading [link](http://example.com/path)"),
  ];
  const index = buildSearchIndex(annotations);

  it("finds a note by its body prose", () => {
    const hits = filterResults(index, "door", []).map((r) => r.id);
    expect(hits).toContain("n1");
  });

  it("finds a note by its tag", () => {
    const hits = filterResults(index, "cipher", []).map((r) => r.id);
    expect(hits).toContain("n2");
  });

  it("indexes stripped markdown prose, not the markup", () => {
    expect(filterResults(index, "Heading", []).map((r) => r.id)).toContain("n3");
    expect(filterResults(index, "link", []).map((r) => r.id)).toContain("n3");
  });

  it("does NOT index the stripped-out URL", () => {
    expect(filterResults(index, "http", []).map((r) => r.id)).not.toContain("n3");
    expect(filterResults(index, "example", []).map((r) => r.id)).not.toContain("n3");
  });
});

describe("filterResults", () => {
  // Two objects' worth of notes, including one that would live only in a non-active reading.
  const flat = flattenNotes({
    annotationsByObject: {
      objA: [
        note("n1", "the cipher manuscript", ["cipher", "script"]),
        note("n2", "a botanical drawing", ["botany"]),
      ],
    },
    readingAnnotationsByObject: {
      objA: { skeptic: [note("n3", "a forgery argument about the cipher", ["forgery"])] },
    },
  });
  const index = buildSearchIndex(flat);

  it("no query + no tags returns the whole index", () => {
    expect(filterResults(index, "", []).map((d) => d.id).sort()).toEqual(["n1", "n2", "n3"]);
  });

  it("tags OR each other (two tags → union)", () => {
    const ids = filterResults(index, "", ["botany", "forgery"]).map((d) => d.id).sort();
    expect(ids).toEqual(["n2", "n3"]); // union of the two single-tag sets, not their (empty) intersection
  });

  it("a text query ANDs the tag union (narrows it)", () => {
    // tag union {cipher, forgery} = {n1, n3}; query "forgery" narrows it to just n3
    const ids = filterResults(index, "forgery", ["cipher", "forgery"]).map((d) => d.id);
    expect(ids).toEqual(["n3"]);
  });

  it("a query alone (no tags) searches the whole union, including reading-only notes", () => {
    expect(filterResults(index, "cipher", []).map((d) => d.id).sort()).toEqual(["n1", "n3"]);
  });
});

describe("the order of what is found", () => {
  const index = buildSearchIndex([note("apart", "The horse was called Captain"), note("other", "A horse"), note("phrase", "Horse captain of the fair")]);
  it("puts the phrase itself first, and leaves out a note with only one of the words", () => {
    expect(filterResults(index, "horse captain", []).map((d) => d.id)).toEqual(["phrase", "apart"]);
    expect(filterResults(index, '"horse captain"', []).map((d) => d.id)).toEqual(["phrase"]);
  });
});

describe("locateNotes (V106 — where a hit lives)", () => {
  const data = {
    annotationsByObject: {
      objA: [note("n1", "on the first folio")],
      objB: [note("n2", "on the second folio")],
    },
    readingAnnotationsByObject: {
      objB: { skeptic: [note("n3", "a reading-only note on the second folio")] },
    },
  };
  const objects = [
    { id: "objA", label: "f1r — Herbal" },
    { id: "objB", label: "f85v — Rosettes" },
  ];

  it("names the object a note lives on, by its authored label", () => {
    const at = locateNotes(data, objects);
    expect(at.get("n1")?.objectLabel).toBe("f1r — Herbal");
    expect(at.get("n2")?.objectLabel).toBe("f85v — Rosettes");
  });

  it("locates a note that lives ONLY in a non-active reading", () => {
    // The finder indexes every reading (flattenNotes); a locus that stopped at the base page
    // would leave exactly those hits unplaced — the ones hardest to find by browsing.
    const at = locateNotes(data, objects);
    expect(at.get("n3")).toMatchObject({ objectLabel: "f85v — Rosettes" });
  });

  it("names the section too, when one section activates that object", () => {
    const at = locateNotes(data, objects, [
      { id: "s1", title: "Opening", objectId: "objA" },
      { id: "s2", title: "The foldout", objectId: "objB" },
    ]);
    expect(at.get("n1")).toMatchObject({ sectionTitle: "Opening" });
    expect(at.get("n2")).toMatchObject({ sectionTitle: "The foldout" });
  });

  it("reports NO section when the spine revisits one object across several", () => {
    // A note is anchored to an object; a section only activates one. With two sections on objA,
    // no section owns n1 — naming either would be a confident lie about where the reader lands.
    const at = locateNotes(data, objects, [
      { id: "s1", title: "Opening", objectId: "objA" },
      { id: "s2", title: "Returning to it", objectId: "objA" },
    ]);
    expect(at.get("n1")?.objectLabel).toBe("f1r — Herbal"); // the object name still stands
    expect(at.get("n1")?.sectionTitle).toBeUndefined();
  });

  it("omits a note entirely when its object has no known label", () => {
    // Rendering the raw object id would put a ULID where a place name belongs. An absent locus row
    // is the honest degrade — the overlay draws nothing rather than something unreadable.
    const at = locateNotes(data, [{ id: "objA", label: "f1r — Herbal" }]);
    expect(at.has("n1")).toBe(true);
    expect(at.has("n2")).toBe(false);
  });

  it("attributes a note carried in BOTH base and a reading overlay once, to the base", () => {
    const at = locateNotes(
      {
        annotationsByObject: { objA: [note("dup", "authored on A")] },
        readingAnnotationsByObject: { objB: { skeptic: [note("dup", "overlay copy")] } },
      },
      objects,
    );
    // Same first-wins order as flattenNotes, so the indexed doc and its locus agree.
    expect(at.get("dup")?.objectLabel).toBe("f1r — Herbal");
  });
});

it("finds a note by its own words with those of its item and its exhibit, after the notes that have all of them", () => {
  const note = (id: string, value: string) => ({ id, type: "Annotation", body: { type: "TextualBody", value }, target: "x" }) as unknown as W3CAnnotation;
  const index = buildSearchIndex([note("n1", "The harbour"), note("n2", "Harbour, as on scan0007"), note("n3", "An oven")], () => "scan0007 Box 050");
  const ids = (query: string) => filterResults(index, query, []).map((d) => d.id);
  expect(ids("scan0007 harbour")).toEqual(["n2", "n1"]);
  expect(ids("Box 050 harbour")).toEqual(["n1", "n2"]);
  expect(ids("Box 050 scan0007")).toEqual([]);
});
