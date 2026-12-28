// A picture that Archie draws again keeps its credits.
//
// A canvas writes pixels only, so a photo that was turned upright, made smaller or converted had lost its creator,
// copyright, credit, licence, title, caption and date. This puts them back from the file that it was drawn from.
//
// Only text about the photo and its rights comes over. What describes the old file does not: orientation, width and
// height, colour profile, the small preview, brightness maps and the pictures behind the photo are wrong for the new
// pixels. The blocks are written anew from a list of names and then cleaned by the rules of what-stays.ts, so a field
// that is on neither list cannot get out through here.
//
// Prior art: ImageMagick's -auto-orient and sharp's autoOrient with keepMetadata turn the pixels, keep the profiles and
// reset the orientation. WordPress keeps EXIF, IPTC and XMP when Imagick makes the smaller copy (strip_meta in
// class-wp-image-editor-imagick.php) and loses them with GD, whose imagejpeg() writes pixels only, as a canvas does.
// The IPTC tests sites for this loss (embeddedmetadata.org), and 17 USC 1202 and Directive 2001/29/EC art. 7 are about it.
import { blobSource, bytesSource, cleanBytes, Findings, fromLatin1, join, latin1, utf8, view, type Source, type Walk } from "./bytes.js";
import { pngChunk } from "./containers.js";
import { exif, photoshop, xmp } from "./metadata.js";
import { canSlice, look, readLater } from "./without-private-data.js";

// — What comes over —

/** Caption, camera, date, artist, copyright, and Windows' title, author, keywords and subject. */
const EXIF_MAIN = new Set([0x010e, 0x010f, 0x0110, 0x0132, 0x013b, 0x8298, 0x9c9b, 0x9c9d, 0x9c9e, 0x9c9f]);
/** Dates with their fractions and time zones, lens, title and photographer. */
const EXIF_PHOTO = new Set([0x9003, 0x9004, 0x9010, 0x9011, 0x9012, 0x9290, 0x9291, 0x9292, 0xa433, 0xa434, 0xa436, 0xa437]);
const TEXT_TYPES = new Set([1, 2, 7, 129]);

/** Title, keywords, instructions, dates, creator and job, headline, credit, source, copyright and caption. */
const IPTC = new Set([5, 25, 40, 55, 60, 62, 63, 80, 85, 105, 110, 115, 116, 120]);
const RIGHTS_MARK = 0x040a, RIGHTS_URL = 0x040b;

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
/** Families of names in XMP by their address, because a file can give them any prefix. */
const XMP: Record<string, { uri: string; names: RegExp }> = {
  dc: { uri: "http://purl.org/dc/elements/1.1/", names: /^(?:creator|contributor|publisher|rights|title|description|subject|date|source|language)$/ },
  xmpRights: { uri: "http://ns.adobe.com/xap/1.0/rights/", names: /./ },
  photoshop: { uri: "http://ns.adobe.com/photoshop/1.0/", names: /^(?:Credit|Source|Headline|AuthorsPosition|Instructions|DateCreated)$/ },
  plus: { uri: "http://ns.useplus.org/ldf/xmp/1.0/", names: /./ },
  cc: { uri: "http://creativecommons.org/ns#", names: /./ },
  Iptc4xmpCore: { uri: "http://iptc.org/std/Iptc4xmpCore/1.0/xmlns/", names: /^(?:CreatorContactInfo|AltTextAccessibility|ExtDescrAccessibility)$/ },
  Iptc4xmpExt: { uri: "http://iptc.org/std/Iptc4xmpExt/2008-02-29/", names: /^(?:ArtworkOrObject|DigitalSourceType)$/ },
  xmp: { uri: "http://ns.adobe.com/xap/1.0/", names: /^CreateDate$/ },
  tiff: { uri: "http://ns.adobe.com/tiff/1.0/", names: /^(?:Artist|Copyright|ImageDescription|Make|Model)$/ },
  exif: { uri: "http://ns.adobe.com/exif/1.0/", names: /^DateTime(?:Original|Digitized)$/ },
  exifEX: { uri: "http://cipa.jp/exif/1.0/", names: /^Lens(?:Make|Model)$/ },
  aux: { uri: "http://ns.adobe.com/exif/1.0/aux/", names: /^Lens$/ },
};
const FAMILY = new Map(Object.values(XMP).map(({ uri, names }) => [uri, names]));

