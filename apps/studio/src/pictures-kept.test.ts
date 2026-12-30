import { describe, expect, it } from "vitest";
import { backupKeeps, countKept, keptOf, keptSmaller, lessThanAdded, sizeLine, type KeptItem } from "./pictures-kept.js";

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

it("an import says what Archie does not keep as it was", () => {
  const large = small.asAdded!, tiff = { width: 6000, height: 4000, type: "image/tiff" };
  expect(keptSmaller([])).toBeNull();
  expect(keptSmaller([whole.asAdded!, { width: 10000, height: 7000, type: "image/jpeg", kept: true }])).toBeNull(); // the second was turned, and its file is kept
  expect(keptSmaller([large, whole.asAdded!])).toBe("1 picture was larger than 6,000 pixels. Archie keeps it at 6,000 pixels. Keep your original.");
  expect(keptSmaller([tiff])).toBe("1 TIFF is now a WebP copy, because browsers can't show a TIFF. Keep your original.");
  expect(keptSmaller([large, large, { ...tiff, type: "image/x-tiff" }, tiff])).toBe("2 pictures were larger than 6,000 pixels. Archie keeps them at 6,000 pixels. 2 TIFFs are now WebP copies, because browsers can't show a TIFF. Keep your originals.");
});

it("the details of an item say the size that was added and the size that is kept", () => {
  expect(sizeLine(small)).toBe("6,000 × 4,200 pixels, as a copy that Archie made. You added 10,000 × 7,000 pixels. Keep your original.");
  expect(sizeLine(item({ width: 6000, height: 4000, asAdded: { width: 6000, height: 4000, type: "image/tiff" } }))).toBe("6,000 × 4,000 pixels, as a copy that Archie made. You added a TIFF of 6,000 × 4,000 pixels. Keep your original.");
  expect(sizeLine(whole)).toBe("4,000 × 3,000 pixels. Archie keeps the file as you added it.");
  expect(sizeLine(item({ width: 4500, height: 6000, asAdded: { width: 7500, height: 10000, type: "image/jpeg", kept: true } }))).toBe("4,500 × 6,000 pixels. You added 7,500 × 10,000 pixels, and Archie keeps that file too.");
  expect(sizeLine(item({ width: 6000, height: 4000 }))).toBe("6,000 × 4,000 pixels. Archie can't tell if your file was larger. Keep your original.");
  expect(sizeLine(item({ source: "https://x.example/scan.jpg" }))).toBeNull();
});
