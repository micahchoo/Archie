// The text and the cover of a recording: ID3 and APE (MP3, AAC), and Vorbis comments (FLAC, Ogg). The sound is
// stepped over, and no length changes.
import { cleanInPlace, fromLatin1, latin1, lookForSigns, part, view, MAX_BLOCK, type Findings, type Source, type Walk } from "./bytes.js";
import { ID3_FRAME, staysByName } from "./what-stays.js";

const STEP = 256 * 1024;
const MAX_VALUE = 1024 * 1024;

// — ID3 —

const sevenBits = (b: Uint8Array, at: number) => ((b[at]! & 127) << 21) | ((b[at + 1]! & 127) << 14) | ((b[at + 2]! & 127) << 7) | (b[at + 3]! & 127);

/** Clean the ID3 tag at `at`. Returns where it ends. */
export async function id3(src: Source, at: number, find: Findings, picture: Walk): Promise<number> {
  const head = await src.read(at, 10);
  if (head.length < 10 || latin1(head.subarray(0, 3)) !== "ID3") { find.unsure = true; return src.size; }
  const version = head[3]!, flags = head[5]!;
  const size = sevenBits(head, 6);
  const total = 10 + size + (flags & 0x10 ? 10 : 0); // the last part repeats the head
  if (version < 2 || version > 4 || size > MAX_BLOCK || at + total > src.size || (version === 2 && flags & 0x40)) { find.unsure = true; return Math.min(at + total, src.size); }
  let body = (await src.read(at + 10, size)).slice();
  let changed = false;
  // Older tags hide each FF from a player that looks for sound: a zero follows it. No player of today needs that.
  if (version < 4 && flags & 0x80) body = body.filter((b, i) => !(b === 0 && body[i - 1] === 0xff));
  let from = version > 2 && flags & 0x40 ? (version === 3 ? 4 + view(body).getUint32(0) : sevenBits(body, 0)) : 0;

  const [names, headLength] = version === 2 ? [/^[A-Z][A-Z0-9]{2}$/, 6] : [/^[A-Z][A-Z0-9]{3}$/, 10];
  const nameAt = (i: number) => latin1(body.subarray(i, i + (version === 2 ? 3 : 4)));
  const frameOrEnd = (i: number) => i === body.length || body[i] === 0 || names.test(nameAt(i));
  const out = new Uint8Array(total); // zeros after the last frame are its usual filling
  let to = 10;
  while (from + headLength <= body.length && body[from] !== 0) {
    const name = nameAt(from), v = view(body);
    const start = from + headLength;
    let length = version === 2 ? v.getUint32(from + 2) & 0xffffff : version === 3 ? v.getUint32(from + 4) : sevenBits(body, from + 4);
    if (version === 4 && !frameOrEnd(start + length) && frameOrEnd(start + v.getUint32(from + 4))) length = v.getUint32(from + 4); // as iTunes wrote it
    if (!names.test(name) || start + length > body.length) { find.unsure = true; changed = true; break; } // what follows cannot be read: it goes
    const content = body.subarray(start, start + length);
    const packed = version > 2 && (body[from + 9]! & (version === 3 ? 0xc0 : 0x0e)) !== 0;
    if (frameStays(name, content, packed)) {
      if (/^(?:APIC|PIC)$/.test(name)) changed = (await cover(name, content, packed, picture, find)) || changed;
      out.set(body.subarray(from, start + length), to);
      to += headLength + length;
    } else changed = true;
    from = start + length;
  }
  if (changed) {
    out.set(head);
    out[5] = version === 4 ? flags & 0x80 : 0;
    for (let i = 0; i < 4; i++) out[6 + i] = ((total - 10) >> (21 - 7 * i)) & 127;
    find.replace(src, at, out);
  }
  return at + total;
}

function frameStays(name: string, content: Uint8Array, packed: boolean): boolean {
  if (/^(?:APIC|PIC)$/.test(name) || ID3_FRAME.test(name)) return true;
  if (packed) return false;
  if (name === "TXXX" || name === "TXX") return staysByName(text(content, 1, content[0]!).value);
  // How a player knows where the sound starts and how loud it is.
  return /^COMM?$/.test(name) && /iTun(?:SMPB|NORM)/.test(latin1(content.subarray(0, 64)).replace(/\0/g, ""));
}

