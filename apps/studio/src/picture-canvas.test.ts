import { deflateSync } from "node:zlib";
import { expect, it } from "vitest";
import { hasStrongColors } from "./picture-canvas.js";

type XYZ = [number, number, number];
const SRGB: [XYZ, XYZ] = [[.4361, .2225, .0139], [.3851, .7169, .0971]], P3: [XYZ, XYZ] = [[.5151, .2412, -.0011], [.2919, .6922, .0419]], ADOBE: [XYZ, XYZ] = [[.6097, .3111, .0195], [.2053, .6257, .0609]];
const join = (...parts: (Uint8Array | string | number[])[]) => Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : [...p])));
const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
/** A profile with only its red and its green. */
const icc = ([red, green]: [XYZ, XYZ]) => join(new Uint8Array(128), u32(2), "rXYZ", u32(156), u32(20), "gXYZ", u32(176), u32(20), ...[red, green].flatMap((c) => ["XYZ ", u32(0), ...c.map((n) => u32(Math.round(n * 65536)))]));
const jpeg = (profile: Uint8Array) => join([0xff, 0xd8, 0xff, 0xe1, 0, 8], "Exif\0\0", [0xff, 0xe2, 0, profile.length + 16], "ICC_PROFILE\0", [1, 1], profile, [0xff, 0xda]);
const FILES: Record<string, (profile: Uint8Array) => Uint8Array> = {
  JPEG: jpeg,
  WebP: (p) => join("RIFF", u32(0), "WEBPVP8X", [10, 0, 0, 0], new Uint8Array(10), "ICCP", [p.length, 0, 0, 0], p),
  PNG: (p) => { const packed = deflateSync(p); return join([0x89], "PNG\r\n\x1a\n", u32(13), "IHDR", new Uint8Array(17), u32(packed.length + 3), "iCCP", "p\0\0", packed, u32(0), u32(0), "IDAT"); },
  AVIF: (p) => join(u32(16), "ftypavif", new Uint8Array(4), u32(p.length + 12), "colrprof", p),
};
const strong = (bytes: Uint8Array) => hasStrongColors(new Blob([new Uint8Array(bytes)]));

for (const [kind, file] of Object.entries(FILES)) it(`knows a ${kind} with colours that sRGB cannot hold`, async () => {
  expect(await Promise.all([P3, ADOBE, SRGB].map((c) => strong(file(icc(c)))))).toEqual([true, true, false]);
});
it("says no to a picture without a profile, to a grey one, and to one that is cut short", async () => {
  const cut = jpeg(icc(P3)).slice(0, 60);
  for (const bytes of [join([0xff, 0xd8, 0xff, 0xda]), jpeg(join(new Uint8Array(128), u32(0))), cut, join("GIF89a"), new Uint8Array(0)]) expect(await strong(bytes)).toBe(false);
});
it("reads the short mark of a PNG", async () => {
  const png = (primaries: number) => join([0x89], "PNG\r\n\x1a\n", u32(13), "IHDR", new Uint8Array(17), u32(4), "cICP", [primaries, 13, 0, 1], u32(0), u32(0), "IDAT");
  expect([await strong(png(12)), await strong(png(1))]).toEqual([true, false]);
});