/** Where IPTC fields, and the text of a PNG, go in XMP: the IPTC's own mapping. A WebP has no place for either. */
type Shape = "Seq" | "Bag" | "Alt" | "text" | "date";
const IPTC_TO_XMP = new Map<number, readonly [name: string, shape: Shape]>([
  [5, ["dc:title", "Alt"]], [25, ["dc:subject", "Bag"]], [40, ["photoshop:Instructions", "text"]], [55, ["photoshop:DateCreated", "date"]],
  [80, ["dc:creator", "Seq"]], [85, ["photoshop:AuthorsPosition", "text"]], [105, ["photoshop:Headline", "text"]], [110, ["photoshop:Credit", "text"]],
  [115, ["photoshop:Source", "text"]], [116, ["dc:rights", "Alt"]], [120, ["dc:description", "Alt"]],
]);
const FIELD_TO_XMP: Record<string, readonly [name: string, shape: Shape]> = {
  title: ["dc:title", "Alt"], author: ["dc:creator", "Seq"], artist: ["dc:creator", "Seq"], copyright: ["dc:rights", "Alt"], description: ["dc:description", "Alt"],
};

/** A segment of a JPEG holds 65,533 bytes. Of more than this the longest fields stay behind, so the credits do not. */
const MAX_BYTES = 60_000;
/** Larger XMP is a depth map or another picture as text. */
const MAX_XMP = 4 * 1024 * 1024;

// — Reading —

interface Value { type: number; bytes: Uint8Array }
/** One property as XML, one character for each byte, and the prefixes it uses. */
interface Property { key: string; xml: string; prefixes: [prefix: string, uri: string][] }
interface Field { tag: number; bytes: Uint8Array }

class Credits {
  readonly main = new Map<number, Value>();
  readonly photo = new Map<number, Value>();
  readonly xmp: Property[] = [];
  /** The same as `xmp`, made from fields that not every file can hold. */
  readonly named: Property[] = [];
  iptc: Field[] = [];
  rights: Field[] = [];

  get none(): boolean { return this.main.size + this.photo.size + this.xmp.length + this.named.length + this.iptc.length + this.rights.length === 0; }

  add(to: Property[], more: Property[]): void {
    for (const p of more) if (!to.some((q) => q.key === p.key)) to.push(p);
  }
}

async function creditsOf(src: Source): Promise<Credits> {
  const found = new Credits();
  const take = async (kind: string, block: Source, name = ""): Promise<void> => {
    if (kind === "exif") await readExif(block, found);
    else if (kind === "xmp" && block.size <= MAX_XMP) found.add(found.xmp, properties(oneByte(await block.read(0, block.size))));
    else if (kind === "iptc" && found.iptc.length === 0) await readIptc(block, found);
    else if (kind === "photoshop") await readRights(block, found);
    else if (kind === "field") {
      const to = FIELD_TO_XMP[name.trim().toLowerCase()];
      if (to && block.size <= MAX_BYTES) found.add(found.named, property(to, [new TextDecoder().decode(await block.read(0, block.size))]));
    }
  };
  // The walk that finds private data also knows where each kind of file keeps its data.
  await look(src, new Findings(async (...block) => {
    // A damaged block is left out, and the walk goes on to the next one.
    try { await take(...block); } catch (e) { if (!(e instanceof RangeError)) throw e; }
  }));
  return found;
}

async function readExif(src: Source, to: Credits): Promise<void> {
  const head = view(await src.read(0, 8));
  const le = head.getUint16(0) === 0x4949;
  const directory = async (at: number, wanted: ReadonlySet<number>, into: Map<number, Value>): Promise<number> => {
    const count = view(await src.read(at, 2)).getUint16(0, le);
    const entries = view((await src.read(at + 2, count * 12)).slice());
    let photo = 0;
    for (let o = 0; o + 12 <= entries.byteLength; o += 12) {
      const tag = entries.getUint16(o, le), type = entries.getUint16(o + 2, le), length = entries.getUint32(o + 4, le);
      if (tag === 0x8769) photo = entries.getUint32(o + 8, le);
      if (!wanted.has(tag) || into.has(tag) || !TEXT_TYPES.has(type) || length > MAX_BYTES) continue;
      const bytes = (await src.read(length > 4 ? entries.getUint32(o + 8, le) : at + 2 + o + 8, length)).slice();
      if (bytes.length === length && bytes.some((b) => b !== 0 && b !== 0x20)) into.set(tag, { type, bytes });
    }
    return photo;
  };
  const photo = await directory(head.getUint32(4, le), EXIF_MAIN, to.main);
  if (photo) await directory(photo, EXIF_PHOTO, to.photo);
}

