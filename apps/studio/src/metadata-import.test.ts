// Catalogue-spreadsheet metadata import (Archie-3754). The four contracts named in metadata-import.ts's
// header each have a section here; the patch-shape section is the one that pins
// .claude/rules/metadata-rights-keyed-writebacks.md, and it is written to fail if a patch ever grows a key
// no column was mapped to.
import { describe, it, expect } from "vitest";
import { parseCsv } from "./csv-import.js";
import {
  METADATA_TEMPLATE_COLUMNS,
  buildMatchIndex,
  buildMetadataCsvTemplate,
  matchRow,
  identifierOffer,
  mergeMetadata,
  parseFieldTargetValue,
  planMetadataImport,
  resolveLicense,
  suggestMapping,
  suggestMatchColumn,
  tagsWithComma,
  tagSeparatorsIn,
  type ColumnMapping,
  type FieldTarget,
  type ImportObject,
  type ObjectFieldsPatch,
} from "./metadata-import.js";

// --- fixtures ---------------------------------------------------------------------------------

const obj = (over: Partial<ImportObject> & { id: string }): ImportObject => ({
  source: `/assets/${over.id}-file.jpg`,
  label: "file",
  ...over,
});

/** Three objects shaped the way Studio's importer actually leaves them (addObjectFromFile in ingest-flows.ts): the label
 *  is the user's filename minus its extension, the source is the `{id}-{safe}` storage path. */
const OBJECTS: ImportObject[] = [
  obj({ id: "o1", source: "/assets/o1-plate-01.jpg", label: "plate-01" }),
  obj({ id: "o2", source: "/assets/o2-plate-02.jpg", label: "plate-02", summary: "A second plate." }),
  obj({
    id: "o3",
    source: "https://example.org/iiif/folio-9/info.json",
    label: "folio-9",
    rights: "http://creativecommons.org/licenses/by/4.0/",
    metadata: [
      { property: "dcterms:identifier", value: "ACC-003" },
      { label: "Shelfmark", value: "MS 12" }, // a verbatim entry — no property, must never be disturbed
      { property: "dcterms:creator", value: "Unknown" },
    ],
  }),
];

const IGNORE: FieldTarget = { kind: "ignore" };
const map = (targets: FieldTarget[], matchColumn: number, matchKey: ColumnMapping["matchKey"]): ColumnMapping =>
  ({ targets, matchColumn, matchKey });

/** What `lib.patchObject` does — `{ ...o, ...fields }` (library-meta-reducers.ts:64). Applying a plan
 *  through the same shape is what makes the idempotence assertions mean anything. */
function apply(objects: ImportObject[], plan: ReturnType<typeof planMetadataImport>): ImportObject[] {
  const patches = new Map(plan.updates.map((u) => [u.objectId, u.patch]));
  return objects.map((o) => (patches.has(o.id) ? { ...o, ...patches.get(o.id)! } : o));
}

// --- matching ---------------------------------------------------------------------------------

describe("matching, by each key the curator can pick", () => {
  it("archieId matches Archie's own object id", () => {
    const idx = buildMatchIndex(OBJECTS, "archieId");
    expect(matchRow(idx, "o2")).toEqual({ kind: "one", objectId: "o2" });
    expect(matchRow(idx, "O2")).toEqual({ kind: "one", objectId: "o2" }); // case-insensitive
    expect(matchRow(idx, "o9")).toEqual({ kind: "none" });
  });

  it("filename matches the name the file had, with or without its ending, and in a path", () => {
    const idx = buildMatchIndex(OBJECTS, "filename");
    for (const cell of ["plate-01.jpg", "PLATE-01.JPG", "plate-01", "o1-plate-01.jpg", "scans/2024/plate-01.jpg", "D:\\scans\\plate-01.jpg", "plate-01.tif"])
      expect(matchRow(idx, cell), cell).toMatchObject({ kind: "one", objectId: "o1" });
  });

  it("path matches the object's source as stored, including a remote one", () => {
    const idx = buildMatchIndex(OBJECTS, "path");
    expect(matchRow(idx, "/assets/o1-plate-01.jpg")).toEqual({ kind: "one", objectId: "o1" });
    expect(matchRow(idx, "https://example.org/iiif/folio-9/info.json")).toEqual({ kind: "one", objectId: "o3" });
    expect(matchRow(idx, "plate-01")).toEqual({ kind: "none" }); // path is whole-string; it is not filename
  });

  it("identifier matches an object's existing dcterms:identifier", () => {
    const idx = buildMatchIndex(OBJECTS, "identifier");
    expect(matchRow(idx, "ACC-003")).toEqual({ kind: "one", objectId: "o3" });
    expect(matchRow(idx, "ACC-001")).toEqual({ kind: "none" }); // o1 carries no identifier yet
  });
});

