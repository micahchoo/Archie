import { describe, it, expect } from "vitest";
import { headerEdge } from "./image-size.js";

// The first bytes of real encoder output (Pillow), all of one 640x400 image.
const HEAD = {
  "a JPEG at full quality": "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/2wBDAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAARCAGQAoA=",
  "a progressive JPEG": "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/2wBDAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wgARCAGQAoA=",
  "a lossy WebP": "UklGRprfAQBXRUJQVlA4II7fAQBQfwKdASqAApAB",
  "a lossless WebP": "UklGRkicAwBXRUJQVlA4TDycAwAvf8JjAP8nJEjw",
  "a WebP with EXIF": "UklGRs7fAQBXRUJQVlA4WAoAAAAIAAAAfwIAjwEA",
  "a PNG": "iVBORw0KGgoAAAANSUhEUgAAAoAAAAGQCAIAAACxkUZy",
};
const GIF = "R0lGODdhgAKQAYcAAP///w==";
const bytes = (base64: string): ArrayBuffer => new Uint8Array(Buffer.from(base64, "base64")).buffer;
const buf = (...b: number[]): ArrayBuffer => new Uint8Array(b).buffer;
const sof = (w: number, h: number): number[] => [0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3];

describe("headerEdge", () => {
  for (const [label, head] of Object.entries(HEAD)) {
    it(`reads the longer side of ${label}`, () => expect(headerEdge(bytes(head))).toBe(640));

    it(`does not know ${label} that is cut at any byte before its size`, () => {
      const whole = new Uint8Array(bytes(head));
      for (let n = 0; n < whole.length; n++) expect([null, 640]).toContain(headerEdge(whole.slice(0, n).buffer));
      expect(headerEdge(whole.slice(0, 16).buffer)).toBeNull();
    });
  }

  it("reads the picture, not the small preview inside its EXIF", () => {
    const preview = [0xff, 0xd8, ...sof(160, 120), 0xff, 0xd9];
    expect(headerEdge(buf(0xff, 0xd8, 0xff, 0xe1, 0, preview.length + 2, ...preview, ...sof(5000, 3000)))).toBe(5000);
  });

  it("skips fill bytes before a marker", () => {
    expect(headerEdge(buf(0xff, 0xd8, 0xff, 0xff, ...sof(300, 5000)))).toBe(5000);
  });

  for (const [label, b] of [
    ["a GIF", bytes(GIF)],
    ["an empty file", buf()],
    ["text", new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/>").buffer as ArrayBuffer],
    ["a JPEG with no height yet (DNL)", buf(0xff, 0xd8, ...sof(640, 0))],
    ["a JPEG whose picture starts before any size", buf(0xff, 0xd8, 0xff, 0xda, 0, 2, ...sof(640, 400))],
    ["a JPEG segment with an impossible length", buf(0xff, 0xd8, 0xff, 0xe0, 0, 0, ...sof(640, 400))],
    ["a JPEG with a marker that has no length", buf(0xff, 0xd8, 0xff, 0xd0, ...sof(640, 400))],
  ] as const) {
    it(`does not know ${label}`, () => expect(headerEdge(b)).toBeNull());
  }
});
