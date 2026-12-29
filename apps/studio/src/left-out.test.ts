import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv-import.js";
import { leftOutCsv, leftOutLine, replacesLine } from "./left-out.js";
import { planLibraryImport } from "./library-import.js";
import { planMetadataImport, suggestMapping, suggestMatchColumn, type ImportObject } from "./metadata-import.js";

const photo = (id: string, name: string, over: Partial<ImportObject> = {}): ImportObject => ({ id, source: `/assets/${id}-${name}.jpg`, label: name, ...over });
const DATE = (value: string) => ({ property: "dcterms:date", value }), TAG = (value: string) => ({ property: "dcterms:subject", value });
const exhibits = [
  { title: "Choir", slug: "choir", objects: [photo("a", "IMG_1"), photo("b", "IMG_2", { label: "The altar", summary: "Old words", metadata: [DATE("1960"), TAG("choir")] }), photo("c", "IMG_3")] },
  { title: "Fair", slug: "fair", objects: [photo("d", "IMG_1", { label: "The door" }), photo("e", "IMG_2")] },
];
const LIST = `Folder,File name,Title,Description,Date,Tags,Rights
Choir,IMG_1.jpg,One,New,1961,choir,
Choir,IMG_2.jpg,Two,New,1961,choir | band,
Choir,IMG_3.jpg,,,,,free for all
Choir,IMG_9.jpg,x,,,,
Fete,IMG_1.jpg,x,,,,
,IMG_1.jpg,x,,,,
Fair,IMG_2.jpg,A,,,,
Fair,IMG_2.jpg,B,,,,
Fair,IMG_1.jpg,The door,,,,
Fair,IMG_1.jpg,The door,,,,
`;
const rows = parseCsv(LIST), header = rows[0]!;
const mapping = { targets: suggestMapping(header), matchColumn: suggestMatchColumn(header, "filename"), matchKey: "filename" as const };

describe("what a list leaves out", () => {
  it("every row is a change, a match or left out with its reason: in a library and in one exhibit", () => {
    const all = planLibraryImport(rows, mapping, { exhibits });
    expect([all.updates.length, all.unchanged]).toEqual([2, 1]);
    expect(all.skipped.map((s) => [s.row, s.why])).toEqual([[4, "license"], [5, "none"], [6, "other"], [7, "place"], [8, "repeated"], [9, "repeated"], [11, "same"]]);
    const one = planMetadataImport(rows, mapping, { objects: exhibits[0]!.objects, exhibit: exhibits[0]! });
    expect(one.updates.length + one.unchanged + one.skipped.length).toBe(rows.length - 1);
    expect(one.skipped.filter((s) => s.why === "other")).toHaveLength(5);
  });

  it("says one number and each reason", () => {
    const { skipped } = planLibraryImport(rows, mapping, { exhibits });
    expect(leftOutLine(skipped, "“Fete”")).toBe("Left out 7 rows: 1 names no item; 2 are in the list more than once; 1 has no folder; 1 has a licence that Archie can't publish; 1 is about another exhibit or folder: “Fete”; 1 says the same as another row.");
    expect(leftOutLine(skipped.slice(1, 2))).toBe("Left out 1 row: it names no item.");
    expect(leftOutLine([])).toBe("");
  });

  it("gives the rows back as they were, with line and reason, also under a title line", () => {
    const { skipped } = planLibraryImport(rows, mapping, { exhibits, above: 2 });
    const csv = parseCsv(leftOutCsv({ rows, above: 2, notes: [] }, skipped));
    expect(csv[0]!.slice(0, 4)).toEqual(["Line in your list", "Why Archie left it out", "Folder", "File name"]);
    expect(csv[2]).toEqual(["7", "“Choir” has no “IMG_9.jpg”", "Choir", "IMG_9.jpg", "x", "", "", "", ""]);
    expect(csv).toHaveLength(8);
  });
});

describe("what a list replaces", () => {
  it("counts words of a person, and not a title that is the file name, nor a value that stays beside new ones", () => {
    const { updates } = planLibraryImport(rows, mapping, { exhibits });
    expect(replacesLine(updates)).toBe("Replaces the title of 1 item, the description of 1 item and the date of 1 item.");
    expect(replacesLine(updates.slice(0, 1))).toBe("");
  });

  it("a cell with fewer values removes, and with others it replaces", () => {
    const tagged = [{ title: "Fair", slug: "fair", objects: [photo("t", "IMG_1", { metadata: [TAG("a"), TAG("b")] })] }];
    const change = (tags: string) => planLibraryImport([["File name", "Tags"], ["IMG_1.jpg", tags]], { targets: suggestMapping(["File name", "Tags"]), matchColumn: 0, matchKey: "filename" }, { exhibits: tagged }).updates[0]!.changes[0]!;
    expect([change("a").removes, change("a").replaces]).toEqual([1, undefined]);
    expect([change("c").removes, change("c").replaces]).toEqual([1, true]);
    expect(change("a | b | c").replaces).toBeUndefined();
  });

  it("knows the file name through storage, and that of a turned photo", () => {
    const line = (o: ImportObject) => replacesLine(planMetadataImport([["id", "Title"], [o.id, "New"]], { targets: suggestMapping(["", "Title"]), matchColumn: 0, matchKey: "archieId" }, { objects: [o] }).updates);
    expect(line({ id: "a", source: "/assets/a-P_re_No_l__1_.jpg", label: "Père Noël (1)" })).toBe("");
    expect(line({ id: "a", source: "/assets/a-x.jpg", label: "x.jpeg", provenance: { originalName: "a-x.jpeg" } })).toBe("");
    expect(line({ id: "a", source: "/assets/a-x.jpg", label: "Father Christmas" })).toBe("Replaces the title of 1 item.");
  });

  it("a tag takes the spelling in use, and the plan says so", () => {
    const some = [photo("a", "IMG_1", { metadata: [TAG("wedding")] }), photo("b", "IMG_2")];
    const p = planMetadataImport([["File name", "Tags"], ["IMG_2.jpg", "Wedding; Church"], ["IMG_1.jpg", "WEDDING"]], { targets: suggestMapping(["File name", "Tags"]), matchColumn: 0, matchKey: "filename", tagSeparator: ";" }, { objects: some });
    expect(p.updates.map((u) => u.patch.metadata)).toEqual([[TAG("wedding"), TAG("Church")]]);
    expect(p.unchanged).toBe(1);
    expect(p.respelt).toContainEqual({ from: "Wedding", to: "wedding" });
  });
});