describe("the file name decides, and the title does not", () => {
  /** One that came in before Archie kept the name of the file. */
  const older = (id: string, name: string, over: Partial<ImportObject> = {}) => obj({ id, source: `/assets/${id}-${name.replace(/[^a-zA-Z0-9._-]/g, "_")}`, label: name.replace(/\.[^.]+$/, ""), ...over });
  const file = (id: string, name: string, over: Partial<ImportObject> = {}) => older(id, name, { fileName: name, ...over });
  /** Which item each row of a list changes, by its new title. */
  const run = (objects: ImportObject[], ...names: string[]) => {
    const p = planMetadataImport([["file", "title"], ...names.map((n, i) => [n, `new ${i + 1}`])], map([IGNORE, { kind: "native", field: "label" }], 0, "filename"), { objects });
    return { ...Object.fromEntries(p.updates.map((u) => [u.objectId, u.patch.label])), ...(p.skipped.length > 0 ? { out: p.skipped.map((s) => s.reason) } : {}) };
  };

  for (const other of ["png", "mp4"]) it(`IMG_001.jpg is never IMG_001.${other}, whatever their titles are`, () => {
    for (const titles of [["IMG_001", "IMG_001"], ["Mine", "IMG_001"], ["IMG_001", "Mine"], ["IMG_001.png", "IMG_001.jpg"]]) {
      const two = [file("a", "IMG_001.jpg", { label: titles[0]! }), file("b", `IMG_001.${other}`, { label: titles[1]! })];
      expect(run(two, "IMG_001.jpg")).toEqual({ a: "new 1" });
      expect(run(two, `IMG_001.${other}`, "IMG_001.jpg")).toEqual({ a: "new 2", b: "new 1" });
      expect(run(two, "IMG_001")).toMatchObject({ out: [expect.stringContaining("2 items")] });
    }
  });

  it("titles that are the names of other files change nothing", () => {
    const off = [file("a", "scan 1.jpg", { label: "scan 2" }), file("b", "scan 2.jpg", { label: "scan 3.jpg" }), file("c", "scan 3.jpg", { label: "scan 1" })];
    expect(run(off, "scan 1.jpg", "scan 2.jpg", "scan 3")).toEqual({ a: "new 1", b: "new 2", c: "new 3" });
  });

  it("the same list works again after the titles changed", () => {
    for (const name of ["scan 1.jpg", "Père Noël (1).jpg", "Photo #3?.jpg", "a+b & c.jpg", "St. Mary.jpg"]) {
      let one = [file("a", name)];
      for (const cell of [name, name.replace(/\.jpg$/, ""), name.normalize("NFD"), `1970/${name}`]) {
        expect(run(one, cell), cell).toEqual({ a: "new 1" });
        one = [{ ...one[0]!, label: "An own title" }];
      }
    }
    expect(run([file("a", "Père Noël.jpg".normalize("NFD"), { label: "Own" })], "Père Noël.jpg".normalize("NFC"))).toEqual({ a: "new 1" });
  });

  const SAME_IN_STORAGE = [["Свадьба 1.jpg", "Процесс 1.jpg"], ["é1.jpg", "è1.jpg"], ["photo (1).jpg", "photo [1].jpg"], ["a b.jpg", "a_b.jpg"], ["日本.tif", "中国.tif"]] as const;
  it("a name that only storage writes the same is the name of another file", () => {
    for (const [here, other] of SAME_IN_STORAGE) for (const label of ["Own", here.replace(/\.[^.]+$/, "")]) {
      const webp = here.endsWith(".tif") ? { source: "/assets/a-__.webp" } : {};
      const one = file("a", here, { label, ...webp });
      expect(run([one], other), other).toEqual({ out: [`no item matches “${other}”`] });
      expect(run([one], other, here.normalize("NFD").toUpperCase())).toEqual({ a: "new 2", out: [`no item matches “${other}”`] });
      expect(run([one, file("b", other, { label: "Own" })], here, other)).toEqual({ a: "new 1", b: "new 2" });
    }
  });

  describe("without the exact name", () => {
    const [here, other] = SAME_IN_STORAGE[0];
    const plan = (objects: ImportObject[], names: string[], takeUnproven = false) => planMetadataImport([["file", "title"], ...names.map((n, i) => [n, `new ${i + 1}`])], { ...map([IGNORE, { kind: "native", field: "label" }], 0, "filename"), takeUnproven }, { objects });
    it("the first title says it, for this file and against another one", () => {
      expect(run([older("a", here)], here)).toEqual({ a: "new 1" });
      expect(run([older("a", here)], other)).toEqual({ out: [`no item matches “${other}”`] });
      expect(run([older("a", here), older("b", other)], other, here)).toEqual({ a: "new 2", b: "new 1" });
    });
    it("a row changes nothing by itself when the title is another one, and the person can take it", () => {
      const own = older("a", here, { label: "The wedding" });
      for (const name of [here, other]) {
        const p = plan([own], [name]);
        expect(p.updates).toEqual([]);
        expect(p.skipped).toEqual([{ row: 2, why: "unproven", reason: `“${name}” may be “The wedding”, but Archie did not keep the exact file name` }]);
        expect(p.unproven).toEqual([{ row: 2, name, says: "new 1", objectId: "a", label: "The wedding", source: own.source }]);
        const taken = plan([own], [name], true);
        expect(taken.updates.map((u) => u.patch.label)).toEqual(["new 1"]);
        expect([taken.skipped, taken.unproven]).toEqual([[], p.unproven]);
      }
    });
    it("two rows for one picture say so, and nobody can take both", () => {
      for (const take of [false, true]) {
        const p = plan([older("a", here, { label: "The wedding" })], [other, here], take);
        expect(p.updates).toEqual([]);
        expect(p.unproven).toBeUndefined();
        expect(new Set(p.skipped.map((s) => s.reason))).toEqual(new Set([`“${other}” and “${here}” can both be “The wedding”, because Archie did not keep the exact file name`]));
      }
    });
    it("a name in plain letters stays sure, and a row that is sure leaves the other out", () => {
      const own = older("a", "a b.jpg", { label: "Own" });
      expect(run([own], "a_b.jpg")).toEqual({ a: "new 1" });
      expect(run([own], "a b.jpg", "A_B.jpg")).toEqual({ a: "new 2", out: ["no item matches “a b.jpg”"] });
    });
    it("a row that says what the picture has already is no question", () => {
      expect(plan([older("a", here, { label: "new 1" })], [here])).toMatchObject({ updates: [], unchanged: 1, skipped: [] });
    });
    it("two pictures with one name in storage are unclear, and both are named", () => {
      const two = [older("a", "scan 1.jpg", { label: "The house" }), older("b", "scan_1.jpg", { label: "The door" })];
      expect(run(two, "scan 1.jpg")).toEqual({ out: ["“scan 1.jpg” can be “The house” or “The door”: Archie keeps both files under one name"] });
    });
  });

  it("two rows with other endings for one picture are named, not counted", () => {
    expect(run([file("a", "IMG_001.png")], "IMG_001.jpg", "IMG_001.gif")).toEqual({ out: Array(2).fill("“IMG_001.jpg” and “IMG_001.gif” can both be “IMG_001”") });
  });

  it("finds a file whose ending changed when it came in, and never takes it from one that has the ending", () => {
    for (const names of [["scan.tif", "photo.jpeg"], []]) {
    const tiff = older("a", "scan.webp", names[0] ? { fileName: names[0] } : {}), turned = older("b", "photo.jpg", { provenance: { originalName: "b-photo.jpeg" }, ...(names[1] ? { fileName: names[1] } : {}) });
    expect(run([tiff], "scan.tif")).toEqual({ a: "new 1" });
    expect(run([tiff, file("c", "scan.jpg")], "scan.tif", "scan.jpg")).toEqual({ a: "new 1", c: "new 2" });
    expect(run([turned, file("c", "photo.jpg")], "photo.jpeg", "photo.jpg")).toEqual({ b: "new 1", c: "new 2" });
    expect(run([turned], "photo.jpg")).toEqual({ b: "new 1" });
    }
  });

  it("without the ending only when that is clear", () => {
    const png = file("a", "IMG_001.png");
    expect(run([png], "IMG_001.jpg")).toEqual({ a: "new 1" });
    expect(run([png], "IMG_001.jpg", "IMG_001.png")).toEqual({ a: "new 2", out: ["no item matches “IMG_001.jpg”"] });
    expect(run([png], "IMG_001.mp4")).toEqual({ out: ["no item matches “IMG_001.mp4”"] }); // a film is not a photo
    expect(run([png, file("b", "IMG_001.webp")], "IMG_001.jpg")).toMatchObject({ out: [expect.stringContaining("2 items")] });
  });

  it("the title counts only for an item from the web, and only when no file has that name", () => {
    const web = obj({ id: "w", source: "https://example.org/iiif/9/info.json", label: "folio 9.jpg" });
    expect(run([web], "folio 9.jpg")).toEqual({ w: "new 1" });
    expect(run([web], "folio 9")).toEqual({ w: "new 1" });
    expect(run([web, file("a", "folio 9.jpg", { label: "Own" })], "folio 9.jpg")).toEqual({ a: "new 1" });
    expect(run([obj({ id: "w", source: "https://example.org/plate%201.jpg?x=1", label: "Own" })], "plate 1.jpg")).toEqual({ w: "new 1" });
    expect(run([file("a", "x.jpg", { label: "The harbour" })], "The harbour")).toEqual({ out: ["no item matches “The harbour”"] });
  });
});

// --- the patch shape (the rule this feature is bound by) ---------------------------------------

