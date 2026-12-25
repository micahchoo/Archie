import { describe, it, expect } from "vitest";
import { mimeFromName } from "./mime-from-name.js";

describe("mimeFromName — the one extension-to-MIME table", () => {
  it.each([
    ["a.jpg", "image/jpeg"], ["a.jpeg", "image/jpeg"], ["a.png", "image/png"], ["a.gif", "image/gif"],
    ["a.webp", "image/webp"], ["a.avif", "image/avif"], ["a.tif", "image/tiff"], ["a.tiff", "image/tiff"],
    ["a.bmp", "image/bmp"], ["a.svg", "image/svg+xml"],
    ["a.mp3", "audio/mpeg"], ["a.m4a", "audio/mp4"], ["a.aac", "audio/aac"], ["a.wav", "audio/wav"],
    ["a.ogg", "audio/ogg"], ["a.oga", "audio/ogg"], ["a.opus", "audio/ogg"], ["a.flac", "audio/flac"],
    ["a.mp4", "video/mp4"], ["a.m4v", "video/mp4"], ["a.webm", "video/webm"], ["a.mov", "video/quicktime"],
    ["a.ogv", "video/ogg"],
  ])("%s → %s", (name, mime) => {
    expect(mimeFromName(name)).toBe(mime);
  });

  it("ignores case and reads only the last extension", () => {
    expect(mimeFromName("FOLIO.v2.TIF")).toBe("image/tiff");
  });

  it("returns \"\" for an unknown extension, including names an object literal would inherit", () => {
    expect(mimeFromName("notes.txt")).toBe("");
    expect(mimeFromName("no-extension")).toBe("");
    expect(mimeFromName("x.constructor")).toBe("");
  });
});
