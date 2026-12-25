import { describe, it, expect } from "vitest";
import { mediaTypeFromSource } from "./model.js";

describe("mediaTypeFromSource — classify an added object's media kind (default image)", () => {
  it("recognizes sound extensions", () => {
    for (const s of ["a.mp3", "x/y.m4a", "z.ogg", "f.opus", "r.wav", "q.flac"]) expect(mediaTypeFromSource(s)).toBe("sound");
    expect(mediaTypeFromSource("https://h/clip.mp3?token=1#t")).toBe("sound"); // ext before query/hash
  });
  it("recognizes video extensions", () => {
    for (const s of ["a.mp4", "b.webm", "c.mov", "d.m4v"]) expect(mediaTypeFromSource(s)).toBe("video");
  });
  it("prefers an explicit MIME format over the extension", () => {
    expect(mediaTypeFromSource("blob:weird-no-ext", "audio/mpeg")).toBe("sound");
    expect(mediaTypeFromSource("blob:weird-no-ext", "video/mp4")).toBe("video");
    expect(mediaTypeFromSource("misleading.mp3", "image/jpeg")).toBe("image");
  });
  it("falls back to image for unknown/extensionless/heic sources", () => {
    expect(mediaTypeFromSource("photo.jpg")).toBe("image");
    expect(mediaTypeFromSource("photo.heic")).toBe("image"); // phone photo, EXIF path
    expect(mediaTypeFromSource("https://iiif.example/image/info.json")).toBe("image");
    expect(mediaTypeFromSource("blob:no-extension-at-all")).toBe("image");
  });
});
