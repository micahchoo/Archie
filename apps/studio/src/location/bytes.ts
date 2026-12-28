// Reading a file in small parts, and noting which bytes to replace. The file itself is never changed, and a
// video is never read whole.
import { hasSigns } from "./what-stays.js";

/** A file, or a part of one. `base` is where it starts in the whole file. */
export interface Source {
  readonly base: number;
  readonly size: number;
  /** Up to `length` bytes from `at`: fewer at the end, none past it. Read only; the bytes may be shared. */
  read(at: number, length: number): Promise<Uint8Array>;
}

/** One replacement. The new bytes may have another length than the old ones. */
interface Edit { at: number; length: number; bytes: Uint8Array<ArrayBuffer> }

const WINDOW = 64 * 1024;
/** The largest block of metadata that is held in memory. A real one is far smaller. */
export const MAX_BLOCK = 32 * 1024 * 1024;

const ZEROS = new Uint8Array(256 * 1024);

export function blobSource(blob: Blob): Source {
  // Most reads are a few bytes, and each one is a round trip to the browser's store: keep the last part.
  let start = 0;
  let held: Uint8Array = new Uint8Array(0);
  return {
    base: 0,
    size: blob.size,
    async read(at, length) {
      const end = Math.min(at + length, blob.size);
      if (at < start || end > start + held.length) {
        const bytes = new Uint8Array(await blob.slice(at, Math.max(end, at + WINDOW)).arrayBuffer());
        start = at;
        held = bytes;
      }
      return held.subarray(at - start, Math.max(at, end) - start);
    },
  };
}

export const bytesSource = (bytes: Uint8Array): Source =>
  ({ base: 0, size: bytes.length, read: async (at, length) => bytes.subarray(at, at + length) });

/** A part of a file as a file of its own. A length past the end is cut there. */
export function part(src: Source, at: number, length = Infinity): Source {
  const size = Math.max(0, Math.min(length, src.size - at));
  return { base: src.base + at, size, read: (from, n) => src.read(at + from, Math.max(0, Math.min(n, size - from))) };
}