describe("the patch is a KEYED PARTIAL — it carries only what a column was mapped to", () => {
  const header = ["file", "Object Title", "Creator"];

  it("a patch built from title+creator carries label and metadata and NOTHING else", () => {
    const plan = planMetadataImport(
      `${header.join(",")}\nplate-01,The First Plate,A. Curator\n`,
      map([IGNORE, { kind: "native", field: "label" }, { kind: "dcterms", property: "dcterms:creator" }], 0, "filename"),
      { objects: OBJECTS },
    );
    expect(plan.updates).toHaveLength(1);
    expect(Object.keys(plan.updates[0]!.patch).sort()).toEqual(["label", "metadata"]);
  });

  it("NO mapping of any shape ever produces a key outside the fields it names", () => {
    // The exhaustive form of the rule: for every single-target mapping, the patch's key set must be
    // exactly the key that target owns. A patch that grew `rights` while only `label` was mapped — the
    // whole-RightsFields clobber metadata-rights-keyed-writebacks forbids — fails here.
    const cases: { target: FieldTarget; cell: string; keys: (keyof ObjectFieldsPatch)[] }[] = [
      { target: { kind: "native", field: "label" }, cell: "New title", keys: ["label"] },
      { target: { kind: "native", field: "summary" }, cell: "New words", keys: ["summary"] },
      { target: { kind: "native", field: "rights" }, cell: "CC BY 4.0", keys: ["rights"] },
      { target: { kind: "native", field: "credit" }, cell: "Courtesy of X", keys: ["requiredStatement"] },
      { target: { kind: "dcterms", property: "dcterms:date" }, cell: "1610", keys: ["metadata"] },
      { target: { kind: "dcterms", property: "dcterms:subject" }, cell: "Botany", keys: ["metadata"] },
    ];
    for (const c of cases) {
      const plan = planMetadataImport(
        `file,value\nplate-01,${c.cell}\n`,
        map([IGNORE, c.target], 0, "filename"),
        { objects: OBJECTS },
      );
      expect(plan.updates, `${JSON.stringify(c.target)} produced no update`).toHaveLength(1);
      expect(Object.keys(plan.updates[0]!.patch).sort(), `patch for ${JSON.stringify(c.target)}`).toEqual([...c.keys].sort());
    }
  });

  it("mapping a license never touches credit or metadata, and mapping credit never touches the license", () => {
    // o3 carries all three; a single-field import must leave the other two absent from the patch.
    const licensePlan = planMetadataImport(
      "file,rights\nfolio-9,CC0 1.0 — Public Domain Dedication\n",
      map([IGNORE, { kind: "native", field: "rights" }], 0, "filename"),
      { objects: OBJECTS },
    );
    expect(Object.keys(licensePlan.updates[0]!.patch)).toEqual(["rights"]);

    const creditPlan = planMetadataImport(
      "file,credit\nfolio-9,Courtesy of the Institute\n",
      map([IGNORE, { kind: "native", field: "credit" }], 0, "filename"),
      { objects: OBJECTS },
    );
    expect(Object.keys(creditPlan.updates[0]!.patch)).toEqual(["requiredStatement"]);
  });

  it("a credit patch preserves an object's own custom attribution label", () => {
    const custom = [obj({ id: "o1", source: "/assets/o1-plate-01.jpg", label: "plate-01", requiredStatement: { label: "Collection", value: "Old" } })];
    const plan = planMetadataImport(
      "file,credit\nplate-01,New credit\n",
      map([IGNORE, { kind: "native", field: "credit" }], 0, "filename"),
      { objects: custom },
    );
    expect(plan.updates[0]!.patch.requiredStatement).toEqual({ label: "Collection", value: "New credit" });
  });
});

// --- blank cells, and the metadata merge -------------------------------------------------------

describe("a blank cell says nothing — it never clears", () => {
  it("a mapped column with an empty cell contributes no key", () => {
    const plan = planMetadataImport(
      "file,Object Title,Creator\nplate-02,,\n",
      map([IGNORE, { kind: "native", field: "label" }, { kind: "dcterms", property: "dcterms:creator" }], 0, "filename"),
      { objects: OBJECTS },
    );
    expect(plan.updates).toHaveLength(0);
    expect(plan.unchanged).toBe(1);
    expect(plan.skipped).toHaveLength(0);
  });

  it("a row whose only effect would be collapsing a pre-existing duplicate reads as unchanged, and writes nothing", () => {
    // The one way `changes` and `patch` could disagree: mergeMetadata returns a shorter array (the
    // duplicate collapsed) while no VALUE differs. The planner must not preview an empty row or write
    // a tidy-up the sheet never asked for.
    const doubled = [obj({
      id: "o1", source: "/assets/o1-plate-01.jpg", label: "plate-01",
      metadata: [{ property: "dcterms:creator", value: "Unknown" }, { property: "dcterms:creator", value: "Unknown" }],
    })];
    const plan = planMetadataImport(
      "file,Creator\nplate-01,Unknown\n",
      map([IGNORE, { kind: "dcterms", property: "dcterms:creator" }], 0, "filename"),
      { objects: doubled },
    );
    expect(plan.updates).toEqual([]);
    expect(plan.unchanged).toBe(1);
  });

  it("a blank dcterms cell leaves the stored entry standing", () => {
    // o3 has dcterms:creator "Unknown". Blank creator + a real date must keep the creator.
    const plan = planMetadataImport(
      "file,Creator,Date\nfolio-9,,1610\n",
      map([IGNORE, { kind: "dcterms", property: "dcterms:creator" }, { kind: "dcterms", property: "dcterms:date" }], 0, "filename"),
      { objects: OBJECTS },
    );
    const metadata = plan.updates[0]!.patch.metadata!;
    expect(metadata.find((e) => e.property === "dcterms:creator")?.value).toBe("Unknown");
    expect(metadata.find((e) => e.property === "dcterms:date")?.value).toBe("1610");
  });
});

describe("mergeMetadata", () => {
  const existing = OBJECTS[2]!.metadata!;

  it("replaces a mapped property IN PLACE and leaves unmapped entries untouched, in order", () => {
    const merged = mergeMetadata(existing, [{ property: "dcterms:creator", value: "A. Curator" }])!;
    expect(merged.map((e) => e.property ?? e.label)).toEqual(["dcterms:identifier", "Shelfmark", "dcterms:creator"]);
    expect(merged[1]).toEqual({ label: "Shelfmark", value: "MS 12" }); // the verbatim entry, byte-identical
    expect(merged[2]!.value).toBe("A. Curator");
  });

  it("appends a property the object does not carry yet", () => {
    const merged = mergeMetadata(existing, [{ property: "dcterms:date", value: "1610" }])!;
    expect(merged).toHaveLength(4);
    expect(merged[3]).toEqual({ property: "dcterms:date", value: "1610" });
  });

  it("collapses REPEATS of a mapped property, so a re-import cannot accumulate", () => {
    const doubled = [
      { property: "dcterms:creator", value: "One" },
      { property: "dcterms:creator", value: "Two" },
    ];
    const merged = mergeMetadata(doubled, [{ property: "dcterms:creator", value: "Three" }])!;
    expect(merged).toEqual([{ property: "dcterms:creator", value: "Three" }]);
  });

  it("returns undefined when nothing would change, so the caller omits the key", () => {
    expect(mergeMetadata(existing, [{ property: "dcterms:creator", value: "Unknown" }])).toBeUndefined();
    expect(mergeMetadata(existing, [])).toBeUndefined();
    expect(mergeMetadata(existing, [{ property: "dcterms:creator", value: "   " }])).toBeUndefined();
  });

  it("keeps an entry's label override while replacing its value", () => {
    const labelled = [{ property: "dcterms:creator", label: "Maker", value: "Old" }];
    expect(mergeMetadata(labelled, [{ property: "dcterms:creator", value: "New" }])).toEqual([
      { property: "dcterms:creator", label: "Maker", value: "New" },
    ]);
  });
});

// --- re-import ---------------------------------------------------------------------------------

