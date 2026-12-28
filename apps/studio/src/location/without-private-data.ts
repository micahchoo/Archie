// Takes private data out of the photos, films and recordings in a copy that goes to other people. Only metadata
// bytes change: the picture is never encoded again, and the author's own file is only read.
import { mimeFromName } from "@render/core";
import { blobSource, bytesSource, Findings, type Source } from "./bytes.js";
import { walkFor } from "./containers.js";

/** Walk through a whole file. */
export async function look(src: Source, find = new Findings()): Promise<Findings> {
  await find.attempt(async () => {
    const walk = walkFor(await src.read(0, 16));
    if (walk) await walk(src, find);
    else find.unsure = true;
  });
  return find;
}

/** False for a file of the desktop app, which can only be read whole (fs/lazy-file.ts). */
export function canSlice(file: Blob): boolean {
  try { file.slice(0, 0); return true; } catch { return false; }
}

/** A file whose bytes come from `read` each time, like the one it replaces: see fs/lazy-file.ts in the core. */
export function readLater(name: string, size: number, read: () => Promise<Uint8Array<ArrayBuffer>>): File {
  const file = new File([], name);
  const methods = {
    size,
    arrayBuffer: async () => (await read()).buffer,
    text: async () => new TextDecoder().decode(await read()),
    stream: () => new ReadableStream({ async pull(to) { to.enqueue(await read()); to.close(); } }),
    slice: () => { throw new Error("This file can only be read whole."); },
  };
  for (const [key, value] of Object.entries(methods)) Object.defineProperty(file, key, { value });
  return file;
}

/**
 * `file` without its private data (what-stays.ts). A file that has none comes back as it is.
 *
 * `onUnsure` = this copy may still hold private data: the file is damaged or of an unknown kind, or its
 * data is stored in a way that Archie can see but not take out. It is called before the bytes can be read
 * from the result, or while they are read.
 */
export async function withoutPrivateData(file: Blob, name: string, onUnsure: () => void): Promise<Blob> {
  if (canSlice(file)) {
    const find = await look(blobSource(file));
    const parts = find.found ? find.parts<Blob>(file.size, (a, b) => file.slice(a, b)) : null;
    if (find.unsure) onUnsure();
    return parts ? new Blob(parts, { type: file.type }) : file;
  }
  const read = async () => new Uint8Array(await file.arrayBuffer());
  if (/^(?:audio|video)\//.test(mimeFromName(name))) {
    // The writer reads a recording into memory once. Clean it there, and do not read it a second time.
    return readLater(name, file.size, async () => {
      const bytes = await read();
      const find = await look(bytesSource(bytes));
      const out = find.apply(bytes);
      if (find.unsure) onUnsure();
      return out;
    });
  }
  // Two reads for a picture, so that a large library does not wait in memory for its writer.
  const find = await look(bytesSource(await read()));
  if (find.unsure) onUnsure();
  return find.found ? readLater(name, find.size(file.size), async () => find.apply(await read())) : file;
}
