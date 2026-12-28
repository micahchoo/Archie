// The three kinds of data in a picture: EXIF, XMP and IPTC. Each function takes out what is private and leaves the
// rest. What is private: see what-stays.ts.
//
// The length of a block never changes, so nothing after it has to move.
import { cleanPieces, latin1, part, lookForSigns, view, MAX_BLOCK, type Findings, type Source } from "./bytes.js";
import { exifTagStays, IPTC_PRIVATE, isPrivateName, JPEG_PART, LEFT_OVER, MEASUREMENT, PHOTOSHOP_STAYS } from "./what-stays.js";

// — EXIF, which is a TIFF file inside the picture —

const GPS_IFD = 0x8825, MAKER_NOTE = 0x927c;
const MAKE = 0x010f, DNG_VERSION = 0xc612, SUB_IFDS = 0x014a, EXIF_IFD = 0x8769, SUBFILE = 0x00fe;
/** The layers of a Photoshop file, also the hidden ones and the parts outside the crop. */
const LAYERS = 0x935c, LAYERS_ID = "Adobe Photoshop Document Data Block";
const XMP = 0x02bc, IPTC = 0x83bb, PHOTOSHOP = 0x8649;
/** SubIFDs, EXIF and interoperability: more directories. */
const DIRECTORIES = new Set([SUB_IFDS, EXIF_IFD, 0xa005]);
const THUMB_AT = 0x0201, THUMB_LENGTH = 0x0202, STRIP_AT = 0x0111, STRIP_LENGTH = 0x0117;
const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

/** A place is a few numbers and names. */
const MAX_GPS_VALUE = 4096;
/** Also in a TIFF file, where a false length could name the picture. */
const MAX_VALUE = 1024 * 1024;

export const exif = (src: Source, find: Findings): Promise<void> => directories(src, find, false);
/** A TIFF file: its next directory is a page, not a small preview. */
export const tiff = (src: Source, find: Findings): Promise<void> => directories(src, find, true);