describe("re-import: same sheet + same mapping + same key is idempotent", () => {
  const csv = [
    "file,Object Title,Creator,Date,Rights",
    "plate-01,The First Plate,A. Curator,1610,CC BY 4.0",
    "plate-02,The Second Plate,B. Curator,1611,CC0 1.0 — Public Domain Dedication",
  ].join("\n");
  const mapping = map(
    [
      IGNORE,
      { kind: "native", field: "label" },
      { kind: "dcterms", property: "dcterms:creator" },
      { kind: "dcterms", property: "dcterms:date" },
      { kind: "native", field: "rights" },
    ],
    0,
    "filename",
  );

  it("the second run plans nothing and the objects are byte-identical", () => {
    const first = planMetadataImport(csv, mapping, { objects: OBJECTS });
    expect(first.updates).toHaveLength(2);
    const afterFirst = apply(OBJECTS, first);

    // The match key survives the first run: `label` was rewritten, so the SECOND run has to find the
    // object by its stored source name rather than by the label the sheet just changed.
    const second = planMetadataImport(csv, mapping, { objects: afterFirst });
    expect(second.updates).toHaveLength(0);
    expect(second.unchanged).toBe(2);
    expect(second.skipped).toEqual([]);
    expect(apply(afterFirst, second)).toEqual(afterFirst);
  });

  it("a CORRECTED sheet updates only what it corrected", () => {
    const afterFirst = apply(OBJECTS, planMetadataImport(csv, mapping, { objects: OBJECTS }));
    const fixed = csv.replace("1610", "1612");
    const third = planMetadataImport(fixed, mapping, { objects: afterFirst });
    expect(third.updates).toHaveLength(1);
    expect(third.updates[0]!.objectId).toBe("o1");
    expect(Object.keys(third.updates[0]!.patch)).toEqual(["metadata"]);
    expect(third.updates[0]!.changes).toEqual([{ field: "Date", from: "1610", to: "1612", replaces: true }]);
  });

  it("an UNMAPPED field is never touched by an import", () => {
    // o2 carries a summary; no column maps to it, so it survives verbatim.
    const afterFirst = apply(OBJECTS, planMetadataImport(csv, mapping, { objects: OBJECTS }));
    const o2 = afterFirst.find((o) => o.id === "o2")!;
    expect(o2.summary).toBe("A second plate.");
    expect(o2.requiredStatement).toBeUndefined();
  });
});

// --- per-row tolerance -------------------------------------------------------------------------

describe("a bad row is skipped and reported — never a whole-file refusal", () => {
  const mapping = map([IGNORE, { kind: "native", field: "label" }], 0, "filename");

  it("an unmatched row is skipped by line number while its neighbours import", () => {
    const plan = planMetadataImport(
      "file,Object Title\nplate-01,Good\nnot-a-plate,Orphan\nplate-02,Also good\n",
      mapping,
      { objects: OBJECTS },
    );
    expect(plan.updates.map((u) => u.objectId)).toEqual(["o1", "o2"]);
    // spreadsheet line number: the header is line 1
    expect(plan.skipped).toEqual([{ row: 3, why: "none", reason: "no item matches “not-a-plate”" }]);
  });

  it("an ambiguous row names the count instead of guessing", () => {
    const twins = [obj({ id: "a", source: "/assets/a-plate.png" }), obj({ id: "b", source: "/assets/b-plate.jpg" })];
    const plan = planMetadataImport("file,Object Title\nplate,Which one?\n", mapping, { objects: twins });
    expect(plan.updates).toHaveLength(0);
    expect(plan.skipped[0]!.reason).toContain("matches 2 items");
  });

  it("a blank match cell is a skip, not a match against the first object", () => {
    const plan = planMetadataImport("file,Object Title\n,Nameless\n", mapping, { objects: OBJECTS });
    expect(plan.updates).toHaveLength(0);
    expect(plan.skipped).toEqual([{ row: 2, why: "none", reason: "no item named in the match column" }]);
  });

  it("an unusable license skips its row and says what a usable one looks like", () => {
    const plan = planMetadataImport(
      "file,rights\nplate-01,Public domain we think\nplate-02,CC BY 4.0\n",
      map([IGNORE, { kind: "native", field: "rights" }], 0, "filename"),
      { objects: OBJECTS },
    );
    expect(plan.updates.map((u) => u.objectId)).toEqual(["o2"]);
    expect(plan.skipped[0]).toMatchObject({ row: 2 });
    expect(plan.skipped[0]!.reason).toContain("licence");
  });

  it("a name that the list has twice is never matched by itself, whichever row comes first", () => {
    const plan = planMetadataImport("file,Object Title\nplate-01,First\nplate-02,Two\nplate-01.jpg,Second\n", mapping, { objects: OBJECTS });
    expect(plan.updates.map((u) => u.patch.label)).toEqual(["Two"]);
    expect(plan.repeated).toEqual({ rows: 2, items: 1 });
    expect(plan.skipped.map((s) => s.row)).toEqual([2, 4]);
    expect(plan.skipped[0]!.reason).toContain("lines 2 and 4");
  });

  it("two rows that say the same about an item are no question", () => {
    const plan = planMetadataImport("file,Object Title\nplate-01,First\nplate-01.jpg,First\n", mapping, { objects: OBJECTS });
    expect(plan.updates.map((u) => u.patch.label)).toEqual(["First"]);
    expect(plan.repeated).toBeUndefined();
  });
});

describe("the two whole-file refusals — the cases where no row could be read either way", () => {
  it("an empty file", () => {
    expect(planMetadataImport("", map([IGNORE], 0, "filename"), { objects: OBJECTS }).refusal).toBeTruthy();
  });
  it("a match column that isn't in the sheet", () => {
    const plan = planMetadataImport("file,Title\nplate-01,x\n", map([IGNORE, { kind: "native", field: "label" }], -1, "filename"), { objects: OBJECTS });
    expect(plan.refusal).toContain("which item");
  });
  it("nothing mapped at all", () => {
    const plan = planMetadataImport("file,Title\nplate-01,x\n", map([IGNORE, IGNORE], 0, "filename"), { objects: OBJECTS });
    expect(plan.refusal).toContain("at least one column");
  });
});

// --- licenses, suggestions, copy ---------------------------------------------------------------

describe("resolveLicense", () => {
  it("takes a picker label, the canonical URI, or any https URI", () => {
    expect(resolveLicense("CC BY 4.0")).toBe("http://creativecommons.org/licenses/by/4.0/");
    expect(resolveLicense("cc by 4.0")).toBe("http://creativecommons.org/licenses/by/4.0/");
    for (const cell of ["CC0", "cc0 1.0", "CC-0"]) expect(resolveLicense(cell)).toBe("http://creativecommons.org/publicdomain/zero/1.0/");
    expect(resolveLicense("http://creativecommons.org/licenses/by/4.0/")).toBe("http://creativecommons.org/licenses/by/4.0/");
    expect(resolveLicense("https://rightsstatements.org/page/InC/1.0/")).toBe("https://rightsstatements.org/page/InC/1.0/");
  });
  it("refuses prose and blanks", () => {
    expect(resolveLicense("Public domain, we think")).toBeUndefined();
    expect(resolveLicense("")).toBeUndefined();
    expect(resolveLicense("Unspecified")).toBeUndefined(); // the "" sentinel is not a settable license
  });
});

describe("suggestMapping opens the step filled in", () => {
  it("routes an EXCLUDED dcterms label to its native twin, never to a metadata entry", () => {
    const s = suggestMapping(["Object Title", "Description", "Rights", "Credit line"]);
    expect(s).toEqual([
      { kind: "native", field: "label" },
      { kind: "native", field: "summary" },
      { kind: "native", field: "rights" },
      { kind: "native", field: "credit" },
    ]);
  });

  it("maps a vocabulary label and an import alias to their dcterms property", () => {
    expect(suggestMapping(["Creator", "Author", "Date", "Call number"])).toEqual([
      { kind: "dcterms", property: "dcterms:creator" },
      { kind: "dcterms", property: "dcterms:creator" },
      { kind: "dcterms", property: "dcterms:date" },
      { kind: "dcterms", property: "dcterms:identifier" },
    ]);
  });

  it("leaves a column it does not recognise alone", () => {
    expect(suggestMapping(["Accession Date", ""])).toEqual([{ kind: "ignore" }, { kind: "ignore" }]);
  });

  it("suggestMatchColumn finds the usual header for each key, or -1", () => {
    const header = ["archie_id", "Filename", "Accession No.", "Notes"];
    expect(suggestMatchColumn(header, "archieId")).toBe(0);
    expect(suggestMatchColumn(header, "filename")).toBe(1);
    expect(suggestMatchColumn(header, "identifier")).toBe(2);
    expect(suggestMatchColumn(header, "path")).toBe(-1);
  });
});

