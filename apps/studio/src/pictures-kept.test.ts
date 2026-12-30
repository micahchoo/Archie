import { describe, expect, it } from "vitest";
import { backupKeeps, countKept, keptOf, lessThanAdded, type KeptItem } from "./pictures-kept.js";

const ID = "01JZX4M8Q2W3E4R5T6Y7VBNMAS";
const item = (more: Partial<KeptItem> = {}): KeptItem => ({ source: `/assets/${ID}-scan.jpg`, fileName: "scan.jpg", width: 4000, height: 3000, ...more });
const small = item({ width: 6000, height: 4200, asAdded: { width: 10000, height: 7000, type: "image/jpeg" } });
const whole = item({ asAdded: { width: 4000, height: 3000, type: "image/jpeg", kept: true } });

describe("is the file that was added still here", () => {
  it("says what the import noted", () => {
    expect(keptOf(small)).toBe("copy");
    expect(keptOf(whole)).toBe("whole");
    expect(keptOf(item({ width: 6000, height: 4000, asAdded: { width: 6000, height: 4000, type: "image/jpeg", kept: true } }))).toBe("whole");
  });
  it.each<[string, Partial<KeptItem>, ReturnType<typeof keptOf>]>([
    ["a small picture", {}, "whole"],
    ["a TIFF, by the name of its file", { source: `/assets/${ID}-scan.webp`, fileName: "scan.TIF" }, "copy"],
    ["a TIFF on a computer that writes no WebP", { source: `/assets/${ID}-scan.png`, fileName: "scan.tiff" }, "copy"],
    ["a WebP that was one", { source: `/assets/${ID}-scan.webp`, fileName: "scan.webp" }, "whole"],
    ["a WebP without the name of its file", { source: `/assets/${ID}-scan.webp`, fileName: undefined }, "unknown"],
    ["the longest side that Archie kept, which cameras have too", { width: 6000, height: 4000 }, "unknown"],
    ["the same, standing", { width: 4000, height: 6000 }, "unknown"],
    ["no size", { width: undefined, height: undefined }, "unknown"],
    ["a photo that Archie turned upright", { width: 4500, height: 6000, provenance: { exifOrientation: 6, originalName: `${ID}-scan.jpg` } }, "whole"],
    ["the same from a saved file", { width: 4500, height: 6000, originalName: `${ID}-scan.jpg` }, "whole"],
    ["a picture that the person turned", { width: 4200, height: 6000, turned: 1, provenance: { exifOrientation: 1, originalName: `${ID}-scan.jpg` } }, "unknown"],
    ["a TIFF that the person turned", { turned: 1, originalName: `${ID}-scan.webp`, fileName: "scan.tif" }, "copy"],
    ["a picture from a copy for visitors", { source: `/assets/${ID}.jpg`, fileName: undefined }, "unknown"],
    ["a link", { source: "https://x.example/scan.jpg" }, null],
    ["a recording", { source: `/assets/${ID}-talk.mp3`, mediaType: "sound" }, null],
  ])("tells for an item from before that: %s", (_, more, kept) => { expect(keptOf(item(more))).toBe(kept); });
});

it("a copy without the originals has a turned photo only as Archie turned it", () => {
  const turned = item({ originalName: `${ID}-scan.jpg`, asAdded: whole.asAdded });
  expect(countKept([turned, whole])).toEqual({ pictures: 2, copies: 0, unknown: 0 });
  expect(countKept([turned, whole], "originals")).toEqual({ pictures: 2, copies: 1, unknown: 0 });
});

it("a backup says how many pictures are smaller, and never that all are whole when one is not", () => {
  const old = item({ width: 6000, height: 4000 });
  expect(backupKeeps([])).toBe("");
  expect(backupKeeps([whole])).toBe("Your picture is in it as you added it.");
  expect(backupKeeps([whole, whole])).toBe("Your pictures are in it as you added them.");
  expect(backupKeeps([small])).toBe("The picture is in it only as a smaller or converted copy. Keep your originals.");
  expect(backupKeeps([whole, small, small])).toBe("2 of 3 pictures are in it only as smaller or converted copies. Keep your originals.");
  expect(backupKeeps([small, small])).toBe("Both pictures are in it only as smaller or converted copies. Keep your originals.");
  expect(backupKeeps([whole, small, old])).toBe("1 of 3 pictures is in it only as a smaller or converted copy. 1 of 3 pictures may be smaller than the file you added, and Archie can't tell. Keep your originals.");
  expect(lessThanAdded(countKept([whole]))).toBeNull();
});