async function directories(src: Source, find: Findings, pages: boolean): Promise<void> {
  await find.onBlock?.("exif", src);
  const head = view(await src.read(0, 8));
  const le = head.getUint16(0) === 0x4949;
  if ((!le && head.getUint16(0) !== 0x4d4d) || head.getUint16(2, le) !== 42) { find.unsure = true; return; }
  const seen = new Set<number>();
  let photo = false, raw = false;

  type Entry = { tag: number; type: number; raw: Uint8Array; at: number; length: number; number: number };
  async function entries(at: number): Promise<{ list: Entry[]; next: number }> {
    const count = view(await src.read(at, 2)).getUint16(0, le);
    const bytes = (await src.read(at + 2, count * 12 + 4)).slice();
    const v = view(bytes);
    const list = Array.from({ length: count }, (_, i): Entry => {
      const o = i * 12;
      const type = v.getUint16(o + 2, le);
      const length = (TYPE_SIZE[type] ?? 1) * v.getUint32(o + 4, le);
      const number = type === 3 ? v.getUint16(o + 8, le) : v.getUint32(o + 8, le);
      return { tag: v.getUint16(o, le), type, raw: bytes.subarray(o, o + 12), length, number, at: length > 4 ? v.getUint32(o + 8, le) : at + 2 + o + 8 };
    });
    // Some writers leave the last pointer out.
    return { list, next: bytes.length >= count * 12 + 4 ? v.getUint32(count * 12, le) : 0 };
  }

  async function wipePlace(at: number): Promise<void> {
    const { list } = await entries(at);
    for (const e of list) if (e.length > 4) find.wipe(src, e.at, e.length, MAX_GPS_VALUE);
    find.wipe(src, at, 2 + list.length * 12, MAX_GPS_VALUE);
  }

  /** The small preview can show what was cut off or painted over later. Every program can make a new one. */
  async function wipePreview(at: number): Promise<void> {
    if (at === 0 || seen.has(at)) return;
    seen.add(at);
    const { list, next } = await entries(at);
    const number = (tag: number) => list.find((e) => e.tag === tag)?.number ?? 0;
    for (const [from, length] of [[THUMB_AT, THUMB_LENGTH], [STRIP_AT, STRIP_LENGTH]] as const) if (number(from)) find.wipe(src, number(from), number(length), MAX_VALUE);
    for (const e of list) if (e.length > 4) find.wipe(src, e.at, e.length, MAX_VALUE);
    find.wipe(src, at, 2 + list.length * 12, MAX_VALUE);
    await wipePreview(next);
  }

  async function directory(at: number): Promise<void> {
    if (at === 0 || seen.has(at)) return;
    seen.add(at);
    const { list, next } = await entries(at);
    if (pages) {
      const has = (tag: number) => list.some((e) => e.tag === tag);
      photo ||= has(MAKE);
      raw ||= has(DNG_VERSION) || (has(SUB_IFDS) && has(EXIF_IFD));
      // Large previews, in the raw file of a camera (DNG, CR2, NEF) or behind the photo. In a scan such a page is a
      // smaller step of the same picture.
      if (raw || (photo && list.some((e) => e.tag === SUBFILE && e.number & 1))) find.unsure = true;
    }
    const kept: Entry[] = [];
    for (const e of list) {
      if (e.tag === GPS_IFD) await find.attempt(() => wipePlace(e.number));
      // Among them the camera maker's own notes. No one can read all of them, and they hold serial numbers and places.
      else if (!exifTagStays(e.tag, e.type) && !(raw && e.tag === MAKER_NOTE)) { // a raw file needs those notes for its colours
        const layers = e.tag === LAYERS && latin1(await src.read(e.at, LAYERS_ID.length)) === LAYERS_ID;
        if (e.length > 4) find.wipe(src, e.at, e.length, layers ? MAX_BLOCK : MAX_VALUE);
      } else kept.push(e);
    }
    const preview = pages ? 0 : next;
    if (preview) find.wipe(src, at + 2 + list.length * 12, 4, 4);
    if (kept.length < list.length) {
      const out = new Uint8Array(2 + list.length * 12);
      const v = view(out);
      v.setUint16(0, kept.length, le);
      kept.forEach((e, i) => out.set(e.raw, 2 + i * 12));
      v.setUint32(2 + kept.length * 12, next - preview, le);
      // Up to the old last pointer, which stays: a writer that left it out has other data there.
      find.replace(src, at, out);
    }
    const value = (tag: number) => kept.find((e) => e.tag === tag)?.number ?? 0;
    for (const e of kept) {
      const piece = [{ at: e.at, length: e.length }];
      if (e.tag === XMP) await cleanPieces(src, piece, xmp, find);
      else if (e.tag === IPTC) await cleanPieces(src, piece, iptc, find);
      else if (e.tag === PHOTOSHOP) await cleanPieces(src, piece, photoshop, find);
      else if (DIRECTORIES.has(e.tag)) {
        if (e.length <= 4) await find.attempt(() => directory(e.number));
        else {
          const list = view(await src.read(e.at, Math.min(e.length, 4096)));
          for (let i = 0; i + 4 <= list.byteLength; i += 4) await find.attempt(() => directory(list.getUint32(i, le)));
        }
      }
    }
    // An old kind of TIFF keeps its picture so, and that JPEG can hold its own EXIF.
    if (value(THUMB_AT) && value(THUMB_LENGTH)) {
      await find.attempt(async () => { await jpegHeader(part(src, value(THUMB_AT), value(THUMB_LENGTH)), find); });
    }
    if (preview) await find.attempt(() => wipePreview(preview));
    else await directory(next);
  }
  await directory(head.getUint32(4, le));
}

// — XMP, which is XML text —

export async function xmp(src: Source, find: Findings): Promise<void> {
  if (src.size > MAX_BLOCK) { find.unsure = true; return; }
  await find.onBlock?.("xmp", src);
  const text = latin1(await src.read(0, src.size));
  const blank = (from: number, to: number) => find.replace(src, from, new Uint8Array(to - from).fill(0x20));
  let left = "";
  let done = 0;
  const cut = (from: number, to: number) => { left += text.slice(done, from); done = to; blank(from, to); };

  const nameAt = /[\w:.-]+/y;
  const attribute = /\s+([\w:.-]+)\s*=\s*(?:"[^"]*"|'[^']*')/y;
  for (let at = text.indexOf("<"); at >= 0; at = text.indexOf("<", at)) {
    nameAt.lastIndex = ++at;
    const name = nameAt.exec(text)?.[0];
    if (name === undefined) continue; // an end tag, a comment or an instruction
    const goes = isPrivateName(name);
    const cuts: [number, number][] = [];
    let end = at + name.length;
    for (;;) {
      attribute.lastIndex = end;
      const m = attribute.exec(text);
      if (!m) break;
      if (isPrivateName(m[1]!)) cuts.push([end, attribute.lastIndex]);
      end = attribute.lastIndex;
    }
    if (!goes) { for (const c of cuts) cut(...c); at = end; continue; }
    const close = text.indexOf(">", end);
    if (close < 0) { cut(at - 1, text.length); find.unsure = true; break; }
    let stop = close + 1;
    if (text[close - 1] !== "/") {
      let endTag = text.indexOf(`</${name}`, stop);
      while (endTag >= 0 && !/[\s>]/.test(text[endTag + 2 + name.length] ?? ">")) endTag = text.indexOf(`</${name}`, endTag + 1); // a longer name
      stop = endTag < 0 ? 0 : text.indexOf(">", endTag) + 1;
      if (stop === 0) { cut(at - 1, text.length); find.unsure = true; break; }
    }
    cut(at - 1, stop);
    at = stop;
  }
  // What the walk did not take: broken XML, or letters of two bytes each.
  if (LEFT_OVER.test(left + text.slice(done))) find.unsure = true;
}

