import { describe, it, expect } from "vitest";
import {
  parseCsv,
  planCsvImport,
  buildCsvTemplate,
  parseRegion,
  csvHeaderConforms,
  csvRoleMapping,
  csvMappingMissing,
  csvRegionPartiallyPointed,
  suggestRoleGrid,
} from "./csv-import.js";

describe("parseRegion — the x,y,w,h state machine", () => {
  it("all four blank → pending", () => {
    expect(parseRegion(["", "", "", ""])).toEqual({ kind: "pending" });
  });
  it("all four valid → a placed region", () => {
    expect(parseRegion(["10", "20", "30", "40"])).toEqual({ kind: "region", region: [10, 20, 30, 40] });
  });
  it("some-but-not-all present → error (a partial region is malformed, not omitted)", () => {
    expect(parseRegion(["10", "", "30", "40"])).toEqual({
      kind: "error",
      reason: "x, y, w, h must all be numbers, and w and h must be greater than zero.",
    });
  });
  it("non-numeric cell → error", () => {
    expect(parseRegion(["x", "20", "30", "40"]).kind).toBe("error");
  });
  it("zero or negative width/height → error", () => {
    expect(parseRegion(["0", "0", "0", "40"]).kind).toBe("error");
    expect(parseRegion(["0", "0", "30", "-1"]).kind).toBe("error");
  });
});

const CTX = {
  objects: [{ id: "o1", label: "f1r — Herbal" }, { id: "o2", label: "f18v" }, { id: "o12", label: "Kryptogramm", mediaType: "sound" }],
  readings: [{ id: "r-cipher", name: "Cipher reading" }],
  currentObjectId: "o1",
};

describe("parseCsv — RFC 4180 essentials", () => {
  it("splits fields and rows, handling CRLF and blank lines", () => {
    expect(parseCsv("a,b\r\nc,d\n\n")).toEqual([["a", "b"], ["c", "d"]]);
  });
  it("reads quoted fields with commas, newlines, and doubled quotes", () => {
    expect(parseCsv('a,"x, y"\n"line\nbreak","he said ""hi"""')).toEqual([
      ["a", "x, y"],
      ["line\nbreak", 'he said "hi"'],
    ]);
  });
  it("treats lone CR as a row break (Excel 'CSV Macintosh')", () => {
    expect(parseCsv("a,b\rc,d")).toEqual([["a", "b"], ["c", "d"]]);
  });
});

