// EXIF Orientation reader (CONTEXT §89.1 EXIF display-master; orphan gate). PURE: scans a JPEG's
// APP1/Exif segment for the Orientation tag (0x0112) and returns 1..8, or 1 for anything that
// doesn't conform (no Exif, not a JPEG, truncated, unknown value). The reader is the headless-
// testable half: it decides whether a bake is needed and records the orientation for provenance —
// the actual pixel push (canvas re-encode to an upright display-master) is a browser step.
//
// Pairs with `orientationTransform`/`normalizeDimensions` (orientation.ts, the transform mapping)
// and the corpus spec at test/fixtures/exif/manifest.json.

const EXIF_SIGNATURE = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"
const ORIENTATION_TAG = 0x0112;
const DATETIME_TAG = 0x0132;          // IFD0 "DateTime" (file modification)
const EXIF_IFD_POINTER_TAG = 0x8769;  // IFD0 → Exif sub-IFD
const DATETIME_ORIGINAL_TAG = 0x9003; // sub-IFD "DateTimeOriginal" (capture moment)

/**
 * Scan a JPEG's marker segments and run `handler` over the TIFF block of each APP1/Exif segment,
 * returning the FIRST non-null handler result (or null if none / not a JPEG / malformed). The one
 * scanner both readers share, including the `0xff` marker-alignment guard. `handler` receives the TIFF
 * start (past the 6-byte "Exif\0\0" signature) and the segment end; it returns its parsed value or null
 * to keep scanning. NB: the not-found sentinel differs per caller (orientation = 1, date = null), so
 * each reader maps this function's `null` to its own — that mapping is NOT shared (different return
 * contracts), only the scan loop is.
 */
function scanJpegApp1<T>(buf: ArrayBuffer, handler: (v: DataView, tiff: number, end: number) => T | null): T | null {
  try {
    const v = new DataView(buf);
    if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return null; // not a JPEG (no SOI)
    let off = 2;
    while (off + 2 <= v.byteLength) {
      if (v.getUint8(off) !== 0xff) return null; // not aligned on a marker — malformed
      // A marker may be preceded by fill 0xFF bytes; skip them to the real marker byte.
      let marker = v.getUint8(off + 1);
      off += 2;
      while (marker === 0xff && off < v.byteLength) { marker = v.getUint8(off); off += 1; }
      if (marker === 0xd9 || marker === 0xda) return null; // EOI / SOS (scan begins) — no Exif found
      if (marker >= 0xd0 && marker <= 0xd7) continue;      // RSTn: standalone, no length
      if (off + 2 > v.byteLength) return null;
      const len = v.getUint16(off); // segment length INCLUDES these 2 bytes
      const dataStart = off + 2;
      const dataEnd = dataStart + (len - 2);
      if (len < 2 || dataEnd > v.byteLength) return null;
      if (marker === 0xe1 && hasExifSignature(v, dataStart)) {
        const r = handler(v, dataStart + EXIF_SIGNATURE.length, dataEnd);
        if (r !== null) return r;
      }
      off = dataEnd; // advance to the next marker (APP0-before-APP1 etc. handled by iterating)
    }
    return null;
  } catch {
    return null; // any out-of-bounds / malformed read → not found
  }
}

/** Read the EXIF Orientation (1..8) from JPEG bytes. Returns 1 when absent/unparseable. */
export function readExifOrientation(buf: ArrayBuffer): number {
  return scanJpegApp1(buf, parseTiffOrientation) ?? 1; // not found → identity
}

/** Read the capture moment from JPEG bytes — DateTimeOriginal (sub-IFD 0x9003) preferred,
 *  IFD0 DateTime (0x0132) as fallback — as epoch ms (the "YYYY:MM:DD HH:MM:SS" is timezone-naive;
 *  parsed as UTC, which is deterministic and order-preserving). Null when absent/unparseable.
 *  Powers capture-date ordering in the folder import (Archie-e1d6 slice B / ⑫). */