// — IPTC, and the Photoshop block that holds it —

export async function iptc(src: Source, find: Findings): Promise<void> {
  await find.onBlock?.("iptc", src);
  const bytes = await src.read(0, src.size);
  const v = view(bytes);
  const kept = new Uint8Array(bytes.length); // zeros after the last field end the list
  let to = 0;
  let at = 0;
  while (at < bytes.length && bytes[at] === 0x1c) {
    const length = v.getUint16(at + 3);
    if (length & 0x8000) { find.unsure = true; return; } // a field of more than 32 KB
    const end = at + 5 + length;
    if (end > bytes.length) { find.unsure = true; break; }
    if (!(bytes[at + 1] === 2 && IPTC_PRIVATE.has(bytes[at + 2]!))) { kept.set(bytes.subarray(at, end), to); to += end - at; }
    at = end;
  }
  if (to < at) { kept.set(bytes.subarray(at), to); find.replace(src, 0, kept); }
}

export async function photoshop(src: Source, find: Findings): Promise<void> {
  await find.onBlock?.("photoshop", src);
  const inside: Record<number, (s: Source, f: Findings) => Promise<void>> = { 0x0404: iptc, 0x0422: exif, 0x0424: xmp };
  let at = 0;
  while (at + 12 <= src.size) {
    const head = await src.read(at, 8);
    if (latin1(head.subarray(0, 4)) !== "8BIM") return;
    const id = view(head).getUint16(4);
    const data = at + 6 + ((head[6]! + 2) & ~1) + 4; // the name has a length byte, and an even size in all
    const length = view(await src.read(data - 4, 4)).getUint32(0);
    if (data + length > src.size) { find.unsure = true; return; }
    if (!PHOTOSHOP_STAYS.has(id)) {
      // Under this name every reader steps over it: it is kept for the plug-ins of Photoshop.
      find.replace(src, at + 4, Uint8Array.of(0x0f, 0xa0));
      find.wipe(src, data, length, MAX_BLOCK);
    }
    const walk = inside[id];
    if (walk) await find.attempt(() => walk(part(src, data, length), find));
    at = data + length + (length & 1);
  }
}

// — The front of a JPEG —

/** Photoshop's note for the web: a quality, a comment and a copyright. */
async function ducky(src: Source, find: Findings): Promise<void> {
  for (let at = 0; at + 4 <= src.size;) {
    const v = view(await src.read(at, 4));
    const tag = v.getUint16(0), length = v.getUint16(2);
    if (tag === 0) return;
    if (tag === 2) find.wipe(src, at + 4, length, 0xffff);
    at += 4 + length;
  }
}

/** The list of the pictures in this file (CIPA DC-007). The larger previews among them go, as the small one in the EXIF
 *  does. Positions count from the start of the list. A second view, or the brightness map of an HDR photo, stays. */
async function previews(src: Source, file: Source, find: Findings): Promise<void> {
  const head = view(await src.read(0, 8));
  const le = head.getUint16(0) === 0x4949;
  const at = head.getUint32(4, le);
  const count = view(await src.read(at, 2)).getUint16(0, le);
  for (let i = 0; i < count; i++) {
    const e = view(await src.read(at + 2 + i * 12, 12));
    if (e.getUint16(0, le) !== 0xb002) continue;
    const list = e.getUint32(8, le), end = list + e.getUint32(4, le);
    for (let k = list; k + 16 <= end; k += 16) {
      const v = view(await src.read(k, 16));
      const from = v.getUint32(8, le);
      if (((v.getUint32(0, le) >> 16) & 0xff) !== 1 || from === 0) continue;
      // An editor that kept this list and made a new file can leave other bytes there.
      if (latin1(await file.read(from, 3)) === "\xff\xd8\xff") find.wipe(file, from, v.getUint32(4, le), MAX_BLOCK);
      find.wipe(src, k + 4, 8, 8);
    }
  }
}