async function readIptc(src: Source, to: Credits): Promise<void> {
  const bytes = (await src.read(0, src.size)).slice();
  const v = view(bytes);
  let unicode = false;
  const fields: Field[] = [];
  for (let at = 0; at + 5 <= bytes.length && bytes[at] === 0x1c;) {
    const record = bytes[at + 1]!, tag = bytes[at + 2]!, length = v.getUint16(at + 3), end = at + 5 + length;
    if (length & 0x8000 || end > bytes.length) break;
    const value = bytes.subarray(at + 5, end);
    if (record === 1 && tag === 90) unicode = latin1(value) === "\x1b%G";
    if (record === 2 && IPTC.has(tag) && length > 0) fields.push({ tag, bytes: value });
    at = end;
  }
  if (fields.length === 0) return;
  const text = (b: Uint8Array): string => {
    if (!unicode) try { return new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return new TextDecoder("windows-1252").decode(b); }
    return new TextDecoder().decode(b);
  };
  for (const [tag, name] of IPTC_TO_XMP) to.add(to.named, property(name, fields.filter((f) => f.tag === tag).map((f) => text(f.bytes))));
  // Written again as UTF-8, so that one mark is right for every field.
  to.iptc = fields.map((f) => ({ tag: f.tag, bytes: utf8(text(f.bytes)) }));
}

async function readRights(src: Source, to: Credits): Promise<void> {
  if (to.rights.length > 0) return;
  for (let at = 0; at + 12 <= src.size;) {
    const head = await src.read(at, 8);
    if (latin1(head.subarray(0, 4)) !== "8BIM") return;
    const tag = view(head).getUint16(4), nameLength = head[6]!;
    const data = at + 6 + ((nameLength + 2) & ~1) + 4;
    const length = view(await src.read(data - 4, 4)).getUint32(0);
    if ((tag === RIGHTS_MARK || tag === RIGHTS_URL) && length > 0 && length <= 4096) {
      const bytes = (await src.read(data, length)).slice();
      if (bytes.length < length) return;
      to.rights.push({ tag, bytes });
      if (tag === RIGHTS_URL) to.add(to.named, property(["xmpRights:WebStatement", "text"], [new TextDecoder().decode(bytes)]));
    }
    at = data + length + (length & 1);
  }
}

// — XMP. Two parts of Archie read it, because the other one must also clean XML that is damaged, and this one must not
//   pass such XML on —

const XML = /<!--[^]*?-->|<\?[^]*?\?>|<!\[CDATA\[[^]*?\]\]>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|</g;
const ATTRIBUTE = /([\w:.-]+)\s*=\s*("[^"<]*"|'[^'<]*')/g;
/** Letters that XML does not allow, and names that only a DTD could explain. */
const BAD_TEXT = /[\0-\x08\x0b\x0c\x0e-\x1f]|&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i;

/** XMP as UTF-8, one character for each byte. It may also be UTF-16. */
function oneByte(xmp: Uint8Array): string {
  const wide = /^(?:\xfe\xff|\0<)/.test(latin1(xmp.subarray(0, 2))) ? "utf-16be" : /^(?:\xff\xfe|<\0)/.test(latin1(xmp.subarray(0, 2))) ? "utf-16le" : null;
  return latin1(wide ? utf8(new TextDecoder(wide).decode(xmp)) : xmp);
}

