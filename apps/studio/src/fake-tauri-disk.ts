import * as fsp from "node:fs/promises";
import { vi } from "vitest";
import type { TauriFsBridge } from "@render/core";

/** Test helper: the desktop's file bridge over the real disk, for tests of what a desktop file cannot do (it is
 *  read whole or by `readPart`, and it has no `slice`). `reads` takes the path of each file that is read whole. */
export const diskBridge = (reads: string[] = []): TauriFsBridge => ({
  readFile: async (p) => { reads.push(p); return new Uint8Array(await fsp.readFile(p)); },
  readPart: async (p, from, length) => { const f = await fsp.open(p, "r"); try { const { buffer, bytesRead } = await f.read(new Uint8Array(length), 0, length, from); return buffer.subarray(0, bytesRead); } finally { await f.close(); } },
  writeFile: (p, data) => fsp.writeFile(p, data),
  open: async (p) => { const f = await fsp.open(p, "w"); return { write: async (d) => (await f.write(d)).bytesWritten, close: () => f.close() }; },
  rename: (from, to) => fsp.rename(from, to),
  mkdir: async (p) => { await fsp.mkdir(p, { recursive: true }); },
  readDir: async (p) => (await fsp.readdir(p, { withFileTypes: true })).map((e) => ({ name: e.name, isDirectory: e.isDirectory() })),
  remove: (p) => fsp.rm(p, { recursive: true }),
  exists: (p) => fsp.access(p).then(() => true, () => false),
  stat: async (p) => { const { size, mtimeMs } = await fsp.stat(p); return { size, mtimeMs }; },
  resolveUrl: (p) => `asset://localhost/${encodeURIComponent(p)}`,
});

/** What a browser finds in a file by itself. In a file of the desktop that is nothing: its bytes come only from the methods
 *  that fs/lazy-file.ts puts on it. */
const inside = async (file: Blob): Promise<string> => new TextDecoder().decode(await Blob.prototype.arrayBuffer.call(file));

/** Test helper: pictures of text ("400x300 scan") that this environment can decode and draw. As in a browser, a file without
 *  content of its own does not decode, so a desktop file that nobody made whole fails here too. `writes`: the kinds that it
 *  can write; for another it writes a PNG, as WebKitGTK does for a WebP. */
export function stubPictures(writes: readonly string[] = ["image/png", "image/jpeg", "image/webp"]): void {
  vi.stubGlobal("createImageBitmap", async (file: Blob) => {
    const [, width, height, what] = /^(\d+)x(\d+) (.*)$/s.exec(await inside(file)) ?? [];
    if (!what) throw new DOMException("The source image could not be decoded.", "InvalidStateError");
    return { width: Number(width), height: Number(height), what: what.trim(), close() {} }; // the spaces only make a file large
  });
  class Canvas {
    what = "";
    turned = 0;
    constructor(public width = 0, public height = 0) {}
    getContext() {
      return { translate() {}, scale() {}, setTransform() {}, rotate: (by: number) => { this.turned = Math.round((by * 180) / Math.PI); }, drawImage: (from: { what: string }) => { this.what = from.what; } };
    }
    private written(type: string): Blob {
      return new Blob([`${this.width}x${this.height} ${this.what}${this.turned ? ` turned ${this.turned}` : ""}`], { type: writes.includes(type) ? type : "image/png" });
    }
    toBlob(done: (blob: Blob) => void, type: string) { done(this.written(type)); }
    async convertToBlob({ type }: { type: string }) { return this.written(type); }
  }
  vi.stubGlobal("document", { createElement: () => new Canvas() });
  vi.stubGlobal("OffscreenCanvas", Canvas);
}