const EXIF_ID = "Exif\0", XMP_ID = "http://ns.adobe.com/xap/1.0/\0", MORE_XMP_ID = "http://ns.adobe.com/xmp/extension/\0", PHOTOSHOP_ID = "Photoshop 3.0\0";
/** The extension's own id, length and offset come after its name. */
const MORE_XMP_HEAD = MORE_XMP_ID.length + 40;

/** Clean every segment up to the picture. A segment that Archie does not know is emptied. Returns where the picture starts, or null when it was not reached. */
export async function jpegHeader(src: Source, find: Findings): Promise<number | null> {
  const more: { at: number; length: number; order: number }[] = [];
  const shop: { at: number; length: number }[] = [];
  const unknown: { at: number; length: number }[] = [];
  let measured = false;
  const credentials = new Set<string>();
  let picture: number | null = null;
  let at = 2;
  await find.attempt(async () => {
    for (;;) {
      const v = view(await src.read(at, 4));
      if (v.getUint8(0) !== 0xff) { find.unsure = true; return; }
      const marker = v.getUint8(1);
      if (marker === 0xff) { at++; continue; } // a fill byte
      if (marker === 0xda) { picture = at; return; }
      if (marker < 0xc0 || marker === 0xd9) { find.unsure = true; return; } // damaged, or the end and no picture
      const length = v.getUint16(2) - 2;
      if (length < 0) { find.unsure = true; return; }
      const data = at + 4;
      if (data + length > src.size) find.unsure = true; // cut short; clean what is there
      if (marker >= 0xe0 && marker <= 0xef) await segment(marker, data, length);
      else if (marker === 0xfe && length > 0 && data + length <= src.size) find.replace(src, data, new Uint8Array(length).fill(0x20)); // a comment
      at = data + length;
    }
  });
  async function segment(marker: number, data: number, length: number): Promise<void> {
    const id = latin1(await src.read(data, Math.min(length, 40)));
    const rest = (skip: number) => ({ at: data + skip, length: Math.max(0, length - skip) });
    const within = (skip: number) => part(src, data + skip, length - skip);
    if (marker === 0xe1 && id.startsWith(EXIF_ID)) await find.attempt(() => exif(within(6), find));
    else if (marker === 0xe1 && id.startsWith(XMP_ID)) await cleanPieces(src, [rest(XMP_ID.length)], xmp, find);
    else if (marker === 0xe1 && id.startsWith(MORE_XMP_ID)) {
      more.push({ ...rest(MORE_XMP_HEAD), order: view(await src.read(data + MORE_XMP_HEAD - 4, 4)).getUint32(0) });
    } else if (marker === 0xed && id.startsWith(PHOTOSHOP_ID)) shop.push(rest(PHOTOSHOP_ID.length));
    else if (marker === 0xe2 && id.startsWith("MPF\0")) await find.attempt(() => previews(within(4), part(src, data + 4), find));
    else if (marker === 0xe0 && id.startsWith("JFXX\0")) find.wipe(src, data + 5, length - 5, MAX_BLOCK); // a small preview
    else if (marker === 0xe0 && id.startsWith("JFIF\0")) {
      if (length > 14) find.wipe(src, data + 12, length - 12, MAX_BLOCK); // the same, with its size in front
    } else if (marker === 0xec && id.startsWith("Ducky")) await find.attempt(() => ducky(within(5), find));
    else if (marker === 0xeb && id.startsWith("JP") && (credentials.has(id.slice(2, 4)) || latin1(await src.read(data, Math.min(length, 80))).search(/c2pa|\x03cai\0/) >= 0)) {
      // Content Credentials: names, edits and small pictures, signed for bytes that are now others. `cai` is their first name. A long one has
      // several segments with one number.
      credentials.add(id.slice(2, 4));
      find.wipe(src, data, length, MAX_BLOCK);
    } else if ((marker === 0xeb && id.startsWith("JP")) || JPEG_PART.some(([m, start]) => m === marker && start.test(id))) {
      if (marker !== 0xe2 || !id.startsWith("ICC_PROFILE")) await lookForSigns(within(0), find);
    } else {
      unknown.push({ at: data, length });
      measured ||= MEASUREMENT.test(latin1(await src.read(data, Math.min(length, 80))));
    }
  }
  if (measured) find.unsure = true;
  else for (const p of unknown) find.clear(src, p.at, p.length);
  // Both can be longer than one segment, and a name can lie across the join.
  if (more.length > 0) await cleanPieces(src, more.sort((a, b) => a.order - b.order), xmp, find);
  if (shop.length > 0) await cleanPieces(src, shop, photoshop, find);
  return picture;
}
