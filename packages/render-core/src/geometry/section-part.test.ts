// A section shows a part of an item. Studio once stored the outline of the note that the section was made from, and that
// was shown as the whole picture. Such sections are in libraries and on sites, so each reader of them makes it a box.
import { describe, expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import type { Library, Section } from "../model/model.js";
import { fsJsonSource, readExhibitTree } from "../publish/read.js";
import { publishLibrary } from "../publish/site.js";
import { asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import { shownPart, readyForParts } from "./section-part.js";
import { turnFragment } from "./turn.js";

const OUTLINE = '<svg><polygon points="10,20 110,20 60,70.5" /></svg>', BOX = "xywh=10,20,100,50.5";
const CIRCLE = '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="60" r="10"/></svg>';

const library = (starts: (string | undefined)[]): Library => ({
  id: asLibraryId("L"), title: "Lib",
  exhibits: [{ id: asExhibitId("e"), slug: "ex", title: "Ex", objects: [{ id: asObjectId("o"), source: "https://pictures.test/a.jpg", label: "A", width: 400, height: 300 }],
    sections: starts.map((start, i): Section => ({ id: `s${i}`, title: `S${i}`, objectId: "o", ...(start ? { start } : {}) })) }],
});

describe("the part of an item that a section shows", () => {
  it("is what was stored, when that is a fragment", () => {
    for (const start of ["xywh=1,2,3,4", "xywh=percent:1,2,3,4", "t=3,5&xywh=percent:1,2,3,4", undefined]) expect(shownPart(start)).toBe(start);
  });

  it("is the box round an outline", () => expect(shownPart(OUTLINE)).toBe(BOX));

  it("has a size also for a line and a point", async () => {
    const line = '<svg><path d="M 10 20 L 90 20" /></svg>', point = '<svg><circle cx="50" cy="60" r="0"/></svg>';
    await readyForParts([line, point]);
    expect(shownPart(line)).toBe("xywh=10,20,80,1");
    expect(shownPart(point)).toBe("xywh=50,60,1,1");
  });

  it("is each form that a program can write, when its reader is there", async () => {
    await readyForParts([CIRCLE]);
    expect(shownPart(CIRCLE)).toBe("xywh=40,50,20,20");
  });

  it("is the whole item when nothing can be read", () => expect(shownPart("<svg></svg>")).toBeUndefined());

  it("is a box in what is published, also in the smaller picture of a public copy", async () => {
    for (const [scale, want] of [[1, [BOX, "xywh=40,50,20,20", undefined]], [0.5, ["xywh=5,10,50,25", "xywh=20,25,10,10", undefined]]] as const) {
      const fs = new MemoryFilesystem();
      await publishLibrary(fs, library([OUTLINE, CIRCLE, undefined]), () => [], { baseUrl: "https://site.test/", presentOnly: true, scaleSelectors: () => ({ sx: scale, sy: scale }) });
      const manifest = await fsJsonSource(fs).get<{ structures: { start: { id: string } }[] }>("ex/manifest.json");
      expect(manifest.structures.map((r) => r.start.id.split("#")[1])).toEqual(want);
    }
  });

  it("is a box in the reader for a site that has an outline", async () => {
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, library(["xywh=1,2,3,4", "xywh=5,6,7,8"]), () => [], { baseUrl: "https://site.test/" });
    const src = fsJsonSource(fs), old = JSON.parse(JSON.stringify(await src.get("ex/manifest.json")).replaceAll("xywh=1,2,3,4", CIRCLE.replaceAll('"', '\\"')).replaceAll("xywh=5,6,7,8", OUTLINE.replaceAll('"', '\\"'))) as never;
    const tree = await readExhibitTree({ ...src, get: async (path: string) => (path === "ex/manifest.json" ? old : src.get(path)), getOptional: (path: string) => src.getOptional(path) } as never, "ex");
    expect(tree.sections.map((s) => s.start)).toEqual(["xywh=40,50,20,20", BOX]);
  });

  it("turns with the picture", () => {
    expect(turnFragment(OUTLINE, 400, 300, 1)).toEqual({ value: "xywh=229.5,10,50.5,100" });
    expect(turnFragment("<svg></svg>", 400, 300, 1).unscalable).toBeDefined();
  });
});
