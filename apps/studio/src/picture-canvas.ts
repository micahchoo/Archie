// The canvas that every picture is drawn on when Archie draws it again: with colours as strong as those of the file, and
// the right way up. The page and the workers use it, so it touches no document.

/** The longer edge of the small picture in a grid: sharp on every screen, and tiny beside the picture itself. */
export const THUMB_DIM = 640;
/** For a photo that Archie turns. Above the usual 0.92: a publish at full quality cuts a photo over 4096 px into tiles, which encodes it once more. */
export const TURNED_QUALITY = 0.95;

/** Phones and scanners make colours that sRGB cannot hold. A canvas is sRGB unless it is told otherwise, and then the
 *  strongest red of a phone photo becomes a dull one. A browser that knows no other canvas draws as it always did. */
export type ColorSpace = "srgb" | "display-p3";

const HEAD = 512 * 1024; // what stands before a colour profile in a photo is far less
const P3_PRIMARIES = 12, REC2020_PRIMARIES = 9;

/** The space to draw this picture in. */
export const colorSpaceOf = async (file: Blob): Promise<ColorSpace> => (await hasStrongColors(file) && await (kept ??= keepsStrongColors()) ? "display-p3" : "srgb");

/** Does the file say that it has colours that sRGB cannot hold? Only its header is read, and what is not understood says no. */
export async function hasStrongColors(file: Blob): Promise<boolean> {
  try {
    const icc = await profileIn(new Uint8Array(await file.slice(0, HEAD).arrayBuffer()));
    return icc !== null && isWide(icc);
  } catch {
    return false; // cut short or damaged
  }
}

/** Does this browser write the space into the files that it makes from such a canvas? Without that they look wrong
 *  everywhere, which is worse than dull. */
let kept: Promise<boolean> | undefined;
async function keepsStrongColors(): Promise<boolean> {
  try {
    const canvas = new OffscreenCanvas(1, 1);
    pictureContext(canvas, "display-p3", "a trial");
    return (await Promise.all(["image/jpeg", "image/webp", "image/png"].map(async (type) => hasStrongColors(await canvas.convertToBlob({ type }))))).every(Boolean);
  } catch {
    return false;
  }
}

/** The colour profile of a JPEG, WebP, PNG, AVIF or HEIC, or true when the file only names a wide space. */
async function profileIn(b: Uint8Array): Promise<Uint8Array | true | null> {
  const v = view(b);
  if (v.getUint16(0) === 0xffd8) {
    for (let at = 2; b[at] === 0xff && b[at + 1] !== 0xda;) {
      const length = v.getUint16(at + 2);
      if (b[at + 1] === 0xe2 && text(b, at + 4, 11) === "ICC_PROFILE") return b.subarray(at + 18, at + 2 + length);
      at += 2 + length;
    }
    return null;
  }
  if (text(b, 0, 4) === "RIFF") return text(b, 12, 4) === "VP8X" && text(b, 30, 4) === "ICCP" ? b.subarray(38, 38 + v.getUint32(34, true)) : null;
  if (text(b, 1, 3) === "PNG") {
    for (let at = 8; ; at += 12 + v.getUint32(at)) {
      const kind = text(b, at + 4, 4), from = at + 8;
      if (kind === "IDAT") return null;
      if (kind === "cICP") return b[from] === P3_PRIMARIES || b[from] === REC2020_PRIMARIES ? true : null;
      if (kind !== "iCCP") continue;
      const packed = b.slice(b.indexOf(0, from) + 2, from + v.getUint32(at)); // a name, 0, and the way it is packed
      return new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
    }
  }
  if (text(b, 4, 4) === "ftyp") {
    const at = new TextDecoder("latin1").decode(b).search(/colr(?:prof|rICC|nclx)/);
    if (at < 0) return null;
    if (text(b, at + 4, 4) !== "nclx") return b.subarray(at + 8);
    const primaries = v.getUint16(at + 8);
    return primaries === P3_PRIMARIES || primaries === REC2020_PRIMARIES ? true : null;
  }
  return null;
}

/** Is its red or its green clearly outside sRGB? A profile says where they are, for the light of D50. */
function isWide(icc: Uint8Array | true): boolean {
  if (icc === true) return true;
  const v = view(icc), x = new Map<string, number>();
  for (let i = 0, count = v.getUint32(128); i < count; i++) {
    const tag = text(icc, 132 + i * 12, 4);
    if (tag !== "rXYZ" && tag !== "gXYZ") continue;
    const at = v.getUint32(136 + i * 12), [X, Y, Z] = [8, 12, 16].map((n) => v.getInt32(at + n) / 65536) as [number, number, number];
    x.set(tag, X / (X + Y + Z));
  }
  return x.get("rXYZ")! > 0.665 || x.get("gXYZ")! < 0.305; // sRGB has 0.648 and 0.321, Display P3 0.681 and 0.285, Adobe RGB a green of 0.230
}

const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);
const text = (b: Uint8Array, at: number, length: number): string => String.fromCharCode(...b.subarray(at, at + length));

/** The 2D context of a canvas for pictures. */
export function pictureContext(canvas: OffscreenCanvas, colorSpace: ColorSpace, what: string): OffscreenCanvasRenderingContext2D;
export function pictureContext(canvas: HTMLCanvasElement, colorSpace: ColorSpace, what: string): CanvasRenderingContext2D;
export function pictureContext(canvas: OffscreenCanvas | HTMLCanvasElement, colorSpace: ColorSpace, what: string): OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D {
  const ctx = (canvas as OffscreenCanvas).getContext("2d", { colorSpace });
  if (!ctx) throw new Error(`2D canvas context unavailable for ${what}`);
  return ctx;
}

export interface Turn { flipX: boolean; flipY: boolean; rotate: 0 | 90 | 180 | 270 }

/** Draw `source` over all of a canvas of `width` × `height`: first mirrored, then turned clockwise. */
export function drawTurned(ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, source: CanvasImageSource, width: number, height: number, turn: Turn): void {
  if (!turn.flipX && !turn.flipY && turn.rotate === 0) return void ctx.drawImage(source, 0, 0, width, height);
  const [w, h] = turn.rotate % 180 ? [height, width] : [width, height];
  ctx.translate(width / 2, height / 2);
  ctx.rotate((turn.rotate * Math.PI) / 180);
  ctx.scale(turn.flipX ? -1 : 1, turn.flipY ? -1 : 1);
  ctx.drawImage(source, -w / 2, -h / 2, w, h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
