// The words in the field that the author has not left. They are no edit yet (typed-text.ts), so nothing else in the
// store has them, and a page that crashes, or a desktop window that closes, sends no event that asks for them. So one
// small file in the library's own directory has them, and the next start gives them back (typing-return.ts).
// A file, and not localStorage as in parked-notes.ts: Chromium writes that to the disk late, and a browser that was
// killed had lost its last 16 to 31 s. In the library's directory, so that another library cannot get the words.
// This part is in the startup bundle, so it is only what a start needs: typing-keep.ts, which listens, comes after it.
import type { Component } from "svelte";
import type { LibraryMeta } from "./store.js";
import { openLibraryId } from "./open-library.js";
import { hasParkedNotes } from "./parked-notes.js";
import { residentProjectDir } from "./resident-store.js";
import { enqueueSave, mayPersist, saveStatus } from "./save-queue.svelte.js";

export const TYPING_FILE = "typing.json";
export const TYPING_QUEUE = "typing";
export interface Draft {
  slug: string;
  /** An item of the exhibit. An address and the id made from it are used again after a deletion; an item's id is not. */
  item: string;
  /** What the field holds, from its `data-draft`: kind, id, part, and for a section the item that it shows. */
  field: string;
  /** The texts that it was typed over: the stored one, and any that waited for its save. */
  over: string[];
  text: string;
  /** When the field held it: typing-return.ts compares it with the note of a left field. */
  at?: number;
  /** It could not go back, and the person was told. It is not tried again: its place can be a new one by then. */
  lost?: boolean;
}
export interface Live extends Draft { left: boolean; written: boolean }

const s = $state<{ words: "waiting" | "kept" | "unkept" | null; lost: Draft[] }>({ words: null, lost: [] });
let Notice = $state.raw<Component | null>(null);
let lostIn: string | null = null; // the library of the lost words
/** For typing-keep.ts. `live` has one draft for each field, until the store has what came of it. */
export const held = { live: [] as Live[], inFile: false };

export const typing = {
  /** The words in the field in use: not on this device yet, on it, or in a field whose words are never kept. Null: none. */
  get words() { return s.words; },
  set words(words) { s.words = words; },
  /** Words of an earlier visit that have no place to go back to. */
  get lost(): readonly Draft[] { return s.lost; },
  /** Shows them. */
  get Notice() { return Notice; },
};

/** Write what is held now. The job looks when it runs, so one that waited, or is tried again, writes nothing old. */
export function store(): Promise<boolean> {
  return enqueueSave(TYPING_QUEUE, "The words that you are typing", async () => {
    const drafts: Draft[] = [...lostIn === openLibraryId() ? s.lost : [], ...held.live.filter((d) => d.written).map(({ left: _l, written: _w, ...d }) => d)];
    const dir = await residentProjectDir(drafts.length > 0);
    if (!dir) return;
    held.inFile ||= drafts.length > 0; // a write that fails can leave a part, and its failure is told until the next one
    if (drafts.length === 0) await dir.remove(TYPING_FILE).catch(() => {}); // it is not there
    else {
      const w = await (await dir.getFile(TYPING_FILE, { create: true })).writable();
      await w.write(JSON.stringify(drafts));
      await w.close();
    }
    held.inFile = drafts.length > 0;
  });
}

/** The person has the lost words, or does not want them. */
export function forgetLost(): void {
  s.lost = [];
  Notice = null;
  if (mayPersist()) void store();
}

/** Give the words of the last visit back to `meta` and to the notes. `stored` is for when the store has the new meta. */
export async function returnDrafts(meta: LibraryMeta): Promise<{ meta: LibraryMeta; stored(): void }> {
  let drafts: Draft[];
  try {
    const dir = await residentProjectDir(false);
    drafts = JSON.parse(new TextDecoder().decode(await (await dir!.getFile(TYPING_FILE)).readable())) as Draft[];
    if (!Array.isArray(drafts)) return { meta, stored() {} }; // not ours, and the next words replace it
  } catch { return { meta, stored() {} }; } // almost always: there is none
  held.inFile = true;
  lostIn = openLibraryId();
  try {
    const { giveBack } = await import("./typing-return.js");
    const given = await giveBack(drafts, meta);
    s.lost = given.lost;
    if (s.lost.length > 0) void import("./LostWords.svelte").then((m) => { Notice = m.default; }, (e: unknown) => console.error("[typing] the message could not be loaded; the words stay in the file", e));
    const back = given.drafts.map((d) => ({ ...d, left: true, written: true })); // in the file until the store has them
    held.live = back;
    const whenStored = () => {
      if (back.some((d) => hasParkedNotes(d.slug))) setTimeout(whenStored, 250); // App stores them after this
      else { held.live = held.live.filter((d) => !back.includes(d)); void store().then(given.settled); }
    };
    return { meta: given.meta, stored: whenStored };
  } catch (e) {
    console.error("[typing] the words of the last visit stay in the file", e);
    s.lost = drafts; // so that new words do not take their place
    return { meta, stored() {} };
  }
}
