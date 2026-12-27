// The files that Archie takes in, each walked to the metadata inside it. The bytes of the picture, the sound
// and the film are stepped over.
import { cleanBytes, cleanPieces, fromLatin1, hasSigns, join, latin1, lookForSigns, part, view, MAX_BLOCK, type Findings, type Source, type Walk } from "./bytes.js";
import { exif, iptc, isPlaceName, jpegHeader, photoshop, xmp } from "./metadata.js";

const STEP = 256 * 1024;

// — JPEG —

/** Returns where the file ends, which can be before the end of `src`. */
async function jpegImage(src: Source, find: Findings): Promise<number> {
  let at = await jpegHeader(src, find);
  if (at === null) return src.size;
  // The picture ends at the first FF D9. The coder never writes those two bytes as picture data.
  while (at < src.size) {
    const bytes = await src.read(at, STEP);
    let i = bytes.indexOf(0xff);
    while (i >= 0 && i + 1 < bytes.length && bytes[i + 1] !== 0xd9) i = bytes.indexOf(0xff, i + 1);
    if (i >= 0 && i + 1 < bytes.length) return at + i + 2;
    if (bytes.length < 2) break;
    at += bytes.length - 1; // an FF can be the last byte of this part
  }
  return src.size; // cut short in the picture: nothing comes after it
}

const jpeg: Walk = async (src, find) => trailer(src, await jpegImage(src, find), find);

/** What some phones put after the picture: more pictures, or a short video. */
async function trailer(src: Source, from: number, find: Findings): Promise<void> {
  let at = from;
  while (at < src.size) {
    const bytes = await src.read(at, STEP);
    const text = latin1(bytes);
    const next = /\xff\xd8\xff|[\0-\xff]{4}ftyp/.exec(text);
    if (hasSigns(text.slice(0, next?.index))) find.unsure = true;
    if (!next) {
      if (at + bytes.length >= src.size) return;
      at += bytes.length - 40; // a name can lie across the join
      continue;
    }
    const inner = part(src, at + next.index);
    const walk = next[0].length === 3 ? jpegImage : boxes;
    let length = 0;
    await find.attempt(async () => { length = await walk(inner, find); });
    at += next.index + Math.max(length, 8);
  }
}

// — PNG —

const PNG_HEAD = 8;

const png: Walk = async (src, find) => {
  let at = PNG_HEAD;
  while (at < src.size) {
    const head = await src.read(at, 8);
    const length = view(head).getUint32(0);
    const type = latin1(head.subarray(4));
    const data = at + 8;
    if (type === "IEND") return trailer(src, data + 4, find);
    if (type === "eXIf" || type === "tEXt" || type === "zTXt" || type === "iTXt") {
      if (length > MAX_BLOCK || data + length > src.size) { find.unsure = true; return; }
      const old = (await src.read(data, length)).slice();
      const cleaned = type === "eXIf" ? await cleanBytes(old, exif, find) : await pngText(type, old, find);
      if (cleaned) find.replace(src, at, cleaned.length === 0 ? cleaned : pngChunk(type, cleaned), length + 12);
    } else if (!/^(?:IHDR|PLTE|IDAT|fdAT|iCCP)$/.test(type)) await lookForSigns(part(src, data, Math.min(length, STEP)), find);
    at = data + length + 4;
  }
};

/** The cleaned chunk, or null when it holds no place. No bytes at all = the whole chunk goes. */
async function pngText(type: string, data: Uint8Array<ArrayBuffer>, find: Findings): Promise<Uint8Array<ArrayBuffer> | null> {
  const keyEnd = data.indexOf(0);
  const key = latin1(data.subarray(0, Math.max(0, keyEnd)));
  if (isPlaceName(key)) return new Uint8Array(0);
  const raw = /^Raw profile type (exif|APP1|xmp|iptc|8bim)$/i.exec(key)?.[1]?.toLowerCase();
  if (!raw && key !== "XML:com.adobe.xmp") return null;
  let from = keyEnd + 1;
  let packed = type === "zTXt";
  if (packed) from++; // the method
  if (type === "iTXt") {
    packed = data[from] === 1;
    from = data.indexOf(0, data.indexOf(0, from + 2) + 1) + 1; // past the language and the translated name
  }
  const body = data.slice(from);
  const text = packed ? await through(new DecompressionStream("deflate"), body) : body;
  if (!text) { find.unsure = true; return null; }
  const cleaned = raw ? await hexProfile(text, find) : await cleanBytes(text, xmp, find);
  if (!cleaned) return null;
  return join([data.subarray(0, from), packed ? (await through(new CompressionStream("deflate"), cleaned))! : cleaned]);
}

