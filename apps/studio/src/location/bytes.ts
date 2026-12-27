// Reading a file in small parts, and noting which bytes to replace. The file itself is never changed, and a
// video is never read whole.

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

/** What a walk through one file found: the bytes to replace, and whether a place may be left. */
export class Findings {
  private readonly edits: Edit[] = [];
  /** A part could not be read or understood, or holds a place that Archie cannot take out. */
  unsure = false;

  replace(src: Source, at: number, bytes: Uint8Array<ArrayBuffer>, length = bytes.length): void {
    this.edits.push({ at: src.base + at, length, bytes });
  }

  /** Fill with zeros. A length over `max` is not believed: a damaged or hostile file could name the picture itself. */
  wipe(src: Source, at: number, length: number, max: number): void {
    if (at + length > src.size || length > max) this.unsure = true;
    else if (length > 0) this.replace(src, at, new Uint8Array(length));
  }

  /** Run one part of the walk. A damaged part ends there, and the rest of the file is still walked.
   *  Every read past the end is a RangeError. Any other error is a file that cannot be read, not a damaged one. */
  async attempt(walk: () => Promise<void>): Promise<void> {
    try { await walk(); } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      this.unsure = true;
    }
  }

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
  const inner = new Findings();
  await inner.attempt(async () => { await walk(bytesSource(bytes), inner); });
  const out = inner.found ? inner.apply(bytes) : null;
  if (inner.unsure) find.unsure = true;
  return out;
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
  const cleaned = await cleanBytes(join(read), walk, find);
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

/** Text that a place is written with. For data that Archie does not take apart, so it asks for enough letters
 *  that chance alone does not make them. */
const SIGNS = /GPS(?:Lat|Lon|Info|Pos|Coord|[59LU])|GPS ?\(|gps_?[Ll](?:at|on)|[Gg]eo_?[Ll]ocation|location\.ISO6709|[Ll]atitude|[-+]\d{1,2}\.\d{3,}[-+]\d{1,3}\.\d{3,}/;
export const hasSigns = (text: string): boolean => SIGNS.test(text);
/** Look for a place in data that Archie cannot clean, from `at` to the end or for `length` bytes. */
export async function lookForSigns(src: Source, find: Findings, at = 0, length = MAX_BLOCK): Promise<void> {
  if (hasSigns(latin1(await src.read(at, length)))) find.unsure = true;
}
