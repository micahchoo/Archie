import { expect, it } from "vitest";
import { readExifCaptureDate, readExifOrientation } from "@render/core";
import { count, DRAWN, fixture, placeIn } from "./evidence.js";
import { withCredits } from "./credits.js";
import { withoutPrivateData } from "./without-private-data.js";

const blob = (bytes: Uint8Array | string): Blob => new Blob([bytes as BlobPart]);
const bytesOf = async (b: Blob) => Buffer.from(await b.arrayBuffer());
const u16 = (n: number) => [n >> 8, n & 255];
const text = (s: string) => [...Buffer.from(s, "utf8")];
/** A JPEG that has only these segments. */
const jpegWith = (...segments: [marker: number, body: number[]][]): Uint8Array<ArrayBuffer> =>
  Uint8Array.from([0xff, 0xd8, ...segments.flatMap(([m, b]) => [0xff, m, ...u16(b.length + 2), ...b]), ...DRAWN.jpg.subarray(2)]);
const NAMES = 'xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:tiff="http://ns.adobe.com/tiff/1.0/" xmlns:exif="http://ns.adobe.com/exif/1.0/" xmlns:plus="http://ns.useplus.org/ldf/xmp/1.0/"';
const packet = (inside: string, attributes = "") => `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF ${NAMES}><rdf:Description rdf:about="" ${attributes}>${inside}</rdf:Description></rdf:RDF></x:xmpmeta>`;
const CREATOR = "<dc:creator><rdf:Seq><rdf:li>Ada Example</rdf:li></rdf:Seq></dc:creator>";
const xmpOf = (xml: string | number[]): Uint8Array<ArrayBuffer> => jpegWith([0xe1, [...text("http://ns.adobe.com/xap/1.0/\0"), ...(typeof xml === "string" ? text(xml) : xml)]]);
const iptcOf = (...fields: [tag: number, value: number[]][]) => {
  const list = fields.flatMap(([tag, value]) => [0x1c, 2, tag, ...u16(value.length), ...value]);
  return jpegWith([0xed, [...text("Photoshop 3.0\x008BIM"), 4, 4, 0, 0, 0, 0, ...u16(list.length), ...list]]);
};
const JPG = () => blob(DRAWN.jpg);

const KINDS = Object.keys(DRAWN) as (keyof typeof DRAWN)[];
const SOURCES = ["owner.jpg", "owner.png", "owner.tif", "owner.webp", "owner.heic"];

it.each(KINDS.flatMap((kind) => SOURCES.map((from) => [kind, from] as const)))("a %s that was drawn from %s has its credits, and nothing private", async (kind, from) => {
  const drawn = DRAWN[kind];
  const out = await bytesOf(await withCredits(blob(drawn), blob(fixture(from))));
  for (const line of ["KEEP creator", "KEEP rights", "KEEP credit", "KEEP plusowner", "https://KEEP.example/licence", "KEEP description", "KEEP artist", "KEEP copyright"]) {
    if (count(fixture(from), line) > 0) expect([line, count(out, line) > 0]).toEqual([line, true]);
  }
  expect(count(out, "KEEP")).toBeGreaterThan(5);
  expect(count(out, "SECRET")).toBe(0);
  const again = await withoutPrivateData(blob(out), "x", () => { throw new Error("unsure"); });
  expect((await bytesOf(again)).equals(out)).toBe(true);
  // What describes the old file stays behind: its turn, its size, its small preview.
  expect([1, null]).toContain(readExifOrientation(Uint8Array.from(out).buffer));
  expect(count(out, "\xff\xd8\xff")).toBe(kind === "jpg" ? 1 : 0);
  // The new pixels are all there, in one piece.
  const pixels = kind === "jpg" ? drawn.subarray(20) : kind === "png" ? drawn.subarray(33) : drawn.subarray(12);
  expect(out.includes(pixels)).toBe(true);
});

it("the date of the photo comes over", async () => {
  const out = await bytesOf(await withCredits(JPG(), blob(fixture("owner.jpg"))));
  expect(readExifCaptureDate(Uint8Array.from(out).buffer)).toEqual(readExifCaptureDate(Uint8Array.from(fixture("owner.jpg")).buffer));
});

it.each(["phone.jpg", "geo.png", "geo.webp", "geo.tif", "geo.avif", "imagemagick.png"])("the place in %s stays behind", async (name) => {
  const out = await bytesOf(await withCredits(JPG(), blob(fixture(name))));
  expect(count(out, "Ada Example")).toBeGreaterThan(0);
  expect(placeIn(out)).toEqual([]);
});

it("what XMP says about the old pixels stays behind, and a short value that is an attribute comes over", async () => {
  const xml = packet(`${CREATOR}<tiff:Orientation>6</tiff:Orientation><exif:PixelXDimension>4000</exif:PixelXDimension>`, 'tiff:Orientation="6" tiff:ImageWidth="4000" tiff:Artist="Ada &amp; Bo"');
  const out = (await bytesOf(await withCredits(JPG(), blob(xmpOf(xml))))).toString("latin1");
  expect(out).toContain("Ada Example");
  expect(out).toContain("<tiff:Artist>Ada &amp; Bo</tiff:Artist>");
  expect(out).not.toMatch(/Orientation|ImageWidth|PixelXDimension/);
});