/** The properties of an XMP document that come over. None when it is not whole. */
function properties(s: string): Property[] {
  const out: Property[] = [];
  const open: { name: string; is: string; ns: ReadonlyMap<string, string> }[] = [];
  let inside: { depth: number; from: number; key: string | null; ns: ReadonlyMap<string, string>; bad: boolean } | null = null;
  const full = (name: string, ns: ReadonlyMap<string, string>): string => (ns.get(name.slice(0, name.indexOf(":"))) ?? "") + name.slice(name.indexOf(":") + 1);
  /** `address name`, or null when the property stays behind. */
  const keyOf = (name: string, ns: ReadonlyMap<string, string>): string | null => {
    const uri = ns.get(name.slice(0, name.indexOf(":"))) ?? "", local = name.slice(name.indexOf(":") + 1);
    return FAMILY.get(uri)?.test(local) ? `${uri} ${local}` : null;
  };
  const keep = (key: string, text: string, ns: ReadonlyMap<string, string>): void => {
    const xml = text.replace(/<!--[^]*?-->|<\?[^]*?\?>/g, "");
    if (BAD_TEXT.test(xml)) return;
    const used = new Set(Array.from(xml.matchAll(/(?:<\/?|\s)([\w.-]+):/g), (m) => m[1]!));
    out.push({ key, xml, prefixes: [...used].flatMap((p) => (ns.has(p) ? [[p, ns.get(p)!] as [string, string]] : [])) });
  };
  for (const m of s.matchAll(XML)) {
    const [all, ends, name, attributes = "", alone] = m;
    if (name === undefined) { if (all === "<") return []; continue; }
    if (open.length > 64) return [];
    // XMP has no name without a prefix, and the rules for private data go by names with one.
    if (!name.includes(":")) { if (!inside) return []; inside.bad = true; }
    if (ends) {
      if (open.pop()?.name !== name) return [];
    } else {
      const above = open.at(-1);
      const list = Array.from(attributes.matchAll(ATTRIBUTE), (a) => [a[1]!, a[2]!.slice(1, -1)] as const);
      const declared = list.filter(([n]) => n.startsWith("xmlns:"));
      const ns = declared.length > 0 ? new Map([...(above?.ns ?? []), ...declared.map(([n, v]) => [n.slice(6), v] as const)]) : above?.ns ?? new Map<string, string>();
      const is = full(name, ns);
      if (is === `${RDF}Description` && above?.is === `${RDF}RDF`) {
        // A short value can stand as an attribute.
        for (const [n, v] of list) { const key = n.includes(":") ? keyOf(n, ns) : null; if (key) keep(key, `<${n}>${v.replaceAll(">", "&gt;")}</${n}>`, ns); }
      } else if (!inside && above?.is === `${RDF}Description` && open.at(-2)?.is === `${RDF}RDF`) {
        inside = { depth: open.length, from: m.index, key: keyOf(name, ns), ns: above.ns, bad: false };
      }
      if (inside && list.some(([n]) => !n.includes(":"))) inside.bad = true;
      if (!alone) open.push({ name, is, ns });
    }
    if (inside && open.length === inside.depth) {
      if (inside.key && !inside.bad) keep(inside.key, s.slice(inside.from, m.index + all.length), inside.ns);
      inside = null;
    }
  }
  return open.length === 0 ? out : [];
}