/** Null = damaged, or larger than any real metadata. */
async function through(stream: GenericTransformStream, bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer> | null> {
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    const reader = (new Blob([bytes]).stream().pipeThrough(stream as ReadableWritablePair<Uint8Array, Uint8Array<ArrayBuffer>>)).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return join(parts);
      parts.push(value);
      if ((size += value.length) > MAX_BLOCK) { await reader.cancel(); return null; }
    }
  } catch { return null; }
}

/** ImageMagick's way to keep a profile in a PNG: its name, its length, and then the bytes as hex digits. */
async function hexProfile(text: Uint8Array, find: Findings): Promise<Uint8Array<ArrayBuffer> | null> {
  const s = latin1(text);
  const head = /^\s*\S+\s+\d+\s/.exec(s)?.[0].length;
  if (head === undefined) { find.unsure = true; return null; }
  const digits = s.slice(head).replace(/\s+/g, "");
  if (/[^0-9a-f]/i.test(digits) || digits.length % 2) { find.unsure = true; return null; }
  const bytes = Uint8Array.from({ length: digits.length / 2 }, (_, i) => parseInt(digits.slice(i * 2, i * 2 + 2), 16));
  const cleaned = await cleanBytes(bytes, profile, find);
  if (!cleaned) return null;
  let i = 0;
  const hex = Array.from(cleaned, (b) => b.toString(16).padStart(2, "0")).join("");
  return fromLatin1(s.slice(0, head) + s.slice(head).replace(/\S/g, () => hex[i++]!));
}

/** A profile says in its first bytes what it is. */
const profile: Walk = async (src, find) => {
  const id = latin1(await src.read(0, 32));
  if (id.startsWith("Exif\0\0")) return exif(part(src, 6), find);
  if (/^(?:II|MM)/.test(id)) return exif(src, find);
  if (id.startsWith("8BIM")) return photoshop(src, find);
  if (id.startsWith("\x1c")) return iptc(src, find);
  return xmp(src, find);
};

function pngChunk(type: string, data: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  const body = join([fromLatin1(type), data]);
  const out = new Uint8Array(body.length + 8);
  view(out).setUint32(0, data.length);
  out.set(body, 4);
  view(out).setUint32(4 + body.length, crc32(body));
  return out;
}

