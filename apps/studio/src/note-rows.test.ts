import { describe, expect, it } from "vitest";
import type { AnnotationRecord } from "@render/core";
import type { ObjectMeta } from "./store.js";
import { listedRows, noteRows, sizeOf } from "./note-rows.js";

const canvas = (id: string) => `https://x.test/e/canvas/${id}`;
const photo = { id: "photo", label: "Photo", source: "p.jpg", width: 1000, height: 500 } as ObjectMeta;
const tape = { id: "tape", label: "Tape", source: "t.mp3", mediaType: "sound" } as ObjectMeta;
const note = (id: string, on: string, text: string, { at, tags = [], reading }: { at?: string; tags?: string[]; reading?: string } = {}) => ({
  logicalId: id, rev: id, version: 1, parent: null, modifiedAt: "", lastEditor: "a", deleted: false, reading,
  target: at ? { type: "SpecificResource", source: canvas(on), selector: { type: "FragmentSelector", value: at } } : canvas(on),
  body: [{ type: "TextualBody", value: text, purpose: "commenting" }, ...tags.map((value) => ({ type: "TextualBody", value, purpose: "tagging" }))],
}) as unknown as AnnotationRecord;

// Ids go up with the time at which a note was made.
const notes = [
  note("01", "tape", "The end", { at: "t=60,70" }),
  note("02", "photo", "The **boat** at Àgua", { at: "xywh=pixel:10,20,100,50", tags: ["harbour"], reading: "memory" }),
  note("03", "tape", "The start", { at: "t=5,9" }),
  note("04", "tape", "All of it"),
  note("05", "gone", "On an item that was removed"),
  note("06", "photo", ""),
];
const rows = noteRows(notes, [photo, tape], canvas);
const look = { search: "", reading: "", itemId: "", order: "item" as const };
const ids = (more: Partial<Parameters<typeof listedRows>[1]>) => listedRows(rows, { ...look, ...more }).map((r) => r.id);

describe("the list of all notes", () => {
  it("has whole items, regions and moments, and no note of an item that is gone", () => {
    expect(rows.map((r) => [r.id, r.object.label, r.text, r.place])).toEqual([
      ["02", "Photo", "The boat at Àgua", null],
      ["06", "Photo", "", null],
      ["04", "Tape", "All of it", "Whole recording"],
      ["03", "Tape", "The start", "0:05–0:09"],
      ["01", "Tape", "The end", "1:00–1:10"],
    ]);
  });
  it("puts the newest first, or follows the order of the items", () => {
    expect(ids({ order: "newest" })).toEqual(["06", "04", "03", "02", "01"]);
    expect(ids({})).toEqual(["02", "06", "04", "03", "01"]);
  });
  it("finds text and tags, whatever the case and the accents", () => {
    expect(ids({ search: " BOAT at agua" })).toEqual(["02"]);
    expect(ids({ search: "agua boat" })).toEqual(["02"]);
    expect(ids({ search: '"agua boat"' })).toEqual([]);
    expect(ids({ search: "#harb" })).toEqual(["02"]);
    expect(ids({ search: "**" })).toEqual([]);
  });
  it("filters by reading and by item, together with the search", () => {
    expect(ids({ reading: "memory" })).toEqual(["02"]);
    expect(ids({ reading: "base", itemId: "photo" })).toEqual(["06"]);
    expect(ids({ itemId: "tape", search: "the" })).toEqual(["03", "01"]);
  });
});

describe("the size that a picture is measured in", () => {
  it("measures a map by its world, and gives up when the thumbnail shows only a part of it", () => {
    const map = (minZoom?: number) => ({ tileSource: { kind: "xyz", template: "", maxZoom: 2, ...(minZoom ? { minZoom } : {}) } }) as unknown as ObjectMeta;
    expect(sizeOf(map())).toEqual({ width: 1024, height: 1024 });
    expect(sizeOf(map(3))).toBeNull();
    expect(sizeOf(tape)).toBeNull();
  });
});