/** A property from plain text. */
function property([name, shape]: readonly [string, Shape], values: string[]): Property[] {
  const [prefix, local] = name.split(":") as [string, string];
  const texts = values.map((t) => t.replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, "").trim()).filter(Boolean)
    .map((t) => latin1(utf8(t.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"))));
  if (texts.length === 0) return [];
  const uri = XMP[prefix]!.uri;
  const items = (shape === "Alt" ? texts.slice(0, 1) : texts).map((t) => `<rdf:li${shape === "Alt" ? ' xml:lang="x-default"' : ""}>${t}</rdf:li>`).join("");
  const inner = shape === "text" ? texts[0]! : shape === "date" ? texts[0]!.replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3") : `<rdf:${shape}>${items}</rdf:${shape}>`;
  return [{ key: `${uri} ${local}`, xml: `<${name}>${inner}</${name}>`, prefixes: [[prefix, uri]] }];
}

// — Writing —

/** As many as there is room for. The longest go first. */
function fitting<T>(list: readonly T[], size: (one: T) => number): T[] {
  const kept = new Set(list);
  let total = list.reduce((n, one) => n + size(one), 0);
  for (const one of [...list].sort((a, b) => size(b) - size(a))) {
    if (total <= MAX_BYTES) break;
    kept.delete(one);
    total -= size(one);
  }
  return list.filter((one) => kept.has(one));
}

/** The block without private data. Null when that cannot be said for certain. */
async function cleaned(block: Uint8Array<ArrayBuffer>, walk: Walk): Promise<Uint8Array<ArrayBuffer> | null> {
  const find = new Findings();
  const out = await cleanBytes(block, walk, find);
  return find.unsure ? null : out ?? block;
}

const u16 = (n: number): Uint8Array<ArrayBuffer> => Uint8Array.of(n >> 8, n);
const u32 = (n: number): Uint8Array<ArrayBuffer> => Uint8Array.of(n >>> 24, n >> 16, n >> 8, n);

async function exifBlock(c: Credits): Promise<Uint8Array<ArrayBuffer> | null> {
  if (c.main.size + c.photo.size === 0) return null;
  const all = [...[...c.main].map(([tag, v]) => ({ tag, ...v, main: true })), ...[...c.photo].map(([tag, v]) => ({ tag, ...v, main: false }))];
  const kept = fitting(all, (e) => e.bytes.length + 13);
  const main = kept.filter((e) => e.main), photo = kept.filter((e) => !e.main);
  if (photo.length > 0) photo.push({ tag: 0x9000, type: 7, bytes: fromLatin1("0232"), main: false }); // the version that EXIF asks for
  const directory = (entries: typeof all, at: number): Uint8Array<ArrayBuffer> => {
    const values: Uint8Array[] = [];
    let free = at + 2 + entries.length * 12 + 4;
    const rows = entries.sort((a, b) => a.tag - b.tag).map(({ tag, type, bytes }) => {
      const padded = join([bytes, new Uint8Array(bytes.length <= 4 ? 4 - bytes.length : bytes.length & 1)]);
      const inline = bytes.length <= 4;
      const row = join([u16(tag), u16(type), u32(type === 4 ? 1 : bytes.length), inline ? padded : u32(free)]);
      if (!inline) { values.push(padded); free += padded.length; }
      return row;
    });
    return join([u16(entries.length), ...rows, u32(0), ...values]);
  };
  const head = join([fromLatin1("MM"), u16(42), u32(8)]);
  if (photo.length === 0) return cleaned(join([head, directory(main, 8)]), exif);
  const withPhotoAt = (at: number) => directory([...main, { tag: 0x8769, type: 4, bytes: u32(at), main: true }], 8);
  const at = 8 + withPhotoAt(0).length;
  return cleaned(join([head, withPhotoAt(at), directory(photo, at)]), exif);
}

async function xmpBlock(c: Credits, named: boolean): Promise<Uint8Array<ArrayBuffer> | null> {
  const list = [...c.xmp];
  if (named) c.add(list, c.named);
  const prefixes = new Map([["rdf", RDF]]);
  const kept = fitting(list, (p) => p.xml.length + p.prefixes.reduce((n, [a, b]) => n + a.length + b.length + 10, 0)).filter((p) => {
    if (p.prefixes.some(([a, uri]) => (prefixes.get(a) ?? uri) !== uri)) return false; // one prefix for two families
    for (const [a, uri] of p.prefixes) prefixes.set(a, uri);
    return true;
  });
  if (kept.length === 0) return null;
  const names = [...prefixes].map(([a, uri]) => ` xmlns:${a}="${uri}"`).join("");
  return cleaned(fromLatin1(`<?xpacket begin="\xef\xbb\xbf" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF${names}><rdf:Description rdf:about="">${kept.map((p) => p.xml).join("")}</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="r"?>`), xmp);
}

async function iptcBlock(c: Credits): Promise<Uint8Array<ArrayBuffer> | null> {
  const part = (tag: number, bytes: Uint8Array) => join([fromLatin1("8BIM"), u16(tag), u16(0), u32(bytes.length), bytes, new Uint8Array(bytes.length & 1)]);
  const field = (record: number, tag: number, bytes: Uint8Array) => join([Uint8Array.of(0x1c, record, tag), u16(bytes.length), bytes]);
  // A field of more than 32 KB needs another kind of length.
  const kept = fitting(c.iptc.filter((f) => f.bytes.length < 0x8000), (f) => f.bytes.length + 5);
  const list = join([field(1, 90, fromLatin1("\x1b%G")), field(2, 0, u16(4)), ...kept.map((f) => field(2, f.tag, f.bytes))]);
  const parts = [...(kept.length > 0 ? [part(0x0404, list)] : []), ...c.rights.map((r) => part(r.tag, r.bytes))];
  return parts.length > 0 ? cleaned(join(parts), photoshop) : null;
}

/** Note where the blocks go in `picture`. No note = a kind of picture that Archie does not write. */
async function place(picture: Source, c: Credits, find: Findings): Promise<void> {
  const head = await picture.read(0, 32);
  const start = latin1(head);
  if (start.startsWith("\xff\xd8\xff")) {
    const segment = (marker: number, id: string, block: Uint8Array | null) => (block && block.length + id.length <= 0xfffd ? [Uint8Array.of(0xff, marker), u16(block.length + id.length + 2), fromLatin1(id), block] : []);
    const parts = [
      ...segment(0xe1, "Exif\0\0", await exifBlock(c)),
      ...segment(0xe1, "http://ns.adobe.com/xap/1.0/\0", await xmpBlock(c, false)),
      ...segment(0xed, "Photoshop 3.0\0", await iptcBlock(c)),
    ];
    if (parts.length > 0) find.replace(picture, head[3] === 0xe0 ? 4 + view(head).getUint16(4) : 2, join(parts), 0); // JFIF comes first
  } else if (start.startsWith("\x89PNG") && start.slice(12, 16) === "IHDR") {
    const e = await exifBlock(c), x = await xmpBlock(c, true);
    const parts = [...(e ? [pngChunk("eXIf", e)] : []), ...(x ? [pngChunk("iTXt", join([fromLatin1("XML:com.adobe.xmp\0\0\0\0\0"), x]))] : [])];
    if (parts.length > 0) find.replace(picture, 33, join(parts), 0);
  } else if (/^RIFF[^]{4}WEBPVP8[ LX]/.test(start)) {
    const e = await exifBlock(c), x = await xmpBlock(c, true);
    if (!e && !x) return;
    const v = view(head);
    const end = 8 + v.getUint32(4, true);
    if (end > picture.size) return;
    const little = (n: number, size: number) => Uint8Array.from({ length: size }, (_, i) => n >>> (8 * i));
    const chunk = (type: string, data: Uint8Array) => join([fromLatin1(type), little(data.length, 4), data, new Uint8Array(data.length & 1)]);
    const more = join([...(e ? [chunk("EXIF", e)] : []), ...(x ? [chunk("XMP ", x)] : [])]);
    const flags = (e ? 0x08 : 0) | (x ? 0x04 : 0);
    let front = 0;
    if (start[15] === "X") find.replace(picture, 20, Uint8Array.of(head[20]! | flags));
    else {
      // The simple form has no place for more than the picture. The extended one says its size in front.
      const lossless = start[15] === "L";
      const bits = v.getUint32(21, true);
      const width = lossless ? (bits & 0x3fff) + 1 : v.getUint16(26, true) & 0x3fff;
      const height = lossless ? ((bits >>> 14) & 0x3fff) + 1 : v.getUint16(28, true) & 0x3fff;
      const extended = chunk("VP8X", join([little(flags | (lossless && (bits >>> 28) & 1 ? 0x10 : 0), 4), little(width - 1, 3), little(height - 1, 3)]));
      front = extended.length;
      find.replace(picture, 12, extended, 0);
    }
    find.replace(picture, 4, little(end - 8 + front + more.length, 4));
    find.replace(picture, end, more, 0);
  }
}

// — The one way in —

type Kept = Blob | (() => Promise<Blob | null>);
const sourceOf = async (file: Blob): Promise<Source> => canSlice(file) ? blobSource(file) : bytesSource(new Uint8Array(await file.arrayBuffer()));

/**
 * `picture` with the credits of the file it was drawn from: the first of `from` that has any. The pixels stay as they
 * are. A picture that has credits of its own comes back untouched, and so does one for which there is nothing to add.
 *
 * It never fails, because a picture without its text is better than no picture.
 */
export async function withCredits(picture: Blob, ...from: Kept[]): Promise<Blob> {
  try {
    const src = await sourceOf(picture);
    if (!(await creditsOf(src)).none) return picture;
    for (const one of from) {
      const file = typeof one === "function" ? await one() : one;
      if (!file) continue;
      const credits = await creditsOf(await sourceOf(file));
      if (credits.none) continue;
      const find = new Findings();
      await place(src, credits, find);
      if (!find.found) return picture;
      if (canSlice(picture)) return new Blob(find.parts<Blob>(picture.size, (a, b) => picture.slice(a, b)), { type: picture.type });
      return readLater("", find.size(picture.size), async () => find.apply(new Uint8Array(await picture.arrayBuffer())));
    }
  } catch (e) {
    console.warn("a picture was drawn again without its credits", e);
  }
  return picture;
}