/** Text up to its end mark, and where the next field starts. */
function text(bytes: Uint8Array, at: number, encoding: number): { value: string; next: number } {
  const wide = encoding === 1 || encoding === 2 ? 2 : 1;
  let end = at;
  while (end < bytes.length && (bytes[end] !== 0 || (wide === 2 && bytes[end + 1] !== 0))) end += wide;
  return { value: latin1(bytes.subarray(at, end)).replace(/\0|^(?:\xff\xfe|\xfe\xff)/g, ""), next: end + wide };
}

/** Changes `content`. */
async function cover(name: string, content: Uint8Array<ArrayBuffer>, packed: boolean, picture: Walk, find: Findings): Promise<boolean> {
  if (packed) { find.unsure = true; return false; }
  const kind = name === "PIC" ? { value: latin1(content.subarray(1, 4)), next: 4 } : text(content, 1, 0);
  if (kind.value === "-->") return false; // an address
  return setCleaned(content, text(content, kind.next + 1, content[0]!).next, picture, find);
}

async function setCleaned(bytes: Uint8Array<ArrayBuffer>, at: number, walk: Walk, find: Findings): Promise<boolean> {
  const cleaned = at < bytes.length ? await cleanInPlace(bytes.slice(at), walk, find) : null;
  if (cleaned) bytes.set(cleaned, at);
  return cleaned !== null;
}

/** MP3 and AAC: ID3 in front, and older tags at the end. */
export const tagged = (picture: Walk): Walk => async (src, find) => {
  let start = 0;
  while (start < src.size && latin1(await src.read(start, 3)) === "ID3") start = await id3(src, start, find, picture);
  let end = src.size;
  const last = end - start >= 128 ? await src.read(end - 128, 128) : new Uint8Array(0);
  if (latin1(last.subarray(0, 3)) === "TAG") {
    end -= 128;
    find.wipe(src, end + 97, last[125] === 0 && last[126] !== 0 ? 28 : 30, 30); // the comment; a track number can follow it
  }
  await find.attempt(async () => { end = await ape(src, end, find, picture); });
  const from = Math.max(start, end - STEP);
  await lookForSigns(src, find, from, end - from);
};

/** The APE tag that ends at `end`. Returns where it starts. */
async function ape(src: Source, end: number, find: Findings, picture: Walk): Promise<number> {
  if (end < 32) return end;
  const foot = await src.read(end - 32, 32);
  if (latin1(foot.subarray(0, 8)) !== "APETAGEX") return end;
  const size = view(foot).getUint32(12, true) - 32;
  const start = end - 32 - size;
  if (size < 0 || start < 0 || size > MAX_BLOCK) { find.unsure = true; return end; }
  const items = (await src.read(start, size)).slice();
  const v = view(items);
  for (let at = 0; at + 8 < size;) {
    const length = v.getUint32(at, true);
    const keyEnd = items.indexOf(0, at + 8);
    if (keyEnd < 0 || keyEnd + 1 + length > size) { find.unsure = true; break; }
    const key = latin1(items.subarray(at + 8, keyEnd));
    const value = keyEnd + 1;
    if (/^Cover Art/i.test(key)) {
      const image = text(items, value, 0).next; // after its file name
      const bytes = items.slice(image, value + length);
      if (await setCleaned(bytes, 0, picture, find)) find.replace(src, start + image, bytes);
    } else if (!staysByName(key)) find.replace(src, start + value, new Uint8Array(length).fill(0x20));
    at = value + length;
  }
  return start;
}

// — Vorbis comments —

const PICTURE_FIELD = "metadata_block_picture";

/** `NAME=value` fields. The value of one that goes becomes spaces. */
const comments = (picture: Walk): Walk => async (src, find) => {
  const bytes = await src.read(0, src.size);
  const v = view(bytes);
  let at = 4 + v.getUint32(0, true); // past the name of the program
  let count = v.getUint32(at, true);
  for (at += 4; count > 0; count--) {
    const length = v.getUint32(at, true);
    at += 4;
    if (at + length > bytes.length) throw new RangeError("a field past the end");
    const field = bytes.subarray(at, at + length);
    const value = field.indexOf(0x3d) + 1;
    const name = latin1(field.subarray(0, Math.max(0, value - 1)));
    if (name.toLowerCase() === PICTURE_FIELD) {
      let block: Uint8Array<ArrayBuffer>;
      try { block = fromLatin1(atob(latin1(field.subarray(value)))); } catch { throw new RangeError("not base64"); }
      const cleaned = await cleanInPlace(block, pictureBlock(picture), find);
      if (cleaned) find.replace(src, at + value, fromLatin1(btoa(latin1(cleaned))));
    } else if (!staysByName(name)) find.replace(src, at + value, new Uint8Array(length - value).fill(0x20));
    at += length;
  }
};