it("XMP in more than one segment, and in UTF-16", async () => {
  const more = packet(CREATOR);
  const at = more.indexOf("Example");
  const piece = (from: number, to?: number): [number, number[]] => [0xe1, [...text(`http://ns.adobe.com/xmp/extension/\0${"0".repeat(32)}`), 0, 0, ...u16(more.length), 0, 0, ...u16(from), ...text(more.slice(from, to))]];
  const main: [number, number[]] = [0xe1, [...text("http://ns.adobe.com/xap/1.0/\0"), ...text(packet("<dc:source>an album</dc:source>"))]];
  const long = await bytesOf(await withCredits(JPG(), blob(jpegWith(main, piece(at), piece(0, at)))));
  expect([count(long, "Ada Example"), count(long, "an album")]).toEqual([1, 1]);
  const wide = await bytesOf(await withCredits(JPG(), blob(xmpOf([...Buffer.from(`\ufeff${packet(CREATOR)}`, "utf16le")]))));
  expect(count(wide, "Ada Example")).toBe(1);
});

it("a private name does not come over in another dress", async () => {
  for (const inside of [
    '<plus:Licensor><rdf:Bag><rdf:li rdf:parseType="Resource"><LicensorEmail xmlns="http://ns.useplus.org/ldf/xmp/1.0/">SECRET</LicensorEmail></rdf:li></rdf:Bag></plus:Licensor>',
    '<plus:Licensor LicensorEmail="SECRET"/>',
    "<dc:rights><!-- SECRET -->free</dc:rights>",
    '<q:creator xmlns:q="http://example.org/other/">SECRET</q:creator>',
  ]) {
    const out = await bytesOf(await withCredits(JPG(), blob(xmpOf(packet(CREATOR + inside)))));
    expect([inside, count(out, "SECRET"), count(out, "Ada Example")]).toEqual([inside, 0, 1]);
  }
});

it("IPTC goes to a WebP as XMP, because a WebP has no place for IPTC, and old letters stay readable", async () => {
  const from = blob(iptcOf([80, [...Buffer.from("Zo\xeb Example", "latin1")]], [116, text("(c) A & B")], [90, text("SECRET city")], [55, text("20240506")]));
  const webp = (await bytesOf(await withCredits(blob(DRAWN.webp), from))).toString("utf8");
  expect(webp).toContain("<dc:creator><rdf:Seq><rdf:li>Zoë Example</rdf:li></rdf:Seq></dc:creator>");
  expect(webp).toContain("(c) A &amp; B");
  expect(webp).toContain("<photoshop:DateCreated>2024-05-06<");
  const jpg = (await bytesOf(await withCredits(JPG(), from))).toString("utf8");
  expect(jpg).toContain("\x1b%G"); // the letters are UTF-8 now, and the list says so
  expect(jpg).toContain("Zoë Example");
  expect(webp + jpg).not.toContain("SECRET");
});

it("a text that is too long for its segment does not push out the credits", async () => {
  const out = await bytesOf(await withCredits(JPG(), blob(jpegWith(
    [0xe1, [...text("http://ns.adobe.com/xap/1.0/\0"), ...text(packet(`${CREATOR}<dc:source>${"x".repeat(59_000)}</dc:source><dc:description>${"y".repeat(5_000)}</dc:description>`))]],
  ))));
  expect(count(out, "Ada Example")).toBe(1);
  expect(count(out, "xxxx")).toBe(0);
  expect(count(out, "y".repeat(5_000))).toBe(1);
});

it.each<[string, Blob]>([
  ["a file with no text", JPG()],
  ["a file that is no picture", blob("hello")],
  ["an empty file", blob("")],
  ["a photo that is cut short in its EXIF", blob(fixture("phone.jpg").subarray(0, 60))],
  ["XMP that is not whole", blob(xmpOf(packet(CREATOR).slice(0, -20)))],
  ["a file that cannot be read", Object.assign(blob("x"), { slice: () => ({ arrayBuffer: async () => { throw new DOMException("gone", "NotReadableError"); } }) })],
])("%s adds nothing, and the picture still comes in", async (_name, from) => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const picture = JPG();
    expect(await withCredits(picture, from)).toBe(picture);
  } finally { console.warn = warn; }
});

it("the first file that has credits gives them, and a picture that has some keeps its own", async () => {
  const picture = await withCredits(JPG(), JPG(), async () => null, async () => blob(fixture("phone.jpg")), () => { throw new Error("not asked"); });
  expect(count(await bytesOf(picture), "Ada Example")).toBeGreaterThan(0);
  expect(await withCredits(picture, blob(fixture("owner.jpg")))).toBe(picture);
});

it("a file of the desktop app, which can only be read whole", async () => {
  const whole = (bytes: Buffer<ArrayBuffer>) => Object.assign(blob(bytes), { slice: () => { throw new Error("whole only"); } });
  const out = await withCredits(whole(DRAWN.jpg), whole(fixture("owner.jpg")));
  const same = await bytesOf(await withCredits(JPG(), blob(fixture("owner.jpg"))));
  expect(out.size).toBe(same.length);
  expect((await bytesOf(out)).equals(same)).toBe(true);
});
