// The library edit that a closing page has no time to store. Library text waits half a second for its save,
// and a closing page cannot finish one (parked-notes.ts says why). So the library is parked here, and the
// next start puts it back.
//
// Notes merge; library.json is one record, so putting it back replaces what is stored. A parked library
// therefore names the stored text that it was typed over, and it goes back over that text only. If another
// tab, another library or a later save has been there since, the text differs and the parked one is dropped.
import type { WorkingLibraryMeta as LibraryMeta } from "@render/core";
import { openLibraryId } from "./open-library.js";
import { readJson, safeRemove, safeSet } from "./persisted.js";

const KEY = "archie.parkedLibrary";
interface Parked { over: string[]; library: LibraryMeta; /** Of which library (open-library.ts), and when. An older Archie did not say. */ of?: string | null; at?: number }
const isParked = (v: unknown): v is Parked =>
  Array.isArray((v as Parked | null)?.over) && Array.isArray((v as Parked).library?.exhibits);

let stored: string | null = null; // library.json as this page last read or wrote it
let writing: string | null = null; // the one being written: a page that closes now cannot know if it landed

/** A short stand-in for a text: its length and 64 bits of FNV-1a, forwards and backwards. It has to tell the
 *  versions of one library apart, at once, so the asynchronous crypto.subtle is no help. */
function markOf(text: string): string {
  let a = 0x811c9dc5, b = 0x811c9dc5;
  for (let i = 0, j = text.length - 1; j >= 0; i++, j--) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(j), 0x01000193);
  }
  return [text.length, a >>> 0, b >>> 0].map((n) => n.toString(36)).join(".");
}

/** library.json was read. Null: there is none, so nothing may be parked over it. */
export function libraryIsStored(text: string | null): void {
  stored = text === null ? null : markOf(text);
}

/** Store `text` as library.json with `write`. */
export async function storingLibrary(text: string, write: () => Promise<void>): Promise<void> {
  writing = markOf(text);
  try {
    await write();
    stored = writing;
  } finally {
    writing = null;
  }
}

/** Park `library`, synchronously, in place of what is parked. */
export function parkLibrary(library: LibraryMeta): void {
  const over = [stored, writing].filter((mark) => mark !== null);
  if (over.length > 0) safeSet(KEY, JSON.stringify({ over, library, of: openLibraryId(), at: Date.now() } satisfies Parked));
}

/** The parked library, if it was typed over the one that was read last. Any other is dropped. */
export function parkedLibrary(): LibraryMeta | null {
  const parked = readJson(KEY, isParked);
  if (parked && stored !== null && parked.over.includes(stored)) return parked.library;
  unparkLibrary();
  return null;
}

/** The parked library when the text that it was typed over is damaged, so that nothing can be compared. It stays parked:
 *  only a person can say that it goes in the place of the damaged one. */
export function parkedOverDamaged(): Parked | null {
  const parked = readJson(KEY, isParked);
  return parked && (parked.of === undefined || parked.of === openLibraryId()) ? parked : null;
}

export function unparkLibrary(): void { safeRemove(KEY); }