// --- door 2: the starter CSV -------------------------------------------------------------------

const templateMapping = (header: readonly string[]): ColumnMapping => ({
  targets: suggestMapping(header),
  matchColumn: suggestMatchColumn(header, "archieId"),
  matchKey: "archieId",
});

describe("the column with the file names can be the Identifier too", () => {
  const offers = (header: string[], ...targets: string[]) => identifierOffer(header, header.map((_, i) => parseFieldTargetValue(targets[i] ?? "")));
  it("is offered when no other column is the Identifier, and stays there when it was taken", () => {
    expect(offers(["filename", "Title"], "", "native:label")).toBe(0);
    expect(offers(["Title", "File name"], "native:label", "dcterms:identifier")).toBe(1);
  });
  it("is not offered when another column is, or the column has another use, or there is none", () => {
    expect(offers(["filename", "Number"], "", "dcterms:identifier")).toBe(-1);
    expect(offers(["filename"], "native:label")).toBe(-1);
    expect(offers(["Title"], "native:label")).toBe(-1);
  });
  it("is never taken without the person", () => expect(suggestMapping(["filename"])).toEqual([{ kind: "ignore" }]));
});

describe("the starter CSV round-trips through the planner", () => {
  it("carries Archie's ids and the objects' current values", () => {
    const csv = buildMetadataCsvTemplate(OBJECTS);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("archie_id,filename,title,description,creator,date,identifier,subject,type,rights");
    expect(lines).toHaveLength(4);
    expect(lines[3]).toContain("o3");
    expect(lines[3]).toContain("ACC-003"); // the identifier it already holds
    expect(lines[3]).toContain("Unknown"); // its creator
  });

  it("quotes a value carrying a comma", () => {
    const csv = buildMetadataCsvTemplate([obj({ id: "o1", label: "Plate, first" })]);
    expect(csv).toContain('"Plate, first"');
  });

  it("downloading it and adding it back UNCHANGED updates nothing", () => {
    const csv = buildMetadataCsvTemplate(OBJECTS);
    const header = csv.split("\n")[0]!.split(",");
    const plan = planMetadataImport(csv, templateMapping(header), { objects: OBJECTS });
    expect(plan.refusal).toBeUndefined();
    expect(plan.skipped).toEqual([]);
    expect(plan.updates).toEqual([]);
    expect(plan.unchanged).toBe(3);
  });

  it("filling a blank cell in it lands on the right object, matched by Archie id", () => {
    // Fill the `creator` column on o2's row the way a curator would — by column, not by a brittle
    // substring, so a change to the template's shape fails this loudly rather than silently no-op'ing.
    const lines = buildMetadataCsvTemplate(OBJECTS).trim().split("\n");
    const header = lines[0]!.split(",");
    const creator = header.indexOf("creator");
    expect(creator).toBeGreaterThan(-1);
    const row = lines.find((l) => l.startsWith("o2,"))!.split(",");
    expect(row[creator]).toBe(""); // the cell really was blank before we filled it
    row[creator] = "B. Curator";
    const csv = `${lines.map((l) => (l.startsWith("o2,") ? row.join(",") : l)).join("\n")}\n`;
    const plan = planMetadataImport(csv, templateMapping(header), { objects: OBJECTS });
    expect(plan.updates).toHaveLength(1);
    expect(plan.updates[0]!.objectId).toBe("o2");
    expect(plan.updates[0]!.patch.metadata).toEqual([{ property: "dcterms:creator", value: "B. Curator" }]);
  });

  describe("an item with several values of one property", () => {
    const item = obj({
      id: "o1", label: " A title, with space ", summary: "One line\r\nand another", rights: "In copyright, says the family",
      metadata: [
        ...["creator", "date", "identifier", "subject", "type"].flatMap((p) => [
          { property: `dcterms:${p}`, value: `${p} one` },
          { property: `dcterms:${p}`, label: "Our name for it", value: `<a href="https://example.org/?a=1|2;3,4" lang="de">zwei ${p}</a>` },
          { property: `dcterms:${p}`, value: `${p} one` },
        ]),
        { label: "Shelfmark", value: "MS 12" },
        { property: "dcterms:subject", value: "|ends with a stroke|" },
        { property: "dcterms:subject", value: "C:\\" },
        { property: "dcterms:subject", value: "a \\| b \\\\| c" },
        { property: "dcterms:subject", value: "" },
        { property: "dcterms:contributor", value: "Not in the list" },
        { property: "dcterms:contributor", value: "Nor this one" },
      ],
    });
    const sheet = (o: ImportObject) => parseCsv(buildMetadataCsvTemplate([o]));
    const subject = METADATA_TEMPLATE_COLUMNS.indexOf("subject");
    const withSubject = (o: ImportObject, edit: (cell: string) => string) => {
      const rows = sheet(o);
      rows[1]![subject] = edit(rows[1]![subject]!);
      return planMetadataImport(rows, templateMapping(rows[0]!), { objects: [o] });
    };
    const tagged = (...values: string[]) => obj({ id: "o1", label: "Plate", metadata: values.map((value) => ({ property: "dcterms:subject", value })) });

    it("comes back exactly as it was", () => {
      const plan = planMetadataImport(sheet(item), templateMapping(sheet(item)[0]!), { objects: [item] });
      expect(plan).toEqual({ updates: [], unchanged: 1, skipped: [] });
    });

    it("keeps all of them, exactly, when only its title is corrected", () => {
      const rows = sheet(item);
      rows[1]![2] = "A better title";
      const plan = planMetadataImport(rows, templateMapping(rows[0]!), { objects: [item] });
      expect(plan.updates.map((u) => u.patch)).toEqual([{ label: "A better title" }]);
    });

    it("has them in one cell, with a stroke between them", () => {
      expect(sheet(tagged("harbour", "boats", "rain | snow"))[1]![subject]).toBe("harbour | boats | rain \\| snow");
    });

    it("changes only the value that was changed, and each other entry stays whole", () => {
      const [u] = withSubject(item, (c) => c.replace("subject one", "corrected")).updates;
      const want = structuredClone(item.metadata!);
      want.find((e) => e.value === "subject one")!.value = "corrected";
      // Entries that are equal may change places, so the order of the values is what counts, and the label of the link.
      expect(u!.patch.metadata!.filter((e) => e.value !== "")).toEqual(want.filter((e) => e.value !== ""));
      expect(u!.changes.some((c) => c.removes)).toBe(false);
    });

    it("takes a new value at the end, beside the others", () => {
      const [u] = withSubject(tagged("harbour"), (c) => `${c}|boats`).updates;
      expect(u!.patch.metadata!.map((e) => e.value)).toEqual(["harbour", "boats"]);
      expect(u!.changes).toEqual([{ field: "Tags", from: "harbour", to: "harbour | boats", values: ["harbour", "boats"] }]);
    });

    it("says what goes, when the cell has fewer than the item: an old list had only the first", () => {
      const [u] = withSubject(tagged("harbour", "boats", "rain"), () => "harbour").updates;
      expect(u!.changes).toEqual([{ field: "Tags", from: "harbour | boats | rain", to: "harbour", removes: 2 }]);
      expect(u!.patch.metadata!.map((e) => e.value)).toEqual(["harbour"]);
    });

    it("is found by any of its identifiers, or by the whole cell", () => {
      const two = obj({ id: "o1", metadata: [{ property: "dcterms:identifier", value: "ACC-1" }, { property: "dcterms:identifier", value: "MS 7" }] });
      const index = buildMatchIndex([two], "identifier");
      for (const cell of ["ACC-1", "ms 7", "ACC-1 | MS 7"]) expect(matchRow(index, cell)).toEqual({ kind: "one", objectId: "o1" });
    });
  });

  it("two columns for one field are both kept", () => {
    const plan = planMetadataImport(
      "file,Creator,Author\nplate-01,A. Curator,B. Curator\nplate-02,Same,Same\n",
      map([IGNORE, { kind: "dcterms", property: "dcterms:creator" }, { kind: "dcterms", property: "dcterms:creator" }], 0, "filename"),
      { objects: OBJECTS },
    );
    expect(plan.updates.map((u) => u.patch.metadata!.map((e) => e.value))).toEqual([["A. Curator", "B. Curator"], ["Same"]]);
    expect(plan.updates.map((u) => u.changes.length)).toEqual([1, 1]);
  });

  it("the template's mapping points title at the NATIVE label, not at dcterms:title", () => {
    const header = METADATA_TEMPLATE_HEADER();
    const t = templateMapping(header);
    expect(t.matchKey).toBe("archieId");
    expect(t.matchColumn).toBe(0);
    expect(t.targets[2]).toEqual({ kind: "native", field: "label" });
    expect(t.targets.some((x) => x.kind === "dcterms" && x.property === "dcterms:title")).toBe(false);
  });
});

