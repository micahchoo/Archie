import { describe, expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import { collectFiles, type FileContent } from "./snapshot.js";

const bytesOf = (c: FileContent): number[] => [..."text" in c ? new TextEncoder().encode(c.text) : Uint8Array.from(atob(c.base64), (ch) => ch.charCodeAt(0))];

describe("the files that are sent to GitHub", () => {
  it.each([
    ["a font", "LARAZ-Regular.woff2", [0x77, 0x4f, 0x46, 0x32, 0x00, 0xff, 0xc3, 0x28]],
    ["a kind of file that nobody thought of", "model.xyz", [0x00, 0x80, 0xfe]],
    ["a picture", "a.jpg", [0xff, 0xd8, 0xff, 0xe0]],
    ["text in any script", "index.html", [...new TextEncoder().encode("Łódź · 図書館")]],
    ["text that begins with a byte order mark", "own.csv", [0xef, 0xbb, 0xbf, 0x61]],
    ["a file with zeros, which could pass for text", "tiles.bin", [0x01, 0x00, 0x02]],
    ["an empty file", ".nojekyll", []],
  ])("%s arrives with its own bytes", async (_what, name, bytes) => {
    const dir = await new MemoryFilesystem().root();
    const out = await (await dir.getFile(name, { create: true })).writable();
    await out.write(new Blob([new Uint8Array(bytes)])); await out.close();
    expect(bytesOf((await collectFiles(dir))[name]!)).toEqual(bytes);
  });
});
