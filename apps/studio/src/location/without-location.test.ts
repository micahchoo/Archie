import { describe, expect, it } from "vitest";
import { readExifCaptureDate, readExifOrientation } from "@render/core";
import { codedPicture, count, fixture, placeIn } from "./evidence.js";
import { withoutLocation } from "./without-location.js";

async function clean(bytes: Uint8Array<ArrayBuffer>, name = "x"): Promise<{ out: Uint8Array<ArrayBuffer>; unsure: boolean; file: Blob }> {
  let unsure = false;
  const file = await withoutLocation(new Blob([bytes]), name, () => { unsure = true; });
  return { file, out: new Uint8Array(await file.arrayBuffer()), unsure };
}
const u16 = (n: number) => [n >> 8, n & 255];
const u32 = (n: number) => [...u16(n >>> 16), ...u16(n & 0xffff)];
const text = (s: string) => [...Buffer.from(s, "latin1")];
const bytesOf = (...parts: (number[] | Uint8Array)[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
const box = (type: string, ...parts: (number[] | Uint8Array)[]) => { const body = bytesOf(...parts); return bytesOf(u32(body.length + 8), text(type), body); };
/** A JPEG with these segments in front of the picture of `phone.jpg`. */
const jpegWith = (...segments: [marker: number, body: Uint8Array][]) =>
  bytesOf([0xff, 0xd8], ...segments.flatMap(([m, b]) => [[0xff, m, ...u16(b.length + 2)], b]), codedPicture(fixture("phone.jpg")));

describe("a file that says where it was taken", () => {
  it.each(["phone.jpg", "geo.png", "geo.webp", "geo.tif", "geo.avif", "geo.gif", "geo.mov", "geo.mp4"])("%s loses the place, and nothing else", async (name) => {
    const before = fixture(name);
    expect(placeIn(before)).not.toEqual([]);
    const { out, unsure } = await clean(before, name);
    expect(placeIn(out)).toEqual([]);
    expect(unsure).toBe(false);
    expect(count(out, "Ada Example")).toBe(count(before, "Ada Example"));
    // The same length, so the positions that a film or a TIFF keeps of its own data are still right.
    expect(out.length).toBe(before.length);
  });

  it("keeps the picture, orientation, date and credit of a photo", async () => {
    const before = fixture("phone.jpg");
    const { out } = await clean(before);
    expect(codedPicture(out)).toEqual(codedPicture(before));
    expect(readExifOrientation(out.buffer)).toBe(6);
    expect(readExifCaptureDate(out.buffer)).toEqual(readExifCaptureDate(before.buffer.slice(before.byteOffset, before.byteOffset + before.length)));
    expect(count(out, "(c) Ada Example")).toBe(3); // EXIF, XMP and IPTC
    expect(count(out, "Hamburg")).toBe(1); // the author's own address is not where the photo was taken
  });

  it("cleans the packed profiles that ImageMagick puts in a PNG", async () => {
    const before = fixture("imagemagick.png");
    expect(placeIn(before).length).toBeGreaterThan(3);
    const { out, unsure } = await clean(before);
    expect(placeIn(out)).toEqual([]);
    expect(unsure).toBe(false);
    expect(count(out, "Ada Example")).toBe(count(before, "Ada Example"));
  });

  it.each([
    ["a second picture", fixture("phone.jpg")],
    ["a short video", fixture("geo.mp4")],
    ["a short video as Samsung writes it", bytesOf([0, 0, 0x30, 0x0a, 16, 0, 0, 0], text("MotionPhoto_Data"), fixture("geo.mp4"), [0, 0, 1, 0x0a, 14, 0, 0, 0], text("Image_UTC_Data1714979289000SEFH"), [107, 0, 0, 0], text("SEFT"))],
  ])("cleans %s behind the photo too", async (_name, more) => {
    const { out, unsure } = await clean(bytesOf(fixture("phone.jpg"), more));
    expect(placeIn(out)).toEqual([]);
    expect(unsure).toBe(false);
    expect(out.length).toBe(fixture("phone.jpg").length + more.length);
  });

  it("cleans XMP that is longer than one segment, also where a name lies across the join", async () => {
    const xmp = "<x:a xmlns:x='u' x:note='Ada Example'><exif:GPSLatitude>52,30.97N</exif:GPSLatitude></x:a>";
    const at = xmp.indexOf("Latitude") + 3;
    const piece = (from: number, to?: number): [number, Uint8Array] => [0xe1, bytesOf(text("http://ns.adobe.com/xmp/extension/\0"), text("0".repeat(32)), u32(xmp.length), u32(from), text(xmp.slice(from, to)))];
    const { out, unsure } = await clean(jpegWith(piece(at), piece(0, at)));
    expect(placeIn(out)).toEqual([]);
    expect(count(out, "GPSLat")).toBe(0);
    expect(count(out, "Ada Example")).toBe(1);
    expect(unsure).toBe(false);
  });

  it("takes out the camera maker's own notes, which no one can read in full", async () => {
    const note = text("Panasonic\0landmark: Berlin");
    // One directory with two entries: the note, and the orientation behind it.
    const exif = bytesOf(text("Exif\0\0MM"), u16(42), u32(8), u16(2), u16(0x0112), u16(3), u32(1), u16(6), u16(0), u16(0x927c), u16(7), u32(note.length), u32(38), u32(0), note);
    const { out, unsure } = await clean(jpegWith([0xe1, exif]));
    expect(placeIn(out)).toEqual([]);
    expect(readExifOrientation(out.buffer)).toBe(6);
    expect(unsure).toBe(false);
  });
});

it("a file with no place comes back as the same object, unread by the writer", async () => {
  const plain = new Blob([jpegWith()]);
  expect(await withoutLocation(plain, "plain.jpg", () => { throw new Error("unsure"); })).toBe(plain);
});

describe("a file that Archie cannot clean is reported", () => {
  const track = (format: string, ...more: Uint8Array[]) => bytesOf(box("ftyp", text("isom"), u32(0)), box("moov", box("trak", box("mdia", box("minf", box("stbl", box("stsd", u32(0), u32(1), box(format, new Uint8Array(8))), ...more))))));
  it.each<[string, Uint8Array<ArrayBuffer>]>([
    ["a WebM with a place", fixture("geo.webm")],
    ["a GoPro track with a place for every moment", track("gpmd")],
    ["a drone's captions with a place for every moment", bytesOf(track("tx3g", box("stco", u32(0), u32(1), u32(120))), new Uint8Array(20), text("GPS(13.37,52.51,34)"))],
    ["an unknown kind of file", bytesOf(text("not a picture at all"))],
    ["a photo cut off inside its EXIF", fixture("phone.jpg").subarray(0, 300)],
    ["XMP with a tag that does not end", jpegWith([0xe1, bytesOf(text("http://ns.adobe.com/xap/1.0/\0<a><photoshop:City>Berlin"))])],
    ["EXIF that is longer than its segment", jpegWith([0xe1, bytesOf(text("Exif\0\0MM"), u16(42), u32(8), u16(900), u16(0x8825))])],
  ])("%s", async (_name, bytes) => {
    expect((await clean(bytes)).unsure).toBe(true);
  });

  it("an ordinary WebM, and an ordinary caption track, are not", async () => {
    const webm = fixture("geo.webm");
    webm.fill(0x20, webm.indexOf("+52.516"), webm.indexOf("+52.516") + 27);
    expect((await clean(webm)).unsure).toBe(false);
    expect((await clean(bytesOf(track("tx3g", box("stco", u32(0), u32(1), u32(120))), new Uint8Array(20), text("Good morning")))).unsure).toBe(false);
  });
});

it("a damaged file never stops the walk, and never keeps a place in silence when it is cut short", async () => {
  for (const name of ["phone.jpg", "geo.png", "geo.webp", "geo.avif", "geo.gif", "geo.mp4"]) {
    const whole = fixture(name);
    for (let length = 1; length < whole.length; length += 97) {
      const { out, unsure } = await clean(whole.subarray(0, length), name);
      if (!unsure) expect([name, length, placeIn(out)]).toEqual([name, length, []]);
    }
    for (let at = 0; at < whole.length; at += 61) {
      const bent = fixture(name);
      bent[at] = 0xff;
      await clean(bent, name);
    }
  }
}, 30_000);

it("a video is read in small parts", async () => {
  const video = bytesOf(box("ftyp", text("isom"), u32(0)), box("mdat", new Uint8Array(3_000_000)), box("moov", box("udta", box("\xa9xyz", text("+52.5163+013.3777/")))));
  let read = 0;
  class Counted extends Blob {
    override slice(from = 0, to = this.size, type?: string): Blob { const part = super.slice(from, to, type); part.arrayBuffer = () => { read += part.size; return Blob.prototype.arrayBuffer.call(part); }; return part; }
    override arrayBuffer(): Promise<ArrayBuffer> { throw new Error("read whole"); }
  }
  const out = await withoutLocation(new Counted([video]), "a.mp4", () => { throw new Error("unsure"); });
  expect(read).toBeLessThan(200_000);
  expect(placeIn(new Uint8Array(await out.arrayBuffer()))).toEqual([]);
});

describe("on the desktop, where a file can only be read whole", () => {
  it.each([["geo.mov", 1], ["phone.jpg", 2], ["imagemagick.png", 2]])("%s is cleaned in %i reads", async (name, most) => {
    let reads = 0;
    class ReadWhole extends Blob {
      override slice(): Blob { throw new Error("no slice"); }
      override arrayBuffer(): Promise<ArrayBuffer> { reads++; return super.arrayBuffer(); }
    }
    const file = new ReadWhole([fixture(name)]);
    const out = await withoutLocation(file, name, () => { throw new Error("unsure"); });
    const bytes = new Uint8Array(await out.arrayBuffer());
    expect(reads).toBe(most);
    expect(out.size).toBe(bytes.length);
    expect(bytes).toEqual((await clean(fixture(name), name)).out);
    expect(await new Response(out.stream()).bytes()).toEqual(bytes); // how the desktop's folder writer reads it
  });
});