function crc32(bytes: Uint8Array): number {
  let crc = -1;
  for (const b of bytes) {
    crc ^= b;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

// — WebP and WAV —

const riff: Walk = async (src, find) => {
  const end = 8 + view(await src.read(4, 4)).getUint32(0, true);
  if (end > src.size) find.unsure = true;
  let at = 12;
  while (at + 8 <= Math.min(end, src.size)) {
    const head = await src.read(at, 8);
    const length = view(head).getUint32(4, true);
    const type = latin1(head.subarray(0, 4));
    const inner = part(src, at + 8, length);
    if (type === "EXIF") await find.attempt(async () => exif(part(inner, latin1(await inner.read(0, 6)) === "Exif\0\0" ? 6 : 0), find));
    else if (/^(?:XMP |_PMX|iXML)$/.test(type)) await cleanPieces(src, [{ at: at + 8, length }], xmp, find);
    else if (!/^(?:VP8.|ALPH|ANIM|ANMF|ICCP|data|fmt )$/.test(type)) await lookForSigns(inner, find, 0, STEP);
    at += 8 + length + (length & 1);
  }
  await trailer(src, end, find);
};

// — GIF —

const gif: Walk = async (src, find) => {
  const table = (flags: number) => (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0);
  const byte = async (at: number) => view(await src.read(at, 1)).getUint8(0);
  const blocksEnd = async (at: number) => {
    for (;;) { const n = await byte(at); at += 1 + n; if (n === 0) return at; }
  };
  let at = 13 + table(await byte(10));
  for (;;) {
    if (at >= src.size) return; // cut short in the picture
    const kind = await byte(at);
    if (kind === 0x3b) return trailer(src, at + 1, find);
    if (kind === 0x2c) at = await blocksEnd(at + 11 + table(await byte(at + 9)));
    else if (kind === 0x21) {
      const end = await blocksEnd(at + 2);
      // XMP lies here as plain text. A space is also a step that a GIF reader can take through it.
      if (latin1(await src.read(at + 3, 11)) === "XMP DataXMP") await cleanPieces(src, [{ at: at + 14, length: end - at - 14 }], xmp, find);
      at = end;
    } else { find.unsure = true; return; }
  }
};

// — MP4, MOV, M4A, and AVIF and HEIC, which are boxes too —

const HOLDERS = new Set(["moov", "trak", "mdia", "minf", "udta"]);
/** Known boxes with no place in them. The names in `keys` can say "location", but the values are elsewhere. */
const PLAIN_BOX = /^(?:free|skip|hdlr|keys|iinf|iloc|iprp|iref|idat|pitm|mvhd|tkhd|mdhd|edts|dinf)$/;
const PLACE_BOXES = new Set(["\xa9xyz", "loci", "gps "]);
const XMP_UUID = "\xbe\x7a\xcf\xcb\x97\xa9\x42\xe8\x9c\x71\x99\x94\x91\xe3\xaf\xac";
/** Tracks of sensor data that carry a place for every moment. Archie cannot take it out of them. */
const SENSOR_TRACKS = /^(?:gpmd|camm|rtmd)$/;

interface Box { type: string; at: number; data: number; end: number }

/** The boxes from `at`. It ends at the first bytes that are not a box. */
async function boxList(src: Source, at: number, find: Findings): Promise<{ list: Box[]; end: number }> {
  const list: Box[] = [];
  while (at + 8 <= src.size) {
    const v = view(await src.read(at, 16));
    let length = v.getUint32(0);
    let head = 8;
    if (length === 1) { length = v.getUint32(8) * 2 ** 32 + v.getUint32(12); head = 16; }
    else if (length === 0) length = src.size - at;
    const type = latin1(new Uint8Array(v.buffer, v.byteOffset + 4, 4));
    // In a list of one maker's items the type is a number, so do not ask for letters below the top.
    if (length < head) break;
    const end = at + length;
    if (end > src.size) { if (type !== "mdat") find.unsure = true; if (!/^[ -~\xa9]{4}$/.test(type)) break; }
    list.push({ type, at, data: at + head, end: Math.min(end, src.size) });
    at = Math.min(end, src.size);
  }
  return { list, end: at };
}

/** Returns where the boxes end. */
async function boxes(src: Source, find: Findings): Promise<number> {
  let end = 0;
  await find.attempt(async () => {
    while (end + 8 <= src.size) {
      const type = latin1(await src.read(end + 4, 4));
      if (!/^[a-zA-Z0-9 _-]{4}$/.test(type)) break; // other data after the film
      const size = view(await src.read(end, 4)).getUint32(0);
      const long = size === 1 ? view(await src.read(end + 8, 8)) : null;
      const length = long ? long.getUint32(0) * 2 ** 32 + long.getUint32(4) : size || src.size - end;
      if (length < 8) break;
      const one = part(src, end, length);
      if (length > one.size && type !== "mdat") {
        if (!/^(?:moov|moof|meta|uuid)$/.test(type)) break; // not a box after all
        find.unsure = true; // cut short
      }
      if (type !== "mdat" && type !== "free" && type !== "skip" && type !== "ftyp") await walkBoxes(one, find, src, 0);
      end += one.size;
    }
  });
  return end;
}
const film: Walk = async (src, find) => trailer(src, await boxes(src, find), find);

/** `file` is where the positions in the boxes count from. */
async function walkBoxes(src: Source, find: Findings, file: Source, depth: number, placeKeys?: ReadonlySet<number>): Promise<void> {
  if (depth > 12) { find.unsure = true; return; }
  const { list } = await boxList(src, 0, find);
  for (const b of list) {
    const inner = part(src, b.data, b.end - b.data);
    if (PLACE_BOXES.has(b.type)) emptyBox(src, b, find);
    else if (b.type === "ilst") {
      for (const item of (await boxList(inner, 0, find)).list) {
        const number = view(fromLatin1(item.type)).getUint32(0);
        if (PLACE_BOXES.has(item.type) || placeKeys?.has(number) || (item.type === "----" && await namesPlace(part(inner, item.data, item.end - item.data)))) emptyBox(inner, item, find);
      }
    } else if (b.type === "mpvd") await boxes(inner, find);
    else if (HOLDERS.has(b.type)) await walkBoxes(inner, find, file, depth + 1);
    else if (b.type === "meta") await find.attempt(() => meta(inner, find, file, depth));
    else if (b.type === "stbl") await find.attempt(() => sampleTable(inner, find, file));
    else if (b.type === "XMP_") await cleanPieces(src, [{ at: b.data, length: inner.size }], xmp, find);
    else if (b.type === "uuid" && latin1(await inner.read(0, 16)) === XMP_UUID) await cleanPieces(src, [{ at: b.data + 16, length: inner.size - 16 }], xmp, find);
    else if (b.type === "cmov") find.unsure = true; // the whole list is packed
    else if (!PLAIN_BOX.test(b.type)) await lookForSigns(inner, find, 0, STEP);
  }
}

/** Every reader steps over a box with this name. */
function emptyBox(src: Source, b: Box, find: Findings): void {
  find.replace(src, b.at + 4, fromLatin1("free"));
  find.wipe(src, b.data, b.end - b.data, STEP);
}

const namesPlace = async (item: Source) => /location|gps|latitude|longitude/i.test(latin1(await item.read(0, 1024)));

/** Names in one list and values in another (Apple), or the parts of a picture (AVIF, HEIC). */
async function meta(src: Source, find: Findings, file: Source, depth: number): Promise<void> {
  const inner = part(src, latin1(await src.read(4, 4)) === "hdlr" ? 0 : 4); // QuickTime leaves the version out
  const { list } = await boxList(inner, 0, find);
  const box = (type: string) => { const b = list.find((x) => x.type === type); return b && part(inner, b.data, b.end - b.data); };
  const placeKeys = new Set<number>();
  const keys = box("keys");
  if (keys) {
    const bytes = await keys.read(0, Math.min(keys.size, STEP));
    const v = view(bytes);
    for (let at = 8, i = 1; at + 8 <= bytes.length; i++) {
      const length = v.getUint32(at);
      if (length < 8 || at + length > bytes.length) throw new RangeError("not a key");
      if (/location|gps|latitude|longitude/i.test(latin1(bytes.subarray(at + 8, at + length)))) placeKeys.add(i);
      at += length;
    }
  }
  const info = box("iinf"), where = box("iloc");
  if (info && where) await pictureItems(info, where, box("idat"), file, find);
  await walkBoxes(inner, find, file, depth + 1, placeKeys);
}

async function pictureItems(info: Source, where: Source, idat: Source | undefined, file: Source, find: Findings): Promise<void> {
  const walks = new Map<number, Walk>();
  const wide = view(await info.read(0, 1)).getUint8(0) > 0;
  for (const b of (await boxList(info, wide ? 8 : 6, find)).list) {
    const bytes = await part(info, b.data, b.end - b.data).read(0, 512);
    const v = view(bytes);
    const long = v.getUint8(0) === 3 ? 2 : 0; // the id is longer in version 3
    const type = latin1(bytes.subarray(8 + long, 12 + long));
    const id = long ? v.getUint32(4) : v.getUint16(4);
    if (type === "Exif") walks.set(id, async (s, f) => exif(part(s, 4 + view(await s.read(0, 4)).getUint32(0)), f));
    else if (type === "mime" && latin1(bytes).includes("rdf+xml")) walks.set(id, xmp);
  }
  if (walks.size === 0) return;
  const v = view(await where.read(0, Math.min(where.size, MAX_BLOCK)));
  let at = 4;
  const take = (n: number): number => {
    let x = 0;
    for (let i = 0; i < n; i++) x = x * 256 + v.getUint8(at++);
    return x;
  };
  const version = v.getUint8(0);
  const sizes = take(2);
  const [offsetSize, lengthSize, baseSize, indexSize] = [sizes >> 12, (sizes >> 8) & 15, (sizes >> 4) & 15, version ? sizes & 15 : 0];
  for (let n = take(version < 2 ? 2 : 4); n > 0; n--) {
    const id = take(version < 2 ? 2 : 4);
    const method = version ? take(2) & 15 : 0;
    take(2);
    const base = take(baseSize!);
    const pieces: { at: number; length: number }[] = [];
    for (let k = take(2); k > 0; k--) {
      take(indexSize!);
      const offset = take(offsetSize!);
      pieces.push({ at: base + offset, length: take(lengthSize!) });
    }
    const walk = walks.get(id);
    const from = method === 0 ? file : method === 1 ? idat : undefined;
    if (walk && from) await find.attempt(() => cleanPieces(from, pieces, walk, find));
    else if (walk) find.unsure = true;
  }
}

/** A track of sensor data, or of text that a drone wrote for each moment, cannot be cleaned. It can be seen. */
async function sampleTable(src: Source, find: Findings, file: Source): Promise<void> {
  const { list } = await boxList(src, 0, find);
  const box = (type: string) => { const b = list.find((x) => x.type === type); return b && part(src, b.data, b.end - b.data); };
  const described = await box("stsd")?.read(0, 4096);
  if (!described) return;
  const format = latin1(described.subarray(12, 16));
  if (SENSOR_TRACKS.test(format) || (format === "mebx" && /location/i.test(latin1(described)))) find.unsure = true;
  if (!/^(?:text|tx3g|sbtl)$/.test(format)) return;
  const near = box("stco"), far = box("co64");
  const v = view(await (near ?? far)!.read(0, 16));
  if (v.getUint32(4) === 0) return;
  await lookForSigns(file, find, near ? v.getUint32(8) : v.getUint32(8) * 2 ** 32 + v.getUint32(12), 1024);
}

// — What a file is —

/** A drawing is text. A photo inside it is not looked at, so it cannot be vouched for. */
const svg: Walk = async (src, find) => {
  await xmp(src, find);
  if (src.size <= MAX_BLOCK && /data:image\/(?:jpe?g|png|webp|tiff|avif|heic)/i.test(latin1(await src.read(0, src.size)))) find.unsure = true;
};
/** Archie does not take these apart. A place in one is written as text, near the start or the end. */
const other: Walk = async (src, find) => {
  await lookForSigns(src, find, 0, STEP);
  if (src.size > STEP) await lookForSigns(src, find, src.size - STEP, STEP);
};

/** The content decides, not the name: names can be wrong. Null = not a kind of file that Archie knows. */
export function walkFor(head: Uint8Array): Walk | null {
  const s = latin1(head);
  if (s.startsWith("\xff\xd8")) return jpeg;
  if (s.startsWith("\x89PNG")) return png;
  if (/^RIFF[^]{4}(?:WEBP|WAVE)/.test(s)) return riff;
  if (s.startsWith("GIF8")) return gif;
  if (/^(?:II\*\0|MM\0\*)/.test(s)) return exif;
  if (/^[^]{4}(?:ftyp|moov|mdat|wide|free|skip|pnot)/.test(s)) return film;
  if (/^(?:\xef\xbb\xbf)?\s*<(?:[?!]|svg)/i.test(s)) return svg;
  // BMP, WebM, MP3, AAC, FLAC and Ogg.
  if (/^(?:BM|\x1aE\xdf\xa3|ID3|\xff[\xe0-\xff]|fLaC|OggS)/.test(s)) return other;
  return null;
}
