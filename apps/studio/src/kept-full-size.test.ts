import { describe, it, expect } from "vitest";
import { keptFullSize } from "./kept-full-size.js";

const browser = { desktop: false };

describe("keptFullSize", () => {
  it("says nothing when every file was shrunk", () => {
    expect(keptFullSize({}, browser)).toBeNull();
    expect(keptFullSize({ "no-audio-encoder": 0, "image-encode-failed": 0 }, browser)).toBeNull();
  });

  it.each([
    ["no-image-encoder", 1, "1 image, because Archie can't shrink images in this browser."],
    ["no-image-encoder", 3, "3 images, because Archie can't shrink images in this browser."],
    ["no-audio-encoder", 1, "1 audio file, because Archie can't shrink audio yet."],
    ["no-audio-encoder", 2, "2 audio files, because Archie can't shrink audio yet."],
    ["no-video-encoder", 1, "1 video, because Archie can't shrink video in this browser."],
    ["no-video-encoder", 2, "2 videos, because Archie can't shrink video in this browser."],
    ["image-encode-failed", 1, "1 image, because it couldn't be converted."],
    ["image-encode-failed", 2, "2 images, because they couldn't be converted."],
    ["audio-encode-failed", 1, "1 audio file, because it couldn't be converted."],
    ["audio-encode-failed", 2, "2 audio files, because they couldn't be converted."],
    ["video-encode-failed", 1, "1 video, because it couldn't be converted."],
    ["video-encode-failed", 2, "2 videos, because they couldn't be converted."],
  ] as const)("%s × %i", (reason, n, line) => {
    expect(keptFullSize({ [reason]: n }, browser)).toEqual({
      heading: n === 1 ? "1 file kept its full size" : `${n} files kept their full size`,
      effect: n === 1
        ? "It still works. It takes more space and loads more slowly than at Web quality."
        : "They still work. They take more space and load more slowly than at Web quality.",
      lines: [line],
    });
  });

  it("names the computer, not a browser, in the desktop app", () => {
    expect(keptFullSize({ "no-video-encoder": 1 }, { desktop: true })!.lines)
      .toEqual(["1 video, because Archie can't shrink video on this computer."]);
  });

  it("counts every reason in one heading and gives each its own line", () => {
    expect(keptFullSize({ "video-encode-failed": 1, "image-encode-failed": 2, "no-audio-encoder": 1 }, browser)).toEqual({
      heading: "4 files kept their full size",
      effect: "They still work. They take more space and load more slowly than at Web quality.",
      lines: [
        "2 images, because they couldn't be converted.",
        "1 audio file, because Archie can't shrink audio yet.",
        "1 video, because it couldn't be converted.",
      ],
    });
  });
});
