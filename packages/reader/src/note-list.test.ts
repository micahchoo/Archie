import { describe, expect, it } from "vitest";
import type { W3CAnnotation } from "@render/core";
import { noteGroups, noteInReading, opensTogether, recordingGroups } from "./note-list.js";

const note = (id: string, place: string | null, reading?: string): W3CAnnotation => ({
  id, type: "Annotation", motivation: "commenting", body: [],
  target: place === null ? "canvas" : { source: "canvas", selector: { type: place.startsWith("<") ? "SvgSelector" : "FragmentSelector", value: place } },
  ...(reading ? { "archie:reading": reading } : {}),
} as W3CAnnotation);
const box = (x: number, y: number, w: number, h: number) => `xywh=pixel:${x},${y},${w},${h}`;

describe("the note that takes an open note's place when the reading changes", () => {
  const general = note("g", box(100, 100, 200, 100));
  const elsewhere = note("far", box(900, 900, 50, 50));
  const cipher = note("c", box(103, 101, 198, 99), "cipher");

  it("is what the chosen reading says about the same place, drawn by another hand or as another shape", () => {
    expect(noteInReading(general, [elsewhere, general, cipher], "cipher")?.id).toBe("c");
    expect(noteInReading(note("h", box(100, 100, 200, 100), "hoax"), [general, cipher], "cipher")?.id).toBe("c");
    const outline = note("o", '<svg><polygon points="100,100 300,100 300,200 100,200"/></svg>', "cipher");
    expect(noteInReading(general, [general, outline], "cipher")?.id).toBe("o");
    expect(noteInReading(cipher, [elsewhere, general], null)?.id).toBe("g");
  });

  it("is a note on the whole image for a note on the whole image", () => {
    expect(noteInReading(note("w", null), [note("w", null), cipher, note("cw", null, "cipher")], "cipher")?.id).toBe("cw");
    expect(noteInReading(note("w", null), [note("w", null), cipher], "cipher")?.id).toBe("w");
  });

  it("is the same note when the reading says nothing about that place, and a general note stays in view", () => {
    expect(noteInReading(elsewhere, [elsewhere, general, cipher], "cipher")?.id).toBe("far");
    expect(noteInReading(cipher, [general, cipher], "cipher")?.id).toBe("c");
  });

  it("is none when the note leaves with its reading, and a place that only overlaps is another place", () => {
    const half = note("half", box(200, 100, 200, 100), "hoax");
    expect(noteInReading(cipher, [elsewhere, half], "hoax")).toBeUndefined();
    expect(noteInReading(note("p", "xywh=percent:1,1,5,5", "cipher"), [note("q", "xywh=percent:80,80,5,5", "hoax")], "hoax")).toBeUndefined();
  });
});

describe("two readings that are compared", () => {
  const readings = [{ id: "cipher", name: "Cipher" }, { id: "hoax", name: "Hoax" }];
  const ids = (groups: ReturnType<typeof noteGroups>) => groups.map((g) => [g.name, g.start, g.notes.map((n) => n.id)]);

  it("come first where both speak about one place, and open there together", () => {
    const groups = noteGroups([
      note("g", null), note("c1", box(0, 0, 9, 9), "cipher"), note("c2", box(50, 50, 20, 20), "cipher"),
      note("h1", box(90, 0, 9, 9), "hoax"), note("h2", box(50, 50, 20, 20), "hoax"), note("h3", box(50, 50, 20, 20), "hoax"),
    ], readings, ["cipher", "hoax"]);
    expect(ids(groups)).toEqual([["Both readings, on the same place", 0, ["c2", "h2"]], ["Cipher", 2, ["c1"]], ["Hoax", 3, ["h1", "h3"]], ["General notes", 5, ["g"]]]);
    expect(opensTogether(groups).map((notes) => notes.map((n) => n.id))).toEqual([["c2", "h2"], ["c1"], ["h1"], ["h3"], ["g"]]);
  });

  it("do the same on the moments of a recording", () => {
    const groups = recordingGroups([note("h", "t=10,20", "hoax"), note("late", "t=30,40", "cipher"), note("c", "t=10,20.5", "cipher")], readings, ["cipher", "hoax"]);
    expect(ids(groups)).toEqual([["Both readings, on the same place", 0, ["c", "h"]], ["Cipher", 2, ["late"]]]);
  });
});

describe("the notes of a recording", () => {
  it("are what is about all of it, then the rest in the order they are heard", () => {
    const groups = recordingGroups([note("late", "t=20,30"), note("all", null), note("early", "t=5,8")]);
    expect(groups.map((g) => [g.name, g.start, g.notes.map((n) => n.id)])).toEqual([
      ["About the whole recording", 0, ["all"]], ["In the recording", 1, ["early", "late"]],
    ]);
    expect(recordingGroups([note("one", "t=1,2")])[0]!.name).toBeUndefined();
  });
});