function METADATA_TEMPLATE_HEADER(): string[] {
  return buildMetadataCsvTemplate([]).trim().split(",");
}

// --- a list of the whole archive ---------------------------------------------------------------

describe("a list for many exhibits, where every folder has an IMG_001", () => {
  const PHOTOS = [1, 2].map((n) => obj({ id: `p${n}`, source: `/assets/p${n}-IMG_00${n}.jpg`, label: `IMG_00${n}` }));
  const exhibit = { title: "1961 Choir Outing", slug: "1961-choir-outing" };
  const plan = (csv: string, over: { exhibit?: typeof exhibit } = { exhibit }) => {
    const rows = parseCsv(csv), header = rows[0]!;
    return planMetadataImport(rows, { targets: suggestMapping(header), matchColumn: suggestMatchColumn(header, "filename"), matchKey: "filename" }, { objects: PHOTOS, ...over });
  };
  const LIST = (head: string, folder = (f: string) => f) => `${head},File name,Title
${folder("1922 First Communion")},IMG_001.jpg,Communion one
${folder("1922 First Communion")},IMG_002.jpg,Communion two
${folder("1961 Choir Outing")},IMG_001.jpg,Choir one
${folder("1961 Choir Outing")},IMG_002.jpg,Choir two
${folder("1979 Fair")},IMG_003.jpg,Fair three
`;
  const titles = (p: ReturnType<typeof plan>) => p.updates.map((u) => u.patch.label);

  it.each([
    ["the exhibit's title", LIST("Folder")],
    ["a path that ends in it", LIST("Path", (f) => `D:\\Scans\\${f}`)],
    ["its address", LIST("Exhibit", (f) => f.toLowerCase().replaceAll(" ", "-"))],
    ["a column with any name", LIST("Occasion")],
  ])("uses the rows of this exhibit: %s", (_, csv) => {
    const p = plan(csv);
    expect(titles(p)).toEqual(["Choir one", "Choir two"]);
    expect(p.chosen).toMatchObject({ rows: 2, others: 3 });
    expect(p.skipped.map((s) => s.why)).toEqual(["other", "other", "other"]);
    expect(p.repeated).toBeUndefined();
  });

  it("the folder can stand before the file name in the same cell", () => {
    const p = plan("File name,Title\n1922/IMG_001.jpg,Communion one\n1961 Choir Outing/IMG_001.jpg,Choir one\n");
    expect(titles(p)).toEqual(["Choir one"]);
    expect(p.chosen).toEqual({ rows: 1, others: 1, column: "File name", value: "1961 Choir Outing", first: ["1961 Choir Outing/IMG_001.jpg", "Choir one"] });
  });

  it("without a column that names it, the repeated names are left out", () => {
    for (const p of [plan(LIST("Folder"), {}), plan(LIST("Folder"), { exhibit: { title: "The coach trip", slug: "coach-trip" } })]) {
      expect(p.updates).toEqual([]);
      expect(p.repeated).toEqual({ rows: 4, items: 2 });
      expect(p.chosen).toBeUndefined();
    }
  });

  it("a name that comes once, but in the folder of another exhibit, is not for this item", () => {
    const p = plan("Folder,File name,Title\n1922,IMG_001.jpg,Communion one\n1961 Choir Outing,IMG_002.jpg,Choir two\n");
    expect(titles(p)).toEqual(["Choir two"]);
  });

  it("a word that is by chance the title takes no rows away when no name comes twice", () => {
    const p = plan("File name,Title,Type\nIMG_001.jpg,One,1961 choir outing\nIMG_002.jpg,Two,Photo\n");
    expect(titles(p)).toEqual(["One", "Two"]);
  });

  it("a row with no folder is not counted for another exhibit", () => {
    const p = plan("Folder,File name,Title\n1961 Choir Outing,IMG_001.jpg,One\n,IMG_002.jpg,Two\n");
    expect(titles(p)).toEqual(["One"]);
    expect(p.chosen).toBeUndefined();
    expect(p.skipped).toEqual([{ row: 3, why: "place", reason: "“Folder” is empty" }]);
  });
});

