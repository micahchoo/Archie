// What the fixtures' place looks like in a file, found without the code under test.
import { readFileSync } from "node:fs";

export const fixture = (name: string): Buffer<ArrayBuffer> => readFileSync(new URL(`./fixtures/${name}`, import.meta.url)) as Buffer<ArrayBuffer>;

const LATITUDE = [0, 0, 0, 52, 0, 0, 0, 1, 0, 0, 0, 30, 0, 0, 0, 1]; // 52/1 30/1, as EXIF has it
const NEEDLES: [string, Buffer][] = [
  ["EXIF", Buffer.from(LATITUDE)],
  ["EXIF, low byte first", Buffer.from(LATITUDE).swap32()],
  ["loci", Buffer.from([0x00, 0x34, 0x84])], // 52.516 in 16.16 fixed point
  ...["Berlin", "Germany", "Pariser", "52,30.97", "+52.516"].map((t): [string, Buffer] => [t, Buffer.from(t)]),
];

/** Every trace of the place, also in profiles that are written as hex digits. */
export function placeIn(bytes: Uint8Array): string[] {
  const plain = Buffer.from(bytes);
  const hex = plain.toString("latin1").replace(/\s/g, "");
  return NEEDLES.filter(([, n]) => plain.includes(n) || hex.includes(n.toString("hex"))).map(([name]) => name);
}

export const count = (bytes: Uint8Array, text: string): number => Buffer.from(bytes).toString("latin1").split(text).length - 1;

/** The coded picture of a JPEG, from its last start-of-scan. Equal bytes here are equal pixels. */
export const codedPicture = (jpeg: Uint8Array): Buffer => { const b = Buffer.from(jpeg); return b.subarray(b.lastIndexOf(Buffer.from([0xff, 0xda]))); };
