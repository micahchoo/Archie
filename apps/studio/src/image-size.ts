// The size of an image from its first bytes, without a decode. A decode holds four bytes
// for each pixel (64 MB at 4096 x 4096) only to learn these two numbers.

const PNG = 0x89504e47, IHDR = 0x49484452;
const RIFF = 0x52494646, WEBP = 0x57454250, VP8X = 0x56503858, VP8 = 0x56503820, VP8L = 0x5650384c;

/**
 * The longer side of a JPEG, PNG or WebP, in pixels. The content decides the type; names and MIME types
 * can be wrong. Null = not known (another format, a cut or damaged header, a size of zero): decode it.
 *
 * It is a claim by the file, so use it only to skip work. EXIF orientation is not applied: it can swap
 * the sides, which does not change the longer one.
 */
export function headerEdge(buf: ArrayBuffer): number | null {
  const v = new DataView(buf);
  try {
    if (v.getUint32(0) === PNG) return v.getUint32(12) === IHDR ? longer(v.getUint32(16), v.getUint32(20)) : null;
    if (v.getUint32(0) === RIFF && v.getUint32(8) === WEBP) return webpEdge(v);
    return v.getUint16(0) === 0xffd8 ? jpegEdge(v) : null;
  } catch {
    return null; // a read past the end: the header is cut short
  }
}

const longer = (w: number, h: number): number | null => (w > 0 && h > 0 ? Math.max(w, h) : null);

function webpEdge(v: DataView): number | null {
  switch (v.getUint32(12)) {
    // Two 24-bit sizes, each less one.
    case VP8X: return longer(1 + (v.getUint32(24, true) & 0xffffff), 1 + (v.getUint32(26, true) >>> 8));
    case VP8: return longer(v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff);
    // Two 14-bit sizes, each less one.
    case VP8L: { const bits = v.getUint32(21, true); return longer(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff)); }
    default: return null;
  }
}

/** Step from segment to segment up to the frame header. A preview inside the EXIF is skipped with its segment. */
function jpegEdge(v: DataView): number | null {
  let at = 2;
  while (v.getUint8(at) === 0xff) {
    const marker = v.getUint8(at + 1);
    if (marker === 0xff) { at++; continue; } // a fill byte
    // C0 to CF are frame headers, except C4 (Huffman tables), C8 (reserved) and CC (arithmetic coding).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return longer(v.getUint16(at + 7), v.getUint16(at + 5));
    }
    // From D0 to DA: markers with no length, and the start or end of the picture. No size came before them.
    if (marker <= 0x01 || (marker >= 0xd0 && marker <= 0xda)) return null;
    const length = v.getUint16(at + 2); // it counts its own two bytes
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}
