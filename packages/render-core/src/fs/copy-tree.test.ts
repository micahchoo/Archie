// copyTree contract (Archie-623e Phase 1). Proven over MemoryFilesystem (the seam's oracle) — the
// same seam the OPFS (fsa) and Tauri backends implement, so a green round-trip here proves the copy
// logic on every backend; the streaming/atomic write specifics have their own tests (tauri.test.ts).

import { describe, it, expect } from "vitest";
import { MemoryFilesystem } from "./memory.js";
import { copyDir, copyTree } from "./copy-tree.js";
import { seedWritableFs } from "./conformance.js";
import type { Filesystem } from "./seam.js";
import { readText } from "./test-read.js";

async function hasEntry(fs: Filesystem, name: string): Promise<boolean> {
  for await (const e of (await fs.root()).entries()) if (e.name === name) return true;
  return false;
}

describe("copyTree", () => {
  it("round-trips a multi-directory tree byte-for-byte", async () => {
    const src = new MemoryFilesystem();
    await seedWritableFs(src, {
      "library.json": '{"v":1}',
      "annotations/a.json": '{"note":"one"}',
      "exhibits/voynich/annotations/b.json": '{"note":"two"}',
      "exhibits/voynich/assets/folio.webp": "PRETEND-IMAGE-BYTES",
    });

    const dst = new MemoryFilesystem();
    const res = await copyTree(src, dst);

    expect(res.files).toBe(4);
    // dirs: annotations, exhibits, exhibits/voynich, exhibits/voynich/annotations, exhibits/voynich/assets
    expect(res.directories).toBe(5);
    expect(await readText(dst, ["library.json"])).toBe('{"v":1}');
    expect(await readText(dst, ["annotations", "a.json"])).toBe('{"note":"one"}');
    expect(await readText(dst, ["exhibits", "voynich", "annotations", "b.json"])).toBe('{"note":"two"}');
    expect(await readText(dst, ["exhibits", "voynich", "assets", "folio.webp"])).toBe("PRETEND-IMAGE-BYTES");
  });

  it("streams a Blob-backed file through the target's writable (write accepts a Blob)", async () => {
    const src = new MemoryFilesystem();
    const big = new Uint8Array(50_000).map((_, i) => i % 253);
    // Seed via a Blob write to exercise the same write shape copyTree uses on the read side.
    const f = await (await src.root()).getFile("big.bin", { create: true });
    const w = await f.writable();
    await w.write(new Blob([big]));
    await w.close();
    f.readable = () => { throw new Error("copyTree must not materialize the source"); };

    const dst = new MemoryFilesystem();
    await copyTree(src, dst);
    const out = new Uint8Array(await (await (await dst.root()).getFile("big.bin")).readable());
    expect(out).toEqual(big);
  });

  it("overwrites pre-existing target files in place (idempotent re-run after a torn copy)", async () => {
    const src = new MemoryFilesystem();
    await seedWritableFs(src, { "library.json": "FRESH", "exhibits/x/a.json": "FRESH-A" });

    const dst = new MemoryFilesystem();
    // Simulate a torn prior copy: a partial/stale file already sits in the target.
    await seedWritableFs(dst, { "library.json": "STALE-PARTIAL" });

    await copyTree(src, dst); // must overwrite, not append or error
    expect(await readText(dst, ["library.json"])).toBe("FRESH");
    expect(await readText(dst, ["exhibits", "x", "a.json"])).toBe("FRESH-A");
  });

  it("writes only content — never a completion marker (marker-LAST is the caller's job)", async () => {
    const src = new MemoryFilesystem();
    await seedWritableFs(src, { "library.json": "{}" });
    const dst = new MemoryFilesystem();
    await copyTree(src, dst);
    expect(await hasEntry(dst, "migrated.json")).toBe(false);
  });
});

describe("copyDir", () => {
  it("skips a matching name at every depth, so a tree can be copied into its own subdirectory", async () => {
    const fs = new MemoryFilesystem();
    await seedWritableFs(fs, {
      "library.json": "{}",
      "exhibits/x/a.json": "A",
      "exhibits/x/assets/big.png": "PIXELS",
      "backup/library.json": "TORN",
    });
    const root = await fs.root();
    const skip = new Set(["backup", "assets"]);

    const res = await copyDir(root, await root.getDirectory("backup"), (name) => skip.has(name));

    expect(res).toEqual({ files: 2, directories: 2 });
    expect(await readText(fs, "backup/library.json")).toBe("{}");
    expect(await readText(fs, "backup/exhibits/x/a.json")).toBe("A");
    await expect(readText(fs, "backup/exhibits/x/assets/big.png")).rejects.toThrow();
    await expect(readText(fs, "backup/backup/library.json")).rejects.toThrow();
  });
});