describe("a list that is about another exhibit, with each file name once", () => {
  const PHOTOS = [1, 2, 3].map((n) => obj({ id: `p${n}`, source: `/assets/p${n}-IMG_00${n}.jpg`, label: `IMG_00${n}` }));
  const exhibit = { title: "1961 Choir Outing", slug: "1961-choir-outing" };
  const others = [{ title: "1922 First Communion", slug: "1922-first-communion" }, { title: "The fair", slug: "1979-fair" }];
  const plan = (csv: string) => {
    const rows = parseCsv(csv), header = rows[0]!;
    return planMetadataImport(rows, { targets: suggestMapping(header), matchColumn: suggestMatchColumn(header, "filename"), matchKey: "filename" }, { objects: PHOTOS, exhibit, others });
  };
  const two = (head: string, a: string, b = a) => `${head},File name,Title\n${a},IMG_001.jpg,One\n${b},IMG_002.jpg,Two\n`;

  it.each([
    ["a folder", two("Folder", "1922 First Communion"), ["1922 First Communion"]],
    ["two folders that are not here", two("Folder", "1923 Harvest", "1924 Bell Tower"), ["1923 Harvest", "1924 Bell Tower"]],
    ["a collection", two("Collection", "Harvest"), ["Harvest"]],
    ["a path with the file", two("Path", "D:\\Scans\\1922\\IMG_001.jpg", "D:\\Scans\\1922\\IMG_002.jpg"), ["1922"]],
    ["a column with any name, when each cell is an exhibit of this library", two("Occasion", "1979-fair", "1922 first communion"), ["1979-fair", "1922 first communion"]],
    ["the folder before the file name", "File name,Title\n1922 First Communion/IMG_001.jpg,One\n1922 First Communion\\IMG_002.jpg,Two\n", ["1922 First Communion"]],
  ])("says so: %s", (_, csv, names) => {
    const p = plan(csv);
    expect(p.elsewhere).toEqual({ names });
    expect(p.updates.map((u) => u.patch.label)).toEqual(["One", "Two"]); // for the person who says that these rows are right
  });

  it.each([
    ["no such column", "File name,Title\nIMG_001.jpg,One\n"],
    ["a column that only repeats a value", two("Photographer", "Hession")],
    ["a column where one cell is by chance an exhibit", two("Keywords", "The fair", "Choir")],
    ["a path that is only the file", two("Path", "IMG_001.jpg", "./IMG_002.jpg")],
    ["a place", two("Location", "Galway")],
    ["an address on the web", "File name,Title\nhttps://example.org/scans/IMG_001.jpg,One\n"],
    ["an empty folder", two("Folder", "")],
    ["a folder with no picture of this exhibit", "Folder,File name,Title\n1922,IMG_009.jpg,Nine\n"],
  ])("says nothing: %s", (_, csv) => expect(plan(csv).elsewhere).toBeUndefined());

  it("with a row of this exhibit in the list, only that row is used, also with a Windows path and names that come once", () => {
    const p = plan("File name,Title\n1922 First Communion/IMG_001.jpg,Communion\n1961 Choir Outing\\IMG_002.jpg,Choir\nIMG_003.jpg,Three\n");
    expect(p.updates.map((u) => u.patch.label)).toEqual(["Choir"]);
    expect(p.elsewhere).toBeUndefined();
    expect(p.skipped).toEqual([{ row: 2, why: "other", reason: "“1922 First Communion/IMG_001.jpg” is not this exhibit" }, { row: 4, why: "place", reason: "“IMG_003.jpg” has no folder before it" }]);
  });

  it("an item id or an identifier is enough by itself", () => {
    const rows = parseCsv("Folder,archie_id,Title\n1922,p1,One\n");
    expect(planMetadataImport(rows, { targets: suggestMapping(rows[0]!), matchColumn: 1, matchKey: "archieId" }, { objects: PHOTOS, exhibit, others }).elsewhere).toBeUndefined();
  });
});

describe("one exhibit from a folder of folders, where each item keeps its folder", () => {
  const photo = (folder: string, n: number) => {
    const id = `${folder.replaceAll("/", "+") || "loose"}#${n}`;
    return obj({ id, source: `/assets/${id}-IMG_00${n}.jpg`, label: `IMG_00${n}`, ...(folder ? { metadata: [{ property: "dcterms:isPartOf", label: "Folder", value: folder }] } : {}) });
  };
  const exhibit = { title: "Parish Archive", slug: "parish-archive" };
  const plan = (csv: string, objects: ImportObject[]) => {
    const rows = parseCsv(csv), header = rows[0]!;
    return planMetadataImport(rows, { targets: suggestMapping(header), matchColumn: suggestMatchColumn(header, "filename"), matchKey: "filename" }, { objects, exhibit });
  };
  const got = (p: ReturnType<typeof plan>) => Object.fromEntries(p.updates.map((u) => [u.objectId, u.patch.label]));
  const ALL = [photo("1922", 1), photo("1922", 2), photo("1961 Choir", 1), photo("1961 Choir", 2)];
  const RIGHT = { "1922#1": "A", "1922#2": "B", "1961 Choir#1": "C", "1961 Choir#2": "D" };
  const LIST = (head: string, one = "1922", two = "1961 Choir", end = (_: number) => "") =>
    `${head},File name,Title\n${one}${end(1)},IMG_001.jpg,A\n${one}${end(2)},IMG_002.jpg,B\n${two}${end(1)},IMG_001.jpg,C\n${two}${end(2)},IMG_002.jpg,D\n`;

  it.each([
    ["the folder", LIST("Folder")],
    ["a column with any name", LIST("Occasion")],
    ["other capitals and signs", LIST("Folder", "1922", "1961-choir")],
    ["a path", LIST("Path", "D:\\Scans\\1922", "D:\\Scans\\1961 Choir\\")],
    ["a path with the file", LIST("Path", "Parish Archive/1922", "Parish Archive/1961 Choir", (n) => `/IMG_00${n}.jpg`)],
  ])("matches on folder and file name together: %s", (_, csv) => {
    const p = plan(csv, ALL);
    expect(got(p)).toEqual(RIGHT);
    expect(p.skipped).toEqual([]);
    expect(p.repeated).toBeUndefined();
    expect(p.chosen).toMatchObject({ rows: 4, others: 0 });
    expect(p.chosen!.value).toBeUndefined();
  });

  it("the folder can stand before the file name in the same cell", () => {
    const p = plan("File name,Title\n1922/IMG_001.jpg,A\n1961 Choir/IMG_001.jpg,C\n", ALL);
    expect(got(p)).toEqual({ "1922#1": "A", "1961 Choir#1": "C" });
  });

  it("with only some of the folders, the other rows are for no item here", () => {
    const p = plan(LIST("Folder"), ALL.slice(2));
    expect(got(p)).toEqual({ "1961 Choir#1": "C", "1961 Choir#2": "D" });
    expect(p.chosen).toEqual({ rows: 2, others: 2, column: "Folder", first: ["1961 Choir", "IMG_001.jpg", "C"] });
  });

  it("an exhibit that has the name of one folder still gets the rows of all", () => {
    const rows = parseCsv(LIST("Folder")), header = rows[0]!;
    const p = planMetadataImport(rows, { targets: suggestMapping(header), matchColumn: 1, matchKey: "filename" }, { objects: ALL, exhibit: { title: "1922", slug: "1922" } });
    expect(got(p)).toEqual(RIGHT);
  });

  it("a folder that has the name of the exhibit is for no item here, when none is without a folder", () => {
    const p = plan("Folder,File name,Title\n1922,IMG_001.jpg,A\nParish Archive,IMG_001.jpg,wrong\n", ALL);
    expect(p.skipped).toEqual([{ row: 3, why: "other", reason: "no item here is from “Parish Archive”" }]);
    expect(p.chosen).toMatchObject({ rows: 1, others: 1 });
  });

  it("when no column agrees with the folders, the repeated names are left out", () => {
    const p = plan(LIST("Folder", "Box A", "Box B"), ALL);
    expect(p.updates).toEqual([]);
    expect(p.chosen).toBeUndefined();
    expect(p.skipped).toHaveLength(4);
  });

  it("an item without a folder takes only a row without one, or a row of the exhibit itself", () => {
    const loose = [photo("1922", 1), photo("", 2), photo("", 3)];
    const p = plan("Folder,File name,Title\n1922,IMG_001.jpg,A\n1961,IMG_002.jpg,wrong\n,IMG_002.jpg,loose\nParish Archive,IMG_003.jpg,cover\n,IMG_009.jpg,nobody\n", loose);
    expect(got(p)).toEqual({ "1922#1": "A", "loose#2": "loose", "loose#3": "cover" });
    expect(p.skipped).toEqual([{ row: 3, why: "other", reason: "no item here is from “1961”" }, { row: 6, why: "place", reason: "“Folder” is empty" }]);
    expect(p.chosen).toMatchObject({ rows: 3, others: 1 });
  });

  it("a folder inside a folder fits its whole path, and its last part when only one has it", () => {
    const deep = [photo("1922/front", 1), photo("1961/front", 1), photo("1961/back", 1)];
    const p = plan("Folder,File name,Title\n1922/front,IMG_001.jpg,A\n1961\\front,IMG_001.jpg,B\nback,IMG_001.jpg,C\n", deep);
    expect(got(p)).toEqual({ "1922+front#1": "A", "1961+front#1": "B", "1961+back#1": "C" });
    const q = plan("Folder,File name,Title\nfront,IMG_001.jpg,A\nback,IMG_001.jpg,C\n", deep);
    expect(got(q)).toEqual({ "1961+back#1": "C" });
    expect(q.skipped).toEqual([{ row: 2, why: "unclear", reason: "“front” can be more than one folder" }]);
  });

  it("two folders of the list that fit one folder here are both left out, unless one is in this exhibit", () => {
    const items = [photo("front", 1), photo("back", 1)];
    const rows = (a: string) => `Folder,File name,Title\n${a}/front,IMG_001.jpg,A\n1970/front,IMG_001.jpg,B\nback,IMG_001.jpg,C\n`;
    expect(got(plan(rows("1961"), items))).toEqual({ "back#1": "C" });
    expect(got(plan(rows("Parish Archive"), items))).toEqual({ "front#1": "A", "back#1": "C" });
  });
});

