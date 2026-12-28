import { describe, expect, it } from "vitest";
import { readExifCaptureDate, readExifOrientation } from "@render/core";
import { codedPicture, count, fixture, placeIn } from "./evidence.js";
import { withoutPrivateData } from "./without-private-data.js";

async function clean(bytes: Uint8Array<ArrayBuffer>, name = "x"): Promise<{ out: Uint8Array<ArrayBuffer>; unsure: boolean; file: Blob }> {
  let unsure = false;
  const file = await withoutPrivateData(new Blob([bytes]), name, () => { unsure = true; });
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

const text0 = (s: string) => bytesOf(text(s));
/** A TIFF of one directory, with these entries of up to four bytes. */
const tiffWith = (...entries: [tag: number, type: number, value: number[]][]) =>
  bytesOf(text("MM"), u16(42), u32(8), u16(entries.length), ...entries.map(([tag, type, value]) => [...u16(tag), ...u16(type), ...u32(type === 4 ? 1 : 4), ...value]), u32(0));

describe("a file that says where it was taken", () => {
  it.each(["phone.jpg", "geo.png", "geo.webp", "geo.tif", "geo.avif", "geo.gif", "geo.mov", "geo.mp4", "geo.webm"])("%s loses the place, and nothing else", async (name) => {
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
    expect(count(out, "Hamburg")).toBe(0); // the author's own address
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
  expect(await withoutPrivateData(plain, "plain.jpg", () => { throw new Error("unsure"); })).toBe(plain);
});

const OWNER = ["jpg", "png", "tif", "webp", "heic", "gif", "mp3", "wav", "flac", "ogg", "opus", "m4a", "mov", "mp4", "webm", "mkv"].map((e) => `owner.${e}`);
/** Ogg covers are written as base64. */
const secrets = (bytes: Uint8Array): number => {
  const plain = Buffer.from(bytes).toString("latin1").replaceAll("\0", "");
  const cover = /metadata_block_picture=([\w+/=]+)/i.exec(plain)?.[1] ?? "";
  // ffmpeg writes a comment as the description of a FLAC, an Ogg and a MOV, and a description stays.
  return (plain.replace(/(?:DESCRIPTION=|\xa9des[^]{2,4})SECRETcomment/g, "") + Buffer.from(cover, "base64").toString("latin1")).split("SECRET").length - 1;
};

describe("a file that says whose it is, and with what it was made", () => {
  it.each(OWNER)("%s loses that, and keeps the creator, the rights, the caption and the camera", async (name) => {
    const before = fixture(name);
    expect(secrets(before)).toBeGreaterThan(0);
    const { out, unsure } = await clean(before, name);
    expect(secrets(out)).toBe(0);
    expect(count(out, "KEEP")).toBe(count(before, "KEEP"));
    expect(count(out, "K\0E\0E\0P")).toBe(count(before, "K\0E\0E\0P"));
    expect(unsure).toBe(false);
    if (name !== "owner.png") expect(out.length).toBe(before.length);
  });

  it("a cleaned file has nothing more to take out", async () => {
    for (const name of OWNER) {
      const once = (await clean(fixture(name), name)).out;
      expect([name, (await clean(once, name)).out]).toEqual([name, once]);
    }
  });

  it("the picture, the small preview and the comment of a photo", async () => {
    const before = fixture("owner.jpg");
    const { out } = await clean(before);
    expect(codedPicture(out)).toEqual(codedPicture(before));
    expect(readExifOrientation(out.buffer)).toBe(6);
    expect(count(before, "\xff\xd8\xff")).toBeGreaterThan(1);
    expect(count(out, "\xff\xd8\xff")).toBe(1);
  });

  it("the web address of the creator stays, the e-mail address, telephone and street do not", async () => {
    const xmp = "<x:a xmlns:x='u' Iptc4xmpCore:CiUrlWork='https://ada.example' Iptc4xmpCore:CiEmailWork='ada@ada.example' plus:LicensorTelephone1='030 1'><Iptc4xmpCore:CiAdrExtadr>Elm 1</Iptc4xmpCore:CiAdrExtadr></x:a>";
    const { out } = await clean(jpegWith([0xe1, bytesOf(text("http://ns.adobe.com/xap/1.0/\0"), text(xmp))]));
    expect([count(out, "https://ada.example"), count(out, "ada@"), count(out, "030 1"), count(out, "Elm 1")]).toEqual([1, 0, 0, 0]);
  });

  it("a larger preview behind the photo goes, and the brightness map of an HDR photo stays", async () => {
    const small = fixture("geo.png").length % 7 + 40;
    const extra = (letter: string) => bytesOf([0xff, 0xd8, 0xff, 0xda, 0, 2], text(letter.repeat(small)), [0xff, 0xd9]);
    const list = (first: number, size: number) => bytesOf(text("MPF\0MM"), u16(42), u32(8), u16(1), u16(0xb002), u16(7), u32(48), u32(26), u32(0),
      u32(0x030000), u32(0), u32(0), u32(0), u32(0x010002), u32(size), u32(first), u32(0), u32(0), u32(size), u32(first + size), u32(0));
    const size = extra("P").length;
    const front = jpegWith([0xe2, list(0, size)]);
    const { out, unsure } = await clean(bytesOf(jpegWith([0xe2, list(front.length - 10, size)]), extra("P"), extra("M")));
    expect([count(out, "PPPP"), count(out, "MMMM") > 0, unsure]).toEqual([0, true, false]);
  });

  it.each<[string, number, string]>([
    ["GoPro", 0xe6, "GoPro\0DEVC\0\x01\0\x10CASNc\x01\0\x0eSECRET4021337"],
    ["an unknown maker", 0xe7, "SECRET"],
    ["Olympus", 0xec, "[camera info] SECRET"],
    ["a program, in the name of Photoshop 2.5", 0xed, "Adobe_Photoshop2.5:8BIMSECRET"],
  ])("a part of a JPEG that no reader needs is emptied: %s", async (_name, marker, body) => {
    const { out, unsure } = await clean(jpegWith([marker, text0(body)]));
    expect([secrets(out), unsure]).toEqual([0, false]);
    expect(codedPicture(out)).toEqual(codedPicture(fixture("phone.jpg")));
  });

  it("the parts of a JPEG that a reader needs stay as they are", async () => {
    const plain = new Blob([jpegWith([0xe0, text0("JFIF\0\x01\x01\0\0\x01\0\x01\0\0")], [0xe2, text0("ICC_PROFILE\0\x01\x01profile")], [0xe2, text0("urn:iso:std:iso:ts:21496:-1\0\0\0\0\0")],
      [0xea, text0("AROT\0\0\0\0\0\x01")], [0xeb, text0("JP\0\x01\0\0\0\x01\0\0\0\x10jumb map")], [0xee, text0("Adobe\0d\0\0\0\0\x01")])]);
    expect(await withoutPrivateData(plain, "x.jpg", () => { throw new Error("unsure"); })).toBe(plain);
  });

  it("the copyright in Photoshop's note for the web stays, its comment does not", async () => {
    const { out } = await clean(jpegWith([0xec, bytesOf(text("Ducky"), u16(1), u16(4), u32(60), u16(2), u16(6), text("SECRET"), u16(3), u16(4), text("KEEP"), u16(0))]));
    expect([secrets(out), count(out, "KEEP")]).toEqual([0, 1]);
  });

  it("what lies behind a picture goes, but not the video and its marks", async () => {
    const photo = jpegWith(), png = fixture("owner.png"), marks = bytesOf([0, 0, 0x30, 0x0a, 16, 0, 0, 0], text("MotionPhoto_Data"));
    const behind = bytesOf(text("AXS!SECRET city"), marks, box("ftyp", text("isom"), u32(0)), box("mdat", text("film")), [0, 0, 0x01, 0x0b, 8, 0, 0, 0], text("MCC_DataSECRET"), text("SEFH"), u32(107), u32(0), u32(12), text("SEFT"));
    const { out, unsure } = await clean(bytesOf(photo, behind));
    expect([secrets(out), count(out, "MotionPhoto_Data"), count(out, "film"), count(out, "SEFH"), out.length, unsure]).toEqual([0, 1, 1, 1, photo.length + behind.length, false]);
    expect(secrets((await clean(bytesOf(png, text("SECRET")))).out)).toBe(0);
  });

  it("a second picture that the front does not name goes: it is a preview, or the photo from before an edit", async () => {
    const photo = jpegWith(), second = bytesOf([0xff, 0xd8, 0xff, 0xda, 0, 2], text("SECOND"), [0xff, 0xd9]);
    expect(count((await clean(bytesOf(photo, second))).out, "SECOND")).toBe(0);
    const named = jpegWith([0xe1, bytesOf(text("http://ns.adobe.com/xap/1.0/\0"), text("<x:a xmlns:x='u'><Container:Directory/></x:a>"))]);
    expect(count((await clean(bytesOf(named, second))).out, "SECOND")).toBe(1);
  });

  it("a table between two scans does not look like the end of the picture", async () => {
    const whole = bytesOf(jpegWith().subarray(0, -2), [0xff, 0xc4, 0, 6, 0xff, 0xd9, 1, 2, 0xff, 0xda, 0, 2], text("more of the picture"), [0xff, 0xd9]);
    const plain = new Blob([whole]);
    expect(await withoutPrivateData(plain, "x.jpg", () => { throw new Error("unsure"); })).toBe(plain);
  });

  it("a program's own chunk in a PNG goes, the moving pictures and the brightness map stay", async () => {
    const chunk = (type: string, body: string) => bytesOf(u32(body.length), text(type), text(body), u32(0));
    const png = fixture("owner.png");
    const { out, unsure } = await clean(bytesOf(png.subarray(0, 33), chunk("prVW", "SECRET"), chunk("acTL", "moving"), chunk("gmAP", "bright"), png.subarray(33)));
    expect([secrets(out), count(out, "prVW"), count(out, "moving"), count(out, "bright"), unsure]).toEqual([0, 0, 1, 1, false]);
  });

  it("a recording whose length was never filled in keeps its sound", async () => {
    const wav = fixture("owner.wav");
    wav.writeUInt32LE(0, 4);
    const { out } = await clean(wav);
    expect(Buffer.from(out.subarray(-2000)).equals(fixture("owner.wav").subarray(-2000))).toBe(true);
  });

  it("Content Credentials go, in all their segments", async () => {
    const segment = (n: number, body: string): [number, Uint8Array] => [0xeb, bytesOf(text("JP"), u16(1), u32(n), u32(500), text("jumb"), text(body))];
    const { out, unsure } = await clean(jpegWith(segment(1, "\0\0\0\x1ejumdc2pa Ada"), segment(3, "\0\0\0\x1djumdcacb\0\x11\0\x10\x80\0\0\xaa\0\x388\x9bq\x03cai\0Ada"), segment(2, "more of Ada")));
    expect([count(out, "Ada"), unsure]).toEqual([0, false]);
  });

  it("an old MP3 tag that hides each FF", async () => {
    const frame = (id: string, ...body: (number[] | Uint8Array)[]) => { const b = bytesOf(...body); return bytesOf(text(id), u32(b.length), [0, 0], b); };
    const wide = (s: string) => [1, 0xff, 0xfe, ...[...s].flatMap((c) => [c.charCodeAt(0), 0])];
    const frames = bytesOf(frame("COMM", wide("SECRET")), frame("TPE1", wide("KEEP")));
    const hidden = Uint8Array.from([...frames].flatMap((b) => (b === 0xff ? [b, 0] : [b])));
    const { out, unsure } = await clean(bytesOf(text("ID3"), [3, 0, 0x80, 0, 0, 0, hidden.length], hidden, [0xff, 0xfb, 0x90, 0x64]));
    expect([secrets(out), count(out, "K\0E\0E\0P"), out[5], unsure]).toEqual([0, 1, 0, false]);
    expect([...out.subarray(-4)]).toEqual([0xff, 0xfb, 0x90, 0x64]);
  });

  it("the number of a Sony camera in its own XML", async () => {
    const xml = "<NonRealTimeMeta xmlns='u'><Device manufacturer='Sony' modelName='ILCE-7M3' serialNo='4021337'/></NonRealTimeMeta>";
    const { out, unsure } = await clean(bytesOf(box("ftyp", text("XAVC"), u32(0)), box("meta", u32(0), box("hdlr", u32(0), text("\0\0\0\0nrtm")), box("xml ", u32(0), text(xml)))));
    expect([count(out, "4021337"), count(out, "ILCE-7M3"), unsure]).toEqual([0, 1, false]);
  });
});

describe("a file that Archie cannot clean is reported", () => {
  const track = (format: string, ...more: Uint8Array[]) => bytesOf(box("ftyp", text("isom"), u32(0)), box("moov", box("trak", box("mdia", box("minf", box("stbl", box("stsd", u32(0), u32(1), box(format, new Uint8Array(8))), ...more))))));
  it.each<[string, Uint8Array<ArrayBuffer>]>([
    ["a GoPro track with a place for every moment", track("gpmd")],
    ["a drone's captions with a place for every moment", bytesOf(track("tx3g", box("stco", u32(0), u32(1), u32(120))), new Uint8Array(20), text("GPS(13.37,52.51,34)"))],
    ["the measurement of a FLIR camera", jpegWith([0xe1, text0("FLIR\0\x01\0\0T0123456789")])],
    ["the measurement of an InfiRay camera", jpegWith([0xe2, text0("\x01\0\0\0IJPEG\0")], [0xe4, text0("\0\0T0123456789")])],
    ["the raw file of a camera", tiffWith([0xc612, 1, [1, 4, 0, 0]])],
    ["a photo in a TIFF with a smaller page", tiffWith([0x00fe, 4, u32(1)], [0x010f, 2, [65, 0, 0, 0]])],
    ["an MP3 tag that is cut short", fixture("owner.mp3").subarray(0, 400)],
    ["a FLAC whose fields run past their end", bytesOf(text("fLaC"), [0x84], u32(12).slice(1), [0, 0, 0, 0, 9, 0, 0, 0, 99, 0, 0, 0])],
    ["an unknown kind of file", bytesOf(text("not a picture at all"))],
    ["a photo cut off inside its EXIF", fixture("phone.jpg").subarray(0, 300)],
    ["XMP with a tag that does not end", jpegWith([0xe1, bytesOf(text("http://ns.adobe.com/xap/1.0/\0<a><photoshop:City>Berlin"))])],
    ["EXIF that is longer than its segment", jpegWith([0xe1, bytesOf(text("Exif\0\0MM"), u16(42), u32(8), u16(900), u16(0x8825))])],
  ])("%s", async (_name, bytes) => {
    expect((await clean(bytes)).unsure).toBe(true);
  });

  it("an ordinary caption track is not", async () => {
    expect((await clean(bytesOf(track("tx3g", box("stco", u32(0), u32(1), u32(120))), new Uint8Array(20), text("Good morning")))).unsure).toBe(false);
  });
});

it("a damaged file never stops the walk, and never keeps a place in silence when it is cut short", async () => {
  for (const name of ["phone.jpg", "geo.png", "geo.webp", "geo.avif", "geo.gif", "geo.mp4", "geo.webm"]) {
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
  const out = await withoutPrivateData(new Counted([video]), "a.mp4", () => { throw new Error("unsure"); });
  expect(read).toBeLessThan(200_000);
  expect(placeIn(new Uint8Array(await out.arrayBuffer()))).toEqual([]);
});

it("a damaged recording or film never stops the walk", async () => {
  for (const name of OWNER) {
    const whole = fixture(name);
    for (let length = 1; length < whole.length; length += Math.ceil(whole.length / 60)) await clean(whole.subarray(0, length), name);
    for (let at = 0; at < Math.min(whole.length, 12_000); at += 47) for (const value of [0, 0xff]) {
      const bent = fixture(name);
      bent[at] = value;
      await clean(bent, name);
    }
  }
}, 60_000);

describe("on the desktop, where a file can only be read whole", () => {
  it.each([["geo.mov", 1], ["owner.mp3", 1], ["owner.webm", 1], ["owner.jpg", 2], ["phone.jpg", 2], ["imagemagick.png", 2]])("%s is cleaned in %i reads", async (name, most) => {
    let reads = 0;
    class ReadWhole extends Blob {
      override slice(): Blob { throw new Error("no slice"); }
      override arrayBuffer(): Promise<ArrayBuffer> { reads++; return super.arrayBuffer(); }
    }
    const file = new ReadWhole([fixture(name)]);
    const out = await withoutPrivateData(file, name, () => { throw new Error("unsure"); });
    const bytes = new Uint8Array(await out.arrayBuffer());
    expect(reads).toBe(most);
    expect(out.size).toBe(bytes.length);
    expect(bytes).toEqual((await clean(fixture(name), name)).out);
    expect(await new Response(out.stream()).bytes()).toEqual(bytes); // how the desktop's folder writer reads it
  });
});