/** Kind, type, description, four numbers, and the picture. */
const pictureBlock = (picture: Walk): Walk => async (src, find) => {
  const number = async (at: number) => view(await src.read(at, 4)).getUint32(0);
  const words = 8 + await number(4);
  const at = words + 4 + await number(words) + 20;
  const bytes = (await src.read(at, await number(at - 4))).slice();
  if (await setCleaned(bytes, 0, picture, find)) find.replace(src, at, bytes);
};

const within = async (src: Source, walk: Walk, find: Findings) => {
  if (src.size > MAX_BLOCK) find.unsure = true;
  else await find.attempt(async () => { await walk(src, find); });
};

export const flac = (picture: Walk): Walk => async (src, find) => {
  for (let at = 4; ;) {
    const head = view(await src.read(at, 4)).getUint32(0);
    const kind = (head >>> 24) & 127, length = head & 0xffffff;
    const inner = part(src, at + 4, length);
    if (inner.size < length) find.unsure = true;
    if (kind === 4) await within(inner, comments(picture), find);
    else if (kind === 6) await within(inner, pictureBlock(picture), find);
    else if (kind === 2) find.wipe(inner, 4, Math.max(0, length - 4), MAX_BLOCK); // a program's own data, after its id
    at += 4 + length;
    if (head >>> 31) return;
  }
};

/** The comments are the second packet of each stream, over as many pages as they need. Each page has a checksum. */
export const ogg = (picture: Walk): Walk => async (src, find) => {
  interface Piece { page: number; at: number; length: number }
  const packets = new Map<number, { pieces: Piece[]; number: number }>();
  const pages: { at: number; length: number }[] = [];
  const done = new Set<number>();
  let at = 0;
  let held = 0;
  while (at < src.size) {
    const head = await src.read(at, 27);
    if (head.length < 27 || latin1(head.subarray(0, 4)) !== "OggS") { find.unsure = true; break; }
    const sizes = await src.read(at + 27, head[26]!);
    const stream = view(head).getUint32(14, true);
    if (head[5]! & 2) packets.set(stream, { pieces: [], number: 0 });
    // All streams have started, and all their comments are read.
    else if (done.size === packets.size) break;
    const page = pages.length;
    let from = at + 27 + sizes.length;
    const packet = packets.get(stream);
    let length = 0;
    const end = from + sizes.reduce((a, b) => a + b, 0);
    if (end > src.size) { find.unsure = true; break; }
    pages.push({ at, length: end - at });
    for (const [i, size] of sizes.entries()) {
      length += size;
      if (size === 255 && i < sizes.length - 1) continue;
      if (packet && !done.has(stream)) {
        packet.pieces.push({ page, at: from, length });
        if ((held += length) > MAX_BLOCK) { find.unsure = true; return; }
        if (size < 255) {
          if (packet.number === 1) { done.add(stream); await oggComments(packet.pieces); }
          packet.number++;
          packet.pieces = [];
        }
      }
      from += length;
      length = 0;
    }
    at = end;
  }
  if (done.size < packets.size) find.unsure = true;

  async function oggComments(pieces: Piece[]): Promise<void> {
    const read: Uint8Array[] = [];
    for (const p of pieces) read.push((await src.read(p.at, p.length)).slice());
    const bytes = new Uint8Array(await new Blob(read as Uint8Array<ArrayBuffer>[]).arrayBuffer());
    const name = /^(?:\x03vorbis|OpusTags|\x81theora|OVP80\x02 |\x04[^]{3})/.exec(latin1(bytes.subarray(0, 8)))?.[0];
    if (!name) { find.unsure = true; return; }
    if (!(await setCleaned(bytes, name.length, comments(picture), find))) return;
    let from = 0;
    const changed = new Map<number, Uint8Array<ArrayBuffer>>();
    for (const p of pieces) {
      const page = pages[p.page]!;
      const whole = changed.get(p.page) ?? (await src.read(page.at, page.length)).slice();
      changed.set(p.page, whole);
      whole.set(bytes.subarray(from, from + p.length), p.at - page.at);
      from += p.length;
    }
    for (const [i, whole] of changed) {
      view(whole).setUint32(22, 0, true);
      view(whole).setUint32(22, oggChecksum(whole), true);
      find.replace(src, pages[i]!.at, whole);
    }
  }
};

function oggChecksum(bytes: Uint8Array): number {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 24;
    for (let k = 0; k < 8; k++) crc = (crc << 1) ^ (crc & 0x80000000 ? 0x04c11db7 : 0);
  }
  return crc >>> 0;
}