export const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** One character for each byte, so that a position in the text is a position in the file. */
export function latin1(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
}
export function fromLatin1(s: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Called with each block of data that a walk comes to, before it is cleaned. `field` = the text of a PNG, whose name is in `name`. */
export type OnBlock = (kind: "exif" | "xmp" | "iptc" | "photoshop" | "field", block: Source, name?: string) => Promise<void>;

export const utf8 = (s: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(s);

/** What a walk through one file found: the bytes to replace, and whether private data may be left. */
export class Findings {
  constructor(readonly onBlock?: OnBlock) {}
  private readonly edits: Edit[] = [];
  /** A part could not be read or understood, or holds private data that Archie cannot take out. */
  unsure = false;

  replace(src: Source, at: number, bytes: Uint8Array<ArrayBuffer>, length = bytes.length): void {
    this.edits.push({ at: src.base + at, length, bytes });
  }

  /** Fill with zeros. A length over `max` is not believed: a damaged or hostile file could name the picture itself. */
  wipe(src: Source, at: number, length: number, max: number): void {
    if (at + length > src.size || length > max) this.unsure = true;
    else if (length > 0) this.replace(src, at, new Uint8Array(length));
  }

  /** Fill with zeros what no reader needs, however long it is. The caller knows where it ends. */
  clear(src: Source, at: number, length: number): void {
    for (const end = Math.min(at + length, src.size); at < end; at += ZEROS.length) this.replace(src, at, ZEROS.subarray(0, end - at));
  }

  /** Run one part of the walk. A damaged part ends there, and the rest of the file is still walked.
   *  Every read past the end is a RangeError. Any other error is a file that cannot be read, not a damaged one. */
  async attempt(walk: () => Promise<void>): Promise<void> {
    try { await walk(); } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      this.unsure = true;
    }
  }

  /** Where the replacement that holds the byte `at` of `src` ends, or null. */
  replacedTo(src: Source, at: number): number | null {
    const edit = this.edits.find((e) => e.at <= src.base + at && src.base + at < e.at + e.length);
    return edit ? edit.at + edit.length - src.base : null;
  }

  get count(): number { return this.edits.length; }
  get found(): boolean { return this.edits.length > 0; }

  /** In file order. Two replacements of the same bytes: only a damaged file has them. */
  private sorted(): Edit[] {
    const edits = this.edits.sort((a, b) => a.at - b.at);
    if (edits.some((e, i) => i > 0 && e.at < edits[i - 1]!.at + edits[i - 1]!.length)) this.unsure = true;
    return edits;
  }

  /** The new size of a file of `size` bytes. */
  size(size: number): number {
    return this.edits.reduce((n, e) => n + e.bytes.length - e.length, size);
  }

  /** The file with every replacement made, as parts for a Blob. `slice` gives an untouched stretch. */
  parts<T>(size: number, slice: (from: number, to: number) => T): (T | Uint8Array<ArrayBuffer>)[] {
    const out: (T | Uint8Array<ArrayBuffer>)[] = [];
    let at = 0;
    for (const edit of this.sorted()) {
      const end = edit.at + edit.length;
      if (end <= at) continue;
      if (edit.at > at) out.push(slice(at, edit.at));
      out.push(edit.bytes.subarray(Math.max(0, at - edit.at)));
      at = end;
    }
    if (at < size) out.push(slice(at, size));
    return out;
  }

  /** The same for bytes in memory. A long recording is changed in place, not copied. */
  apply(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
    const edits = this.sorted();
    if (edits.some((e) => e.bytes.length !== e.length)) return join(this.parts(bytes.length, (a, b) => bytes.subarray(a, b)));
    for (const e of [...edits].reverse()) bytes.set(e.bytes, e.at);
    return bytes;
  }
}

export type Walk = (src: Source, find: Findings) => Promise<unknown>;

/** Clean bytes that are in memory, and that nobody else holds: they may change. Null = nothing to take out. */
export async function cleanBytes(bytes: Uint8Array<ArrayBuffer>, walk: Walk, find: Findings): Promise<Uint8Array<ArrayBuffer> | null> {
  const inner = new Findings(find.onBlock);
  await inner.attempt(async () => { await walk(bytesSource(bytes), inner); });
  const out = inner.found ? inner.apply(bytes) : null;
  if (inner.unsure) find.unsure = true;
  return out;
}

/** The same, for bytes that have a fixed space in their file. What gets shorter is filled with zeros. */
export async function cleanInPlace(bytes: Uint8Array<ArrayBuffer>, walk: Walk, find: Findings): Promise<Uint8Array<ArrayBuffer> | null> {
  const space = bytes.length;
  const cleaned = await cleanBytes(bytes, walk, find);
  if (!cleaned || cleaned.length === space) return cleaned;
  if (cleaned.length > space) { find.unsure = true; return null; }
  return join([cleaned, new Uint8Array(space - cleaned.length)]);
}

/** Clean one block of metadata that the file keeps in several pieces. The length does not change. */
export async function cleanPieces(src: Source, pieces: { at: number; length: number }[], walk: Walk, find: Findings): Promise<void> {
  if (pieces.reduce((n, p) => n + p.length, 0) > MAX_BLOCK) { find.unsure = true; return; }
  const read: Uint8Array[] = [];
  for (const p of pieces) {
    const bytes = await src.read(p.at, p.length);
    if (bytes.length < p.length) find.unsure = true; // the file is cut short here
    read.push(bytes.slice());
  }
  const cleaned = await cleanInPlace(join(read), walk, find);
  if (!cleaned) return;
  let from = 0;
  for (const [i, p] of pieces.entries()) {
    find.replace(src, p.at, cleaned.slice(from, from + read[i]!.length));
    from += read[i]!.length;
  }
}

export function join(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** Look for private data where Archie cannot clean it, from `at` to the end or for `length` bytes. */
export async function lookForSigns(src: Source, find: Findings, at = 0, length = MAX_BLOCK): Promise<void> {
  if (hasSigns(latin1(await src.read(at, length)))) find.unsure = true;
}
