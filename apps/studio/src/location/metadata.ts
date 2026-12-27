// The three ways a picture says where it was taken: EXIF, XMP and IPTC. Each function takes the place out and
// leaves the rest: orientation, colour, author, copyright and date.
//
// The length of a block never changes, so nothing after it has to move.
import { cleanPieces, latin1, part, lookForSigns, view, MAX_BLOCK, type Findings, type Source } from "./bytes.js";

// — EXIF, which is a TIFF file inside the picture —

const GPS_IFD = 0x8825, MAKER_NOTE = 0x927c;
const XMP = 0x02bc, IPTC = 0x83bb, PHOTOSHOP = 0x8649;
/** SubIFDs, EXIF and interoperability: more directories. */
const DIRECTORIES = new Set([0x014a, 0x8769, 0xa005]);
const THUMB_AT = 0x0201, THUMB_LENGTH = 0x0202;
const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

/** A place is a few numbers and names. */
const MAX_GPS_VALUE = 4096;
/** Also in a TIFF file, where a false length could name the picture. */
const MAX_MAKER_NOTE = 1024 * 1024;

export async function exif(src: Source, find: Findings): Promise<void> {
  const head = view(await src.read(0, 8));
  const le = head.getUint16(0) === 0x4949;
  if ((!le && head.getUint16(0) !== 0x4d4d) || head.getUint16(2, le) !== 42) { find.unsure = true; return; }
  const seen = new Set<number>();

  type Entry = { tag: number; raw: Uint8Array; at: number; length: number; number: number };
  async function entries(at: number): Promise<{ list: Entry[]; next: number }> {
    const count = view(await src.read(at, 2)).getUint16(0, le);
    const bytes = (await src.read(at + 2, count * 12 + 4)).slice();
    const v = view(bytes);
    const list = Array.from({ length: count }, (_, i): Entry => {
      const o = i * 12;
      const type = v.getUint16(o + 2, le);
      const length = (TYPE_SIZE[type] ?? 1) * v.getUint32(o + 4, le);
      const number = type === 3 ? v.getUint16(o + 8, le) : v.getUint32(o + 8, le);
      return { tag: v.getUint16(o, le), raw: bytes.subarray(o, o + 12), length, number, at: length > 4 ? v.getUint32(o + 8, le) : at + 2 + o + 8 };
    });
    // Some writers leave the last pointer out.
    return { list, next: bytes.length >= count * 12 + 4 ? v.getUint32(count * 12, le) : 0 };
  }

  async function wipePlace(at: number): Promise<void> {
    const { list } = await entries(at);
    for (const e of list) if (e.length > 4) find.wipe(src, e.at, e.length, MAX_GPS_VALUE);
    find.wipe(src, at, 2 + list.length * 12, MAX_GPS_VALUE);
  }

  async function directory(at: number): Promise<void> {
    if (at === 0 || seen.has(at)) return;
    seen.add(at);
    const { list, next } = await entries(at);
    const kept: Entry[] = [];
    for (const e of list) {
      if (e.tag === GPS_IFD) await find.attempt(() => wipePlace(e.number));
      // The camera maker's own notes. No one can read all of them, and some hold a place or a place name.
      else if (e.tag === MAKER_NOTE) { if (e.length > 4) find.wipe(src, e.at, e.length, MAX_MAKER_NOTE); }
      else kept.push(e);
    }
    if (kept.length < list.length) {
      const out = new Uint8Array(2 + list.length * 12);
      const v = view(out);
      v.setUint16(0, kept.length, le);
      kept.forEach((e, i) => out.set(e.raw, 2 + i * 12));
      v.setUint32(2 + kept.length * 12, next, le);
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
    // The small preview is a JPEG of its own, and can hold its own EXIF.
    if (value(THUMB_AT) && value(THUMB_LENGTH)) {
      await find.attempt(async () => { await jpegHeader(part(src, value(THUMB_AT), value(THUMB_LENGTH)), find); });
    }
    await directory(next);
  }
  await directory(head.getUint32(4, le));
}

// — XMP, which is XML text —

const PLACE = "gps\\w*|location(?:shown|created)?|latitude|longitude|altitude";
/** Names that say where. The second group also exists with other meanings, so those need a prefix. The
 *  author's own address has other names (`CiAdrCity`), and stays. */
const PLACE_NAME = new RegExp(`^(?:(?:(?!xmlns:)[\\w.-]+:)?(?:${PLACE}|location_\\w+)|(?!xmlns:)[\\w.-]+:(?:city|state|country|countrycode|sublocation|provincestate|shotlocation|absolutealtitude|relativealtitude))$`, "i");
export const isPlaceName = (name: string): boolean => PLACE_NAME.test(name);

const LEFT_OVER = /(?:\bgps\w*|:(?:city|state|country(?:code)?|provincestate|(?:sub|shot)?location\w*))\s*[=>]|g\0p\0s\0/i;

export async function xmp(src: Source, find: Findings): Promise<void> {
  if (src.size > MAX_BLOCK) { find.unsure = true; return; }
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
    const place = isPlaceName(name);
    const cuts: [number, number][] = [];
    let end = at + name.length;
    for (;;) {
      attribute.lastIndex = end;
      const m = attribute.exec(text);
      if (!m) break;
      if (isPlaceName(m[1]!)) cuts.push([end, attribute.lastIndex]);
      end = attribute.lastIndex;
    }
    if (!place) { for (const c of cuts) cut(...c); at = end; continue; }
    const close = text.indexOf(">", end);
    if (close < 0) { cut(at - 1, text.length); find.unsure = true; break; }
    let stop = close + 1;
    if (text[close - 1] !== "/") {
      const endTag = text.indexOf(`</${name}`, stop);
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

/** Content location code and name, city, sublocation, state, country code and country. */
const IPTC_PLACE = new Set([26, 27, 90, 92, 95, 100, 101]);

export async function iptc(src: Source, find: Findings): Promise<void> {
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
    if (!(bytes[at + 1] === 2 && IPTC_PLACE.has(bytes[at + 2]!))) { kept.set(bytes.subarray(at, end), to); to += end - at; }
    at = end;
  }
  if (to < at) { kept.set(bytes.subarray(at), to); find.replace(src, 0, kept); }
}

export async function photoshop(src: Source, find: Findings): Promise<void> {
  const inside: Record<number, (s: Source, f: Findings) => Promise<void>> = { 0x0404: iptc, 0x0422: exif, 0x0424: xmp };
  let at = 0;
  while (at + 12 <= src.size) {
    const head = await src.read(at, 8);
    if (latin1(head.subarray(0, 4)) !== "8BIM") return;
    const id = view(head).getUint16(4);
    const data = at + 6 + ((head[6]! + 2) & ~1) + 4; // the name has a length byte, and an even size in all
    const length = view(await src.read(data - 4, 4)).getUint32(0);
    if (data + length > src.size) { find.unsure = true; return; }
    const walk = inside[id];
    if (walk) await find.attempt(() => walk(part(src, data, length), find));
    at = data + length + (length & 1);
  }
}

// — The front of a JPEG —

const EXIF_ID = "Exif\0", XMP_ID = "http://ns.adobe.com/xap/1.0/\0", MORE_XMP_ID = "http://ns.adobe.com/xmp/extension/\0", PHOTOSHOP_ID = "Photoshop 3.0\0";
/** The extension's own id, length and offset come after its name. */
const MORE_XMP_HEAD = MORE_XMP_ID.length + 40;

/** Clean every segment up to the picture. Returns where the picture starts, or null when it was not reached. */
export async function jpegHeader(src: Source, find: Findings): Promise<number | null> {
  const more: { at: number; length: number; order: number }[] = [];
  const shop: { at: number; length: number }[] = [];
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
    } else if (marker === 0xed && id.startsWith("Photoshop")) shop.push(rest(PHOTOSHOP_ID.length));
    else if (/II\*\0|MM\0\*/.test(id)) find.unsure = true; // EXIF under a name that Archie does not know
    else if (!id.startsWith("ICC_PROFILE")) await lookForSigns(within(0), find);
  }
  // Both can be longer than one segment, and a name can lie across the join.
  if (more.length > 0) await cleanPieces(src, more.sort((a, b) => a.order - b.order), xmp, find);
  if (shop.length > 0) await cleanPieces(src, shop, photoshop, find);
  return picture;
}
