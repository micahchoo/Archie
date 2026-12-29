import { describe, expect, it } from "vitest";
import { MemoryFilesystem, ZipFilesystem, collectFiles } from "@render/core";
import { copyMediaFrom } from "./media-files.js";

async function zipOf(files: Record<string, Uint8Array>): Promise<Uint8Array> {
  const zip = new ZipFilesystem();
  for (const [path, bytes] of Object.entries(files)) {
    const parts = path.split("/"), name = parts.pop()!;
    let dir = await zip.root();
    for (const part of parts) dir = await dir.getDirectory(part, { create: true });
    const w = await (await dir.getFile(name, { create: true })).writable();
    await w.write(bytes.slice().buffer);
    await w.close();
  }
  return zip.toZip();
}

describe("copyMediaFrom", () => {
  it("does not bring a picture whose bytes were damaged in the file, and names it", async () => {
    const good = Uint8Array.from({ length: 900 }, (_, i) => i % 251), bad = good.map((b) => b ^ 0x5a);
    const file = await zipOf({ "exhibits.json": new TextEncoder().encode("{}"), "a/assets/good.jpg": good, "a/assets/bad.jpg": bad });
    const at = file.findIndex((_, i) => bad.slice(0, 40).every((b, k) => file[i + k] === b)); // a picture is stored as it is
    file.fill(0, at + 300, at + 420);
    const here = new MemoryFilesystem();
    expect(await copyMediaFrom(await ZipFilesystem.fromZip(file).root(), await here.root(), "a")).toEqual(["a/assets/bad.jpg"]);
    const stored = await collectFiles(await here.root());
    expect(Object.keys(stored).filter((path) => path.endsWith(".jpg"))).toEqual([expect.stringMatching(/good\.jpg$/)]);
  });
});
