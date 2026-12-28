import { describe, expect, it } from "vitest";
import type { AObject, W3CAnnotation } from "@render/core";
import { foundRows, noteRows, pictureOf } from "./note-page.js";

const note = (id: string, text: string, fragment?: string, tags: string[] = [], reading?: string) => ({
  type: "Annotation", id: `https://x.test/annotations/${id}/v1`, motivation: "commenting",
  body: [{ type: "TextualBody", purpose: "commenting", value: text }, ...tags.map((value) => ({ type: "TextualBody", purpose: "tagging", value }))],
  target: fragment ? { source: "c", selector: { type: "FragmentSelector", conformsTo: "http://www.w3.org/TR/media-frags/", value: fragment } } : { source: "c" },
  ...(reading ? { "archie:reading": reading } : {}),
}) as unknown as W3CAnnotation;
const objects = [{ id: "b", label: "Sound", mediaType: "sound" }, { id: "a", label: "Page", mediaType: "image" }] as unknown as AObject[];
const late = note("LATE", "Later", "t=60,70"), early = note("EARLY", "**Früh** in the day", "t=5,6");
const leaf = note("LEAF", "A leaf", "xywh=pixel:10,20,30,40", ["Botany"]);
const data = { annotationsByObject: { a: [leaf], b: [late, early] }, readingAnnotationsByObject: { a: { r1: [leaf, note("ROOT", "A root")] } } };

describe("the rows of the Notes page", () => {
  const rows = noteRows(data, objects);
  it("follow the items, a recording's by time, and list each note once", () => {
    expect(rows.map((r) => r.text)).toEqual(["Früh in the day", "Later", "A leaf", "A root"]);
    expect(rows[0]!.time).toBe("0:05");
    expect(rows[2]!.box).toEqual({ x: 10, y: 20, w: 30, h: 40 });
  });
  it("are found by text without accents, and by tag", () => {
    expect(foundRows(rows, "fruh", "").map((r) => r.text)).toEqual(["Früh in the day"]);
    expect(foundRows(rows, "#botany", "").map((r) => r.text)).toEqual(["A leaf"]);
    expect(foundRows(rows, "", "no-such-reading")).toEqual([]);
  });
});

describe("pictureOf", () => {
  it("shows the part with the note, and never what is outside the picture", () => {
    const { image, mark } = pictureOf({ x: 0, y: 0, w: 100, h: 100 }, 1000, 1000, 4 / 3);
    expect(image.x).toBeCloseTo(0);
    expect(image.w).toBeCloseTo(1 / 0.22);
    expect(mark.x).toBeCloseTo(0);
    expect(mark.w).toBeCloseTo(100 / 220);
  });
});