describe("planCsvImport — the dialect", () => {
  it("imports rows, resolving objects by id OR label and readings by name", () => {
    const csv = [
      "object,x,y,w,h,comment,tags,reading",
      'o1,10,20,30,40,"First note",alpha beta,',
      'f18v,1,2,3,4,"On the sonified folio",#circled,Cipher reading',
    ].join("\n");
    const plan = planCsvImport(csv, CTX);
    expect(plan.skipped).toEqual([]);
    expect(plan.notes).toEqual([
      { objectId: "o1", region: [10, 20, 30, 40], comment: "First note", tags: ["alpha", "beta"] },
      { objectId: "o2", region: [1, 2, 3, 4], comment: "On the sonified folio", tags: ["circled"], reading: "r-cipher" },
    ]);
  });
  it("a blank object cell targets the current object; column order is free (header-driven)", () => {
    const plan = planCsvImport("comment,h,w,y,x,object\nnote body,4,3,2,1,", CTX);
    expect(plan.notes).toEqual([{ objectId: "o1", region: [1, 2, 3, 4], comment: "note body", tags: [] }]);
  });
  it("skips bad rows with 1-based row numbers and reasons, never failing wholesale", () => {
    const csv = [
      "object,x,y,w,h,comment",
      "o9,1,2,3,4,unknown object",
      "o1,1,2,0,4,zero width",
      "o1,1,2,3,4,",
      "o1,5,6,7,8,good",
    ].join("\n");
    const plan = planCsvImport(csv, CTX);
    expect(plan.notes).toHaveLength(1);
    expect(plan.skipped.map((s) => s.row)).toEqual([2, 3, 4]); // spreadsheet line numbers (header = 1)
    expect(plan.skipped[0]!.reason).toMatch(/no item named/);
  });
  it("a blank coordinate cell skips — Number('') must not place a note at the origin", () => {
    const plan = planCsvImport("object,x,y,w,h,comment\no1,,10,30,40,blank x", CTX);
    expect(plan.notes).toEqual([]);
    expect(plan.skipped[0]!.reason).toMatch(/must all be numbers/);
  });
  it("rows targeting an AV object skip — regions are image-only", () => {
    const plan = planCsvImport("object,x,y,w,h,comment\nKryptogramm,1,2,3,4,no rects on sound", CTX);
    expect(plan.notes).toEqual([]);
    expect(plan.skipped[0]!.reason).toMatch(/can't take a region/);
  });
  it("an unknown reading skips the row (don't silently drop the layer)", () => {
    const plan = planCsvImport("object,x,y,w,h,comment,reading\no1,1,2,3,4,n,Hoax", CTX);
    expect(plan.notes).toEqual([]);
    expect(plan.skipped[0]!.reason).toMatch(/no reading named/);
  });
  it("a missing required column fails up front with guidance", () => {
    const plan = planCsvImport("x,y,w,h,comment\n1,2,3,4,n", CTX);
    expect(plan.notes).toEqual([]);
    expect(plan.skipped[0]!.reason).toMatch(/Missing columns.*object/);
  });
});

describe("planCsvImport — coordinate-free notes (sub-cycle B: pending → Place on image)", () => {
  it("divides the tags at the comma of each script", () => {
    expect(planCsvImport('object,comment,tags\no1,A note,"خط، نسخ, ink 写本、紙"', CTX).pending[0]!.tags).toEqual(["خط", "نسخ", "ink", "写本", "紙"]);
  });
  it("no region columns at all → every row is PENDING, carrying tags + reading", () => {
    const csv = [
      "object,comment,tags,reading",
      'o1,"A marginal gloss",hand-a alpha,',
      'f18v,"On the sonified folio",#circled,Cipher reading',
    ].join("\n");
    const plan = planCsvImport(csv, CTX);
    expect(plan.notes).toEqual([]);
    expect(plan.skipped).toEqual([]);
    expect(plan.pending).toEqual([
      { objectId: "o1", comment: "A marginal gloss", tags: ["hand-a", "alpha"] },
      { objectId: "o2", comment: "On the sonified folio", tags: ["circled"], reading: "r-cipher" },
    ]);
  });
  it("region columns present but all four cells blank → PENDING (not skipped)", () => {
    const plan = planCsvImport("object,x,y,w,h,comment\no1,,,,,needs a box", CTX);
    expect(plan.skipped).toEqual([]);
    expect(plan.pending).toEqual([{ objectId: "o1", comment: "needs a box", tags: [] }]);
  });
  it("a blank object cell on a pending row targets the current object", () => {
    const plan = planCsvImport("object,comment\n,current-object note", CTX);
    expect(plan.pending).toEqual([{ objectId: "o1", comment: "current-object note", tags: [] }]);
  });
  it("one file fans into all three buckets — placed, pending, skipped", () => {
    const csv = [
      "object,x,y,w,h,comment",
      "o1,10,20,30,40,placed",   // full region → notes
      "o2,,,,,pending",          // blank region → pending
      "o1,1,2,0,4,bad width",    // w=0 → skipped (malformed region, NOT pending)
      "o9,,,,,no such object",   // unknown object → skipped (before region)
    ].join("\n");
    const plan = planCsvImport(csv, CTX);
    expect(plan.notes).toEqual([{ objectId: "o1", region: [10, 20, 30, 40], comment: "placed", tags: [] }]);
    expect(plan.pending).toEqual([{ objectId: "o2", comment: "pending", tags: [] }]);
    expect(plan.skipped.map((s) => s.row)).toEqual([4, 5]); // bad width + unknown object
  });
  it("a partial region (some cells, not all) is still an ERROR, never pending", () => {
    const plan = planCsvImport("object,x,y,w,h,comment\no1,10,20,,,half a box", CTX);
    expect(plan.pending).toEqual([]);
    expect(plan.skipped[0]!.reason).toMatch(/must all be numbers/);
  });
  it("an AV object with no region is skipped, not staged (the box draw is image-only)", () => {
    const plan = planCsvImport("object,comment\nKryptogramm,no rects on sound", CTX);
    expect(plan.pending).toEqual([]);
    expect(plan.skipped[0]!.reason).toMatch(/can't take a region/);
  });
  it("an unknown reading skips a pending row too (region-independent validation)", () => {
    const plan = planCsvImport("object,comment,reading\no1,n,Hoax", CTX);
    expect(plan.pending).toEqual([]);
    expect(plan.skipped[0]!.reason).toMatch(/no reading named/);
  });
});

describe("buildCsvTemplate — the fillable starter", () => {
  it("round-trips through its own parser with zero skips (template is always valid)", () => {
    const plan = planCsvImport(buildCsvTemplate(CTX.objects), CTX);
    expect(plan.skipped).toEqual([]);
    expect(plan.notes).toHaveLength(1);   // the demo pixel-box row (object o1)
    expect(plan.pending).toHaveLength(2); // the two coordinate-free demo rows (o1, o2)
    expect(plan.pending.every((p) => p.objectId === "o1" || p.objectId === "o2")).toBe(true);
  });
  it("seeds rows with real image objects and excludes AV (regions are image-only)", () => {
    const csv = buildCsvTemplate(CTX.objects);
    expect(csv).toMatch(/^object,x,y,w,h,comment,tags,reading\n/);
    expect(csv).toContain("f1r — Herbal"); // first image object's label, quoted by the comma rule
    expect(csv).not.toContain("Kryptogramm"); // the sound object is never offered a region row
  });
  it("with no image objects, still returns a valid blank-object template", () => {
    const plan = planCsvImport(buildCsvTemplate([{ id: "o12", label: "Kryptogramm", mediaType: "sound" }]), { ...CTX, currentObjectId: "o1" });
    expect(plan.skipped).toEqual([]);
    expect(plan.pending).toEqual([{ objectId: "o1", comment: "Leave the object blank to use the item you're viewing", tags: [] }]);
  });
});

// --- opt-in mapping (Archie-96e6): the dialect stays zero-config, the shared mapper is the override ---

describe("routing — a conforming header skips the mapper, a nonconforming one routes through it", () => {
  it("a conforming header plans DIRECTLY — no mapping, the zero-config path untouched", () => {
    const csv = "object,comment\no1,zero config";
    expect(csvHeaderConforms(parseCsv(csv)[0]!)).toBe(true);
    const plan = planCsvImport(csv, CTX);
    expect(plan.pending).toEqual([{ objectId: "o1", comment: "zero config", tags: [] }]);
    expect(plan.skipped).toEqual([]);
  });
  it("a nonconforming header is routed by csvHeaderConforms and planned only via the mapper's mapping", () => {
    const csv = "media,note text\no1,mapped note";
    expect(csvHeaderConforms(parseCsv(csv)[0]!)).toBe(false);
    expect(planCsvImport(csv, CTX).skipped[0]!.reason).toMatch(/Missing columns/); // direct planning refuses
    const plan = planCsvImport(csv, CTX, csvRoleMapping(["object", "comment"]));
    expect(plan.pending).toEqual([{ objectId: "o1", comment: "mapped note", tags: [] }]);
    expect(plan.skipped).toEqual([]);
  });
  it("a mapped column wins over a header that carries the same role name", () => {
    const plan = planCsvImport("comment,note,object\nwrong,right,o1", CTX, csvRoleMapping(["", "comment", "object"]));
    expect(plan.pending).toEqual([{ objectId: "o1", comment: "right", tags: [] }]);
  });
  it("a full mapping places regions from a header with no dialect names", () => {
    // The header uses NONE of the dialect names; only the mapper's mapping can read this sheet.
    const csv = "item,left,top,width,height,text\no1,1,2,3,4,boxed via mapper";
    const plan = planCsvImport(csv, CTX, csvRoleMapping(["object", "x", "y", "w", "h", "comment"]));
    expect(plan.notes).toEqual([{ objectId: "o1", region: [1, 2, 3, 4], comment: "boxed via mapper", tags: [] }]);
    expect(plan.skipped).toEqual([]);
  });
  it("a PARTIAL mapping only overrides what it points at — dialect names still resolve by name", () => {
    const csv = "id,comment,x,y,w,h\no1,named comment,5,6,7,8";
    const plan = planCsvImport(csv, CTX, csvRoleMapping(["object"]));
    expect(plan.notes).toEqual([{ objectId: "o1", region: [5, 6, 7, 8], comment: "named comment", tags: [] }]);
  });
  it("a mapping that leaves object/comment unpointed refuses with mapper guidance, not header guidance", () => {
    const plan = planCsvImport("a,b\n1,2", CTX, { x: 0, y: 1 });
    expect(plan.skipped[0]!.reason).toMatch(/Missing columns: object, comment/);
    expect(plan.skipped[0]!.reason).toMatch(/column mapper/);
  });
  it("without a mapping the refusal keeps its original header-first wording (characterization)", () => {
    const plan = planCsvImport("a,b\n1,2", CTX);
    expect(plan.skipped[0]!.reason).toBe(
      "Missing columns: object, comment. The first row must be a header like: object,comment (x,y,w,h optional)",
    );
  });
});

describe("csvHeaderConforms / csvRoleMapping — the routing gate and the mapper's output", () => {
  it("conformance matches the planner's own normalization (case + surrounding whitespace)", () => {
    expect(csvHeaderConforms([" Object ", "COMMENT"])).toBe(true);
    expect(csvHeaderConforms(["Object"])).toBe(false);
    expect(csvHeaderConforms([])).toBe(false);
  });
  it("csvRoleMapping: first column mapped to a role wins; unknown or blank grid values are ignored", () => {
    expect(csvRoleMapping(["comment", "", "object", "comment"])).toEqual({ comment: 0, object: 2 });
    expect(csvRoleMapping(["banana", "object"])).toEqual({ object: 1 });
    expect(csvRoleMapping([" Object "])).toEqual({ object: 0 });
    expect(csvRoleMapping([])).toEqual({});
  });
});

describe("the mapping dialog's prefill and gate (Archie-96e6 door wiring)", () => {
  it("suggestRoleGrid prefills Archie's own names — first occurrence wins", () => {
    expect(suggestRoleGrid(["COMMENT", "plate", "tags", "w"])).toEqual(["comment", "", "tags", "w"]);
    expect(suggestRoleGrid(["comment", "comment"])).toEqual(["comment", ""]); // a role is claimed once
    expect(suggestRoleGrid(["banana", ""])).toEqual(["", ""]);               // unknown names stay unmapped
  });
  it("csvMappingMissing: a required role is satisfied by the grid OR by its dialect name", () => {
    expect(csvMappingMissing(["comment", "who"], ["", "object"])).toEqual([]); // object via grid, comment by name
    expect(csvMappingMissing(["who", "text"], ["", "comment"])).toEqual(["object"]);
    expect(csvMappingMissing(["who", "text"], ["", ""])).toEqual(["object", "comment"]);
  });
  it("optional roles are never 'missing' — a coordinate-free sheet needs only object and comment", () => {
    expect(csvMappingMissing(["who", "note"], ["object", "comment"])).toEqual([]);
  });
  it("csvRegionPartiallyPointed — regions are all-or-nothing across grid and name", () => {
    expect(csvRegionPartiallyPointed(["who", "x", "text"], ["object", "x", "comment"])).toBe(true); // only x
    expect(csvRegionPartiallyPointed(["who", "note"], ["object", "comment"])).toBe(false);          // none
    expect(csvRegionPartiallyPointed(["x", "y", "w", "h", "c"], ["", "", "", "", "comment"])).toBe(false); // all four by name
    expect(csvRegionPartiallyPointed(["x", "y", "w", "note"], ["", "", "", "comment"])).toBe(true);  // w by name, h missing
  });
});

describe("suggestRoleGrid with the everyday names of the columns", () => {
  it("finds a column by the name that the menu shows, in any case", () => {
    expect(suggestRoleGrid(["MEDIA ITEM", "note text", "Region X", "region width", "Tags"])).toEqual(["object", "comment", "x", "w", "tags"]);
    expect(suggestRoleGrid([" Item ", "Note"])).toEqual(["object", "comment"]);
  });
  it("gives a role to one column: the one with Archie's own name for it, else the first", () => {
    expect(suggestRoleGrid(["Note", "comment", "Item", "Image"])).toEqual(["", "comment", "object", ""]);
  });
});