export function readExifCaptureDate(buf: ArrayBuffer): number | null {
  return scanJpegApp1(buf, parseTiffCaptureDate);
}

/** Byte order and absolute IFD0 offset of the TIFF block at `tiff`. Null if the header is invalid. */
function tiffHeader(v: DataView, tiff: number, end: number): { le: boolean; ifd0: number } | null {
  if (tiff + 8 > end) return null;
  const byteOrder = v.getUint16(tiff);
  const le = byteOrder === 0x4949; // "II" little-endian; "MM" (0x4d4d) big-endian
  if (!le && byteOrder !== 0x4d4d) return null;
  if (v.getUint16(tiff + 2, le) !== 0x002a) return null; // TIFF magic
  return { le, ifd0: tiff + v.getUint32(tiff + 4, le) };
}

/** Offset of the first entry for `tag` in the IFD at `ifd`. Null if absent. */
function findIfdEntry(v: DataView, ifd: number, end: number, le: boolean, tag: number): number | null {
  if (ifd + 2 > end) return null;
  const count = v.getUint16(ifd, le);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) break;
    if (v.getUint16(entry, le) === tag) return entry;
  }
  return null;
}

/** Walk IFD0 (DateTime + the Exif-IFD pointer), then the sub-IFD (DateTimeOriginal). */
function parseTiffCaptureDate(v: DataView, tiff: number, end: number): number | null {
  const header = tiffHeader(v, tiff, end);
  if (header === null) return null;
  const { le, ifd0 } = header;
  const readAscii = (entry: number): string | null => {
    const count = v.getUint32(entry + 4, le);
    if (count < 1 || count > 64) return null;
    // ASCII values over 4 bytes live at an offset from the TIFF start; shorter ones inline.
    const at = count > 4 ? tiff + v.getUint32(entry + 8, le) : entry + 8;
    if (at + count > end) return null;
    let s = "";
    for (let i = 0; i < count; i++) {
      const c = v.getUint8(at + i);
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s;
  };
  let dateStr: string | null = null;
  const subPtr = findIfdEntry(v, ifd0, end, le, EXIF_IFD_POINTER_TAG);
  if (subPtr !== null) {
    const sub = tiff + v.getUint32(subPtr + 8, le);
    const orig = findIfdEntry(v, sub, end, le, DATETIME_ORIGINAL_TAG);
    if (orig !== null) dateStr = readAscii(orig);
  }
  if (!dateStr) {
    const dt = findIfdEntry(v, ifd0, end, le, DATETIME_TAG);
    if (dt !== null) dateStr = readAscii(dt);
  }
  if (!dateStr) return null;
  const m = dateStr.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return null;
  // Unset camera clocks emit "0000:00:00 00:00:00" — Date.UTC would mint a FINITE garbage epoch
  // that silently ranks those photos first. Range-validate before trusting (review r9).
  const [y, mo, d, h, mi, sec] = [+m[1]!, +m[2]!, +m[3]!, +m[4]!, +m[5]!, +m[6]!];
  if (y < 1000 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || sec > 59) return null;
  return Date.UTC(y, mo - 1, d, h, mi, sec);
}

function hasExifSignature(v: DataView, at: number): boolean {
  if (at + EXIF_SIGNATURE.length > v.byteLength) return false;
  return EXIF_SIGNATURE.every((b, i) => v.getUint8(at + i) === b);
}

/** Parse the TIFF block (starting at `tiff`) for the Orientation SHORT in IFD0. Null if absent. */
function parseTiffOrientation(v: DataView, tiff: number, end: number): number | null {
  const header = tiffHeader(v, tiff, end);
  if (header === null) return null;
  const { le, ifd0 } = header;
  const entry = findIfdEntry(v, ifd0, end, le, ORIENTATION_TAG);
  if (entry === null) return null;
  const value = v.getUint16(entry + 8, le); // SHORT(count 1): value in first 2 bytes of the field
  return value >= 1 && value <= 8 ? value : 1;
}
