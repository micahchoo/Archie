/** Numbers from 0 to 1 that depend only on `text`. With them, two people who make the same version of one copy give it the
 *  same id, and not two (docs/adr/0032). ADR-0026 has the same reason for the ids that a migration makes. */
export function chanceFrom(text: string): () => number {
  let at = 0;
  return () => { // FNV-1a over the text and the number of the letter
    let h = 0x811c9dc5;
    for (const c of `${at++} ${text}`) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32;
  };
}
