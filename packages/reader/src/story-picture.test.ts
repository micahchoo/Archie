import { describe, expect, it } from "vitest";
import { storyPicture } from "./story-picture.js";
import type { AObject } from "@render/core";

const plain = { id: "o1", source: "https://site.test/a.jpg", thumbnail: "https://site.test/thumb/a.jpg", label: "Wheel", width: 4000, height: 2000 } as unknown as AObject;
const all = () => true;

describe("the picture of a section on paper", () => {
  it("is the part that the section shows, with the room around it that the screen gives", () => {
    const p = storyPicture(plain, "xywh=pixel:1000,500,1000,500", 240, all)!;
    expect(p.shape).toBeCloseTo(2, 5);
    // 1150 px of 4000 are in the frame, and the part begins at 925.
    expect(p.small!.url).toBe("https://site.test/thumb/a.jpg");
    expect(p.small!.at.w).toBeCloseTo(4000 / 1150, 5);
    expect(p.small!.at.x).toBeCloseTo(-925 / 1150, 5);
    expect(p.sharp).toEqual([{ url: "https://site.test/a.jpg", at: p.small!.at }]);
  });
  it("is the whole picture when the section names no part, or when nobody knows its size; it stops at the edge", () => {
    expect(storyPicture(plain, undefined, 240, all)).toMatchObject({ shape: 2, small: { at: { x: 0, y: 0, w: 1, h: 1 } } });
    expect(storyPicture({ ...plain, width: undefined, height: undefined } as AObject, "xywh=1,1,5,5", 240, all)).toMatchObject({ shape: undefined, sharp: [{ url: "https://site.test/a.jpg" }] });
    const corner = storyPicture(plain, "xywh=percent:0,0,50,50", 240, all)!;
    expect(corner.small!.at.x).toBeCloseTo(0, 5);
    expect(corner.small!.at.w).toBeCloseTo(4000 / 2150, 5);
  });
  it("asks an image service only for the part, not larger than a sheet needs", () => {
    const p = storyPicture({ ...plain, source: "https://iiif.test/x", thumbnail: undefined } as AObject, "xywh=1000,500,2000,1000", 240, all)!;
    expect(p.sharp).toEqual([{ url: "https://iiif.test/x/850,425,2300,1150/1200,/0/default.jpg", at: { x: 0, y: 0, w: 1, h: 1 } }]);
    expect(p.small!.url).toBe("https://iiif.test/x/full/240,/0/default.jpg");
    const near = storyPicture({ ...plain, source: "https://iiif.test/x", thumbnail: undefined } as AObject, "xywh=1000,500,200,100", 240, all)!;
    expect(near.sharp[0]!.url).toMatch(/\/985,\d+,230,\d+\/230,\/0\/default\.jpg$/); // no larger than it is
  });
  it("takes from a large picture only the tiles of the part", () => {
    const big = { ...plain, width: 16000, height: 8000, tileSource: { kind: "dzi", width: 16000, height: 8000, tileSize: 254, overlap: 1, format: "image/jpeg", filesPath: "https://site.test/a_files" } } as AObject;
    for (const start of [undefined, "xywh=8000,4000,300,200", "xywh=0,0,8000,4000"]) {
      const { sharp } = storyPicture(big, start, 240, all)!;
      expect(sharp.length).toBeGreaterThan(0);
      expect(sharp.length).toBeLessThan(40);
      // They cover the frame, without a gap.
      expect(Math.min(...sharp.map((t) => t.at.x))).toBeLessThan(0.001);
      expect(Math.max(...sharp.map((t) => t.at.x + t.at.w))).toBeGreaterThan(0.999);
      expect(Math.max(...sharp.map((t) => t.at.y + t.at.h))).toBeGreaterThan(0.999);
      expect(sharp[0]!.url).toMatch(/^https:\/\/site\.test\/a_files\/\d+\/\d+_\d+\.jpg$/);
    }
  });
  it("prints the small copy alone when the picture is very large and has no tiles", () => {
    const heavy = { ...plain, width: 8000, height: 5000 } as AObject;
    expect(storyPicture(heavy, undefined, 240, all)!.sharp).toEqual([]);
    expect(storyPicture({ ...heavy, thumbnail: undefined } as AObject, undefined, 240, all)!.sharp).toHaveLength(1);
  });
  it("is nothing for a recording and a map, and asks no address that the reader may not", () => {
    expect(storyPicture({ ...plain, mediaType: "sound" } as AObject, undefined, 240, all)).toBeNull();
    expect(storyPicture({ ...plain, tileSource: { kind: "xyz", template: "https://t/{z}/{x}/{y}.png", maxZoom: 4 } } as AObject, undefined, 240, all)).toBeNull();
    expect(storyPicture(plain, undefined, 240, () => false)).toBeNull();
    expect(storyPicture({ ...plain, mediaType: "video", thumbnail: "https://site.test/poster.jpg" } as AObject, "t=3", 240, all)).toMatchObject({ small: { url: "https://site.test/poster.jpg" }, sharp: [] });
  });
});
