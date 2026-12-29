// What `keepBlobs` adds to MemoryFilesystem, and what the default must go on doing.
import { describe, it, expect } from "vitest";
import { lazyFile } from "./lazy-file.js";
import { MemoryFilesystem } from "./memory.js";
import type { FsFile } from "./seam.js";

/** A File over a file on disk: nothing is read before arrayBuffer(), and that fails once the file is gone. */
class DiskFile extends File {
  reads = 0;
  gone = false;
  override async arrayBuffer(): Promise<ArrayBuffer> {
    if (this.gone) throw new DOMException("gone", "NotFoundError");
    this.reads++;
    return super.arrayBuffer();
  }
}

async function written(fs: MemoryFilesystem, ...parts: (string | Blob)[]): Promise<FsFile> {
  const file = await (await fs.root()).getFile("a.jpg", { create: true });
  const w = await file.writable();
  for (const part of parts) await w.write(part);
  await w.close();
  return file;
}
const text = async (file: FsFile) => new TextDecoder().decode(await file.readable());

describe("MemoryFilesystem and the Blobs written to it", () => {
  it("by default holds the bytes, so the source can go away", async () => {
    const source = new DiskFile(["pixels"], "a.jpg");
    const file = await written(new MemoryFilesystem(), source);
    source.gone = true;
    expect(await text(file)).toBe("pixels");
  });

  it("with keepBlobs reads the source only when the file is read, each time", async () => {
    const source = new DiskFile(["pixels"], "a.jpg");
    const file = await written(new MemoryFilesystem({ keepBlobs: true }), source);
    expect(await file.size()).toBe(6);
    expect((await file.getFile()).size).toBe(6);
    expect(source.reads).toBe(0);
    expect(await text(file)).toBe("pixels");
    expect(source.reads).toBe(1);
    source.gone = true;
    await expect(file.readable()).rejects.toThrow("gone");
  });

  it("with keepBlobs in a directory below the root too, and a file in parts is joined", async () => {
    const fs = new MemoryFilesystem({ keepBlobs: true });
    const source = new DiskFile(["pixels"], "b.jpg");
    const below = await (await (await fs.root()).getDirectory("assets", { create: true })).getFile("b.jpg", { create: true });
    const w = await below.writable();
    await w.write(source);
    await w.close();
    expect(source.reads).toBe(0);
    expect(await text(await written(fs, new Blob(["one "]), "two"))).toBe("one two");
  });

  it("with keepBlobs says where a file of the desktop is on the disk, until other bytes replace it, and reads it whole when asked", async () => {
    const bytes = new TextEncoder().encode("film"), kept = new MemoryFilesystem({ keepBlobs: true });
    const film = lazyFile("film.mp4", 4, async () => bytes, async () => bytes, 1, "asset://film.mp4");
    const file = await written(kept, film);
    expect(await file.resolveUrl?.()).toBe("asset://film.mp4");
    expect(await (await file.getFile()).slice(1).text()).toBe("ilm");
    expect((await file.getFile()).name).toBe("a.jpg");
    expect((await written(new MemoryFilesystem(), film)).resolveUrl).toBeUndefined();
    expect((await written(kept, "new")).resolveUrl).toBeUndefined();
  });
});
