import { createRequire } from "node:module";
import { deflateSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { inflateRaw } from "./tiff-inflate.js";

/** One strip of 8-bit grey, compressed with Deflate (8), as a scanner's program writes it. */
function tiff(width: number, height: number, grey: Uint8Array): ArrayBuffer {
  const strip = deflateSync(grey), tags = [[256, 4, width], [257, 4, height], [258, 3, 8], [259, 3, 8], [262, 3, 1], [273, 4, 8], [277, 3, 1], [278, 4, height], [279, 4, strip.length]] as const;
  const at = 8 + strip.length + (strip.length % 2), bytes = new Uint8Array(at + 2 + tags.length * 12 + 4), view = new DataView(bytes.buffer);
  bytes.set([0x49, 0x49, 42, 0]);
  view.setUint32(4, at, true);
  bytes.set(strip, 8);
  view.setUint16(at, tags.length, true);
  for (const [i, [tag, type, value]] of tags.entries()) {
    const entry = at + 2 + i * 12;
    view.setUint16(entry, tag, true); view.setUint16(entry + 2, type, true); view.setUint32(entry + 4, 1, true); view.setUint32(entry + 8, value, true);
  }
  return bytes.buffer;
}

it("utif2 reads a deflated TIFF with this file in the place of pako, as with pako", () => {
  const grey = Uint8Array.from({ length: 300 * 200 }, (_, i) => (i * 7 + (i >> 5) * 13) % 251), file = tiff(300, 200, grey);
  // The package as it is published, with the `require` that the build gives it.
  const require = createRequire(import.meta.url), path = require.resolve("utif2"), { readFileSync } = require("node:fs") as typeof import("node:fs");
  const real = createRequire(path)("pako") as { inflateRaw: typeof inflateRaw }, asked: string[] = [];
  const read = (pako: object) => {
    const module = { exports: {} as typeof import("utif2") };
    new Function("require", "module", readFileSync(path, "utf8"))((name: string) => { asked.push(name); return pako; }, module);
    const [page] = module.exports.decode(file);
    module.exports.decodeImage(file, page!);
    return module.exports.toRGBA8(page!);
  };
  vi.spyOn(console, "log").mockImplementation(() => {});
  const ours = read({ inflateRaw });
  expect(ours).toEqual(read(real));
  expect([...ours.slice(0, 8)]).toEqual([grey[0], grey[0], grey[0], 255, grey[1], grey[1], grey[1], 255]);
  expect(new Set(asked)).toEqual(new Set(["pako"]));
});
