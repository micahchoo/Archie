/** IEEE 802.3 CRC-32 (the zip/gzip standard) — single-shot, since every entry of a zip is whole
 *  in memory when it is written or checked. Verified
 *  against the canonical check value in the test file: `crc32(ascii "123456789") === 0xcbf43926`. */
let crc32Table: Uint32Array | undefined;
function getCrc32Table(): Uint32Array {
  if (crc32Table) return crc32Table;
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  crc32Table = t;
  return t;
}
export function crc32(bytes: Uint8Array): number {
  const t = getCrc32Table();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = t[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