describe("several tags in one cell", () => {
  const item = obj({ id: "o1", source: "/assets/o1-a.jpg", label: "a" });
  const run = (cell: string, tagSeparator?: "" | ";" | "," | ";,", head = "Keywords", objects = [item]) => {
    const rows = [["file", head], ["a", cell]];
    return planMetadataImport(rows, { targets: suggestMapping(rows[0]!), matchColumn: 0, matchKey: "filename", ...(tagSeparator !== undefined ? { tagSeparator } : {}) }, { objects });
  };
  const values = (p: ReturnType<typeof run>) => p.updates[0]?.patch.metadata?.map((m) => m.value);

  it("are split at the sign that was chosen, and the preview has them apart", () => {
    const p = run("choir outing; people; winter", ";");
    expect(values(p)).toEqual(["choir outing", "people", "winter"]);
    expect(p.updates[0]!.changes[0]!.values).toEqual(["choir outing", "people", "winter"]);
    expect(values(run("choir outing; people", ""))).toEqual(["choir outing; people"]);
  });

  it("a list can use both signs: a comma divides only a cell that has no semicolon", () => {
    expect(values(run("choir, people, winter", ";,"))).toEqual(["choir", "people", "winter"]);
    expect(values(run("Churches, Medieval; choir", ";,"))).toEqual(["Churches, Medieval", "choir"]);
    const rows = [["Tags", "Creator"], ["a; b", "Doyle, M"], ["Churches, Medieval; c", ""], ["Hession, Tom", ""], ["choir, people", ""], ["choir", ""]];
    expect(tagsWithComma(rows, suggestMapping(rows[0]!))).toEqual(["Hession, Tom", "choir, people"]);
  });

  it("the comma of another script is a comma", () => {
    expect(values(run("خط، نسخ", ","))).toEqual(["خط", "نسخ"]);
    expect(values(run("写本、紙", ";,"))).toEqual(["写本", "紙"]);
    expect(values(run("خط، نسخ", ""))).toEqual(["خط، نسخ"]);
    const rows = [["Tags"], ["خط، نسخ"]];
    expect(tagSeparatorsIn(rows, suggestMapping(rows[0]!))).toEqual({ found: [","], first: "", example: "خط، نسخ" });
  });

  it("no other field is split", () => {
    expect(values(run("Doyle, Mary; Hession, Tom", ";", "Creator"))).toEqual(["Doyle, Mary; Hession, Tom"]);
  });

  it("a tag that the item has already stays whole", () => {
    const has = { ...item, metadata: [{ property: "dcterms:subject", value: "bread; butter" }] };
    expect(run("bread; butter", ";", "Keywords", [has]).unchanged).toBe(1);
  });

  it("the sign is found in the tag columns: ; is used, a comma is only offered, and a list with | needs neither", () => {
    const of = (...cells: string[]) => tagSeparatorsIn([["Creator", "Tags"], ...cells.map((c) => ["Doyle, M; x", c])], [{ kind: "dcterms", property: "dcterms:creator" }, { kind: "dcterms", property: "dcterms:subject" }]);
    expect(of("a; b", "c")).toEqual({ found: [";"], first: ";", example: "a; b" });
    expect(of("Churches, Medieval")).toEqual({ found: [","], first: "", example: "Churches, Medieval" });
    expect(of("a, b", "a; b")).toEqual({ found: [";", ","], first: ";", example: "a; b" });
    expect(of("a; b", "c | d")).toBeNull();
    expect(of("a")).toBeNull();
  });
});

it("the everyday names of a date and of tags are recognised", () => {
  for (const name of ["Date taken", "Date_taken", "Taken", "Year", "Photo date", "Date of photograph", "When"]) {
    expect(suggestMapping([name]), name).toEqual([{ kind: "dcterms", property: "dcterms:date" }]);
  }
  expect(suggestMapping(["Date taken", "Date"]).map((t) => t.kind)).toEqual(["ignore", "dcterms"]); // one date, not two
  expect(suggestMapping(["Tags"])).toEqual([{ kind: "dcterms", property: "dcterms:subject" }]);
});

describe("the starter list has the author's own file name", () => {
  const name = (o: ImportObject) => parseCsv(buildMetadataCsvTemplate([o]))[1]![1];
  const ID = "01J8ZQ4Y7N3K5M6P8R9S0T1V2W";
  it.each<[string, ImportObject]>([
    ["IMG_001.jpg", obj({ id: ID, source: `/assets/${ID}-IMG_001.jpg`, label: "Choir one" })],
    ["IMG_001.jpg", obj({ id: "another-id", source: `/assets/${ID}-IMG_001.jpg` })],
    ["Mrs Doyle’s gate.jpg", obj({ id: ID, source: `/assets/${ID}-Mrs_Doyle_s_gate.jpg`, label: "Mrs Doyle’s gate" })],
    ["scan.JPG", { ...obj({ id: ID, source: `/assets/${ID}-scan.jpg` }), provenance: { originalName: `${ID}-scan.JPG` } }],
    ["info.json", obj({ id: ID, source: "https://example.org/iiif/9/info.json" })],
  ])("%s", (want, o) => expect(name(o)).toBe(want));
});

describe("items that were opened from a copy for visitors, where a file has the id of its item for a name (ADR-0034)", () => {
  const ID = "01J8ZQ4Y7N3K5M6P8R9S0T1V2W", OTHER = "01J8ZQ4Y7N3K5M6P8R9S0T1V2X";
  const items = [obj({ id: ID, source: `/assets/${ID}.webp`, label: "The gate" }), obj({ id: OTHER, source: `/assets/${OTHER}.r1.jpg`, label: "IMG_002.jpg" })];
  const run = (...names: string[]) => planMetadataImport([["file", "title"], ...names.map((n, i) => [n, `new ${i + 1}`])], map([IGNORE, { kind: "native", field: "label" }], 0, "filename"), { objects: items });
  it("match no name of a file, also not one that is a title, and the reason says why", () => {
    const p = run("The gate.tif", "IMG_002.jpg", "Фото.jpg");
    expect(p.updates).toEqual([]);
    expect(p.unproven).toBeUndefined();
    expect(p.skipped.map((s) => [s.why, s.reason])).toEqual(["The gate.tif", "IMG_002.jpg", "Фото.jpg"].map((n) => ["none", `no item matches “${n}”. This library was opened from a copy for visitors, and such a copy has no file names`]));
  });
  it("match the name that the starter list gives them", () => {
    const names = parseCsv(buildMetadataCsvTemplate(items)).slice(1).map((row) => row[1]!);
    expect(run(...names).updates.map((u) => u.objectId)).toEqual([ID, OTHER]);
  });
});
