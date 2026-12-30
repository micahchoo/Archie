// The media in this browser that nothing in the library uses: of deleted items and exhibits, and of imports that did
// not end. An author who has no space left can remove them. Only a person does that: nothing here runs by itself.
//
// "No item names it" does not say "nobody needs it", so this keeps no list of the fields that can name a file. It
// reads every text of the library, and a file goes only when its name is in none of them.
//
// In the desktop app the library is a folder, where others can put files. There a file must also be on the list of
// dropped-media.ts, and what Undo can bring back in this visit stays.
import { PRE_MIGRATION_DIR, isNotFound, type FsDirectory } from "@render/core";
import { DROPPED_FILE, MEDIA_DIRS, STORING_FILE } from "./asset-store.js";
export { noteItems } from "./dropped-media.js"; // one part to load, and not two
import { atStart, droppedBefore, forgetDropped, sizeOf } from "./dropped-media.js";
import { damagedCopyKeepsAnother } from "./library-swap.js";
import { openLibraryId } from "./open-library.js";
import { otherTabs } from "./open-tabs.js";
import { assertLibraryStays, residentProjectDir } from "./resident-store.js";
import { failedKeys, holdSaves, savesEnded } from "./save-queue.svelte.js";
import { DAMAGED_COPIES, removeWhenFree } from "./store.js";
import { isTauri } from "./tauri-fs.js";
import { TYPING_QUEUE, held, typing } from "./typing-draft.svelte.js";

/** What the app knows, and the store does not. */
export interface LibrarySpace {
  /** Store what is not stored yet. It can fail, or do nothing: what is on the screen counts too. */
  store(): Promise<unknown>;
  /** All that is in memory and can name a file. */
  onScreen(): unknown[];
  /** The exhibit whose notes are on the screen, all of them. */
  openExhibit(): string | null;
  /** The title of an exhibit that shows its notes when it is opened, also those that are not stored. */
  titleOf(slug: string): string | null;
  state(): {
    readOnly: boolean;
    /** This page took the writer role from another tab. An Archie from before open-tabs.ts there is seen by nobody. */
    tookOver: boolean;
    /** An import stores a file before the library names it. */
    importing: boolean;
    /** A copy, a preview or a publish began with the library as it was then. */
    copying: boolean;
    /** A folder or a file is being read or written. */
    busy: boolean;
  };
  /** Undo would bring an item back without its picture. */
  endUndo(): void;
}
export interface UnusedMedia {
  bytes: number;
  /** Their size, by place. */
  files: ReadonlyMap<string, number>;
  library: string | null;
  /** The addresses of exhibits that have notes or sections and that the list does not name, and whose media would
   *  count as unused. A deletion clears those first, so the list lost these exhibits. Their media are not offered. */
  lost: readonly string[];
  /** While there is one, no file is offered: it can name a file that is needed. */
  damaged: DamagedCopy | null;
}
/** A file that Archie could not read, and set aside before it wrote a new one. */
export interface DamagedCopy {
  place: string;
  /** What the person can download, and all that a removal may remove. Empty: the file had lost all its text, or never had any. */
  bytes: ArrayBuffer;
  library: string | null;
  /** The next start removes an earlier library too, when this copy is gone. */
  earlierLibrary: boolean;
}
export type CopyRemoval = { removed: true; /** There is another damaged copy. */ more: boolean } | { refused: string };
export type Removal = { removed: number; /** It failed after that much. */ stopped?: true } | { refused: string };

/** Its message is for the author. */
export class UnreadableLibraryError extends Error {
  override name = "UnreadableLibraryError";
  constructor(cause: unknown) {
    super("Archie couldn't read a part of your library, so it can't tell which media are unused.", { cause });
  }
}

/** Why nothing may be removed now, or null. A look removes nothing, so it need not wait for what only reads. */
function whyNotNow(space: LibrarySpace, look = false): string | null {
  const { readOnly, tookOver, importing, copying, busy } = space.state();
  if (readOnly) return "This tab is read-only, so it can't remove anything.";
  if (tookOver) return "This tab took over from another tab, which can have changes that are not stored yet. Close the other tab, reload this one, then try again.";
  if (importing) return "An import is not finished yet. Wait until it ends, then try again.";
  if (copying && !look) return "Archie is still making a copy of your library, and the copy can need these files. Wait until it is finished, then try again.";
  if (busy && !look) return "Archie is still reading or writing your folder or file. Wait a moment, then try again.";
  // The screen has the library with its sections, the notes of one exhibit, and the words that are being typed. A
  // note of another exhibit that could not be stored is only in the save that failed. To open that exhibit helps.
  const seen = ["library-meta", TYPING_QUEUE, `ann:${space.openExhibit()}`];
  const unseen = failedKeys().find((key) => !seen.includes(key) && !key.startsWith("structure:"));
  if (unseen !== undefined) {
    const title = unseen.startsWith("ann:") ? space.titleOf(unseen.slice("ann:".length)) : null;
    return `Some of your work is not stored yet. ${title === null ? "Choose “Try again” at the top of the page first." : `Open “${title}” first, or choose “Try again” at the top of the page.`}`;
  }
  return null;
}

/** Another tab can have items that it did not store yet. */
async function whyNotAlone(): Promise<string | null> {
  const others = await otherTabs();
  if (others === "some") return "Archie is open in another tab, which can have changes that are not stored yet. Close that tab, then try again.";
  return others === "none" || isTauri() ? null : "This browser can't tell if Archie is open in another tab, so Archie removes nothing here.";
}
/** Why there is nothing to offer now. */
export async function whyNoOffer(space: LibrarySpace): Promise<string | null> {
  return whyNotNow(space, true) ?? await whyNotAlone();
}

/** A file without `.json` that is larger is no text of Archie's. In a folder it can be anything, and nobody knows what it names. */
const LONGEST_TEXT = 16 * 1024 * 1024;
const DIRS: ReadonlySet<string> = new Set([...MEDIA_DIRS, "assets-peaks"]);
interface Stored { dir: FsDirectory; name: string; place: string }

/** Where Archie sets a damaged file aside. The backup from before the ids changed took a copy that was there. */
const COPY_PLACES: readonly string[] = [...DAMAGED_COPIES, ...DAMAGED_COPIES.map((name) => `${PRE_MIGRATION_DIR}/${name}`)];

interface Named { exhibits?: { slug: string }[] }
/** All media files, all text that is not on the screen, the damaged copies, and the exhibits with notes, sections or
 *  notes that wait for a place that the list does not name. */
async function readLibrary(project: FsDirectory, space: LibrarySpace): Promise<{ media: Stored[]; texts: string[]; copies: Map<string, ArrayBuffer>; lost: Set<string> }> {
  const media: Stored[] = [], texts: string[] = [], copies = new Map<string, ArrayBuffer>(), lost = new Set<string>();
  const named = (space.onScreen() as (Named | null)[]).flatMap((part) => part?.exhibits ?? []); // a new one can wait for its save
  let library = false;
  async function read(dir: FsDirectory, path: string[]): Promise<void> {
    for await (const { name, kind } of dir.entries()) {
      const place = [...path, name];
      if (kind === "directory") {
        if (path.length === 0 && /^lib-/.test(name)) continue; // another library, with media of its own
        const sub = await dir.getDirectory(name);
        if (path[0] !== "exhibits" || path.length !== 2 || !DIRS.has(name)) { await read(sub, place); continue; }
        for await (const file of sub.entries()) if (file.kind === "file") media.push({ dir: sub, name: file.name, place: [...place, file.name].join("/") });
      } else {
        if (name === "heads.json" && path.at(-1) === "annotations") continue; // an older Archie left it: the pages say all that it says
        if (place.join() === DROPPED_FILE) continue; // it names what nothing uses
        const file = await dir.getFile(name);
        if (isTauri() && !name.endsWith(".json") && await file.size() > LONGEST_TEXT) throw new Error(`${place.join("/")}: too large to read`);
        const bytes = await file.readable();
        if (COPY_PLACES.includes(place.join("/"))) { copies.set(place.join("/"), bytes); continue; }
        if (name.endsWith(".corrupt")) throw new Error(`${place.join("/")}: a damaged file that Archie did not set aside`);
        const text = new TextDecoder().decode(bytes);
        const data: unknown = name.endsWith(".json") ? JSON.parse(text) : null; // a torn one can have lost a name
        if (place.join() === STORING_FILE) continue; // the next start sees to those
        if (place.join() === "library.json") { library = true; named.push(...(data as Named).exhibits ?? []); }
        if (place.join() === "pending-notes.json") for (const [slug, notes] of Object.entries(data as Record<string, unknown[]>)) if (notes.length > 0) lost.add(slug);
        const [exhibit, log] = path[0] === "exhibits" ? path.slice(1) : ["sample", path[0]]; // the first exhibit there was is at the top
        if (log === "annotations" || log === "structure") lost.add(exhibit!);
        texts.push(text);
      }
    }
  }
  try {
    await read(project, []);
    if (!library) throw new Error("There is no library.json");
  } catch (e) {
    console.error("[store] the unused media are not known", e);
    throw new UnreadableLibraryError(e);
  }
  for (const { slug } of named) lost.delete(slug);
  return { media, texts, copies, lost };
}

/** The text as it is, and without what can stand between the letters of a name: JSON, address and Markdown escapes. */
function spellings(texts: readonly string[]): string {
  const raw = texts.join("\n");
  const plain = raw.replace(/\\u([0-9a-f]{4})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))).replaceAll("\\", "");
  return `${raw}\n${plain}`.toLowerCase();
}
/** The files whose name is in no text. Without its ending: a stored picture and its original can differ in that. */
function unusedIn(media: readonly Stored[], texts: readonly string[]): Stored[] {
  const all = spellings(texts);
  return media.filter(({ name }) => {
    if (!/^[\w.-]+$/.test(name)) return false; // not a name that an import here gives, and it can be written in many ways
    const stem = name.replace(/\.json$/, "").replace(/\.[^.]*$/, "");
    return !all.includes(stem.toLowerCase());
  });
}
const exhibitOf = (place: string): string => place.split("/")[1]!;
/** What is not in a file of the library: the screen, and what this browser keeps for a page that closed. */
function inMemory(space: LibrarySpace): string[] {
  const kept = Array.from({ length: localStorage.length }, (_, i) => localStorage.getItem(localStorage.key(i)!) ?? "");
  return [...[...space.onScreen(), held.live, typing.lost, ...(isTauri() ? [atStart()] : [])].map((part) => JSON.stringify(part) ?? ""), ...kept];
}

/** In the desktop app: those of `media` that are surely Archie's own, and that no Undo can need. */
async function surelyOurs(project: FsDirectory, media: readonly Stored[]): Promise<Stored[]> {
  const before = await droppedBefore(project), sure: Stored[] = [];
  for (const it of media) if (before.has(it.place) && before.get(it.place) === await sizeOf(project, it.place)) sure.push(it);
  return sure;
}

/** Look, and remove nothing. Rejects with UnreadableLibraryError. */
export async function findUnusedMedia(space: LibrarySpace): Promise<UnusedMedia> {
  const files = new Map<string, number>();
  const without = new Set<string>();
  const offer = (damaged: DamagedCopy | null = null): UnusedMedia => ({ bytes: [...files.values()].reduce((sum, size) => sum + size, 0), files, lost: [...without].sort(), library: openLibraryId(), damaged });
  await space.store();
  await savesEnded();
  const project = await residentProjectDir(false);
  if (!project) return offer();
  const { media: stored, texts, copies, lost } = await readLibrary(project, space);
  if (isTauri() && copies.size > 0) throw new UnreadableLibraryError(new Error(`${[...copies.keys()].join()}: a damaged file was set aside`)); // it stays in the folder, for the person
  const media = isTauri() ? await surelyOurs(project, stored) : stored;
  const place = COPY_PLACES.find((p) => copies.has(p)); // one at a time: the person answers for each
  if (place !== undefined) return offer({ place, bytes: copies.get(place)!, library: openLibraryId(), earlierLibrary: place === "library.json.corrupt" && await damagedCopyKeepsAnother() });
  for (const { dir, name, place } of unusedIn(media, [...texts, ...inMemory(space)])) {
    if (lost.has(exhibitOf(place))) without.add(exhibitOf(place));
    else files.set(place, await (await dir.getFile(name)).size());
  }
  return offer();
}

/** Why some media stay, or null. An exhibit has no title outside the list, so this names its address. */
export function whyKept({ lost }: UnusedMedia): string | null {
  if (lost.length === 0) return null;
  const names = lost.map((slug) => `“${slug}”`).join(", ");
  return lost.length === 1
    ? `${names} is not in your list of exhibits, but its notes are still stored. The list can have lost it, so Archie keeps its media and does not count them here.`
    : `${names} are not in your list of exhibits, but their notes are still stored. The list can have lost them, so Archie keeps their media and does not count them here.`;
}

const whyNotHere = (library: string | null, space: LibrarySpace): string | null =>
  whyNotNow(space) ?? (openLibraryId() === library ? null : "Another library is open now. Close this, then look again.");

/**
 * Remove what the author agreed to, less what is used by now. Call it only for a person who said yes.
 * Rejects, with nothing removed, when the library cannot be read.
 */
export async function removeUnusedMedia(offer: UnusedMedia, space: LibrarySpace): Promise<Removal> {
  const refusal = () => whyNotHere(offer.library, space);
  const early = refusal() ?? await whyNotAlone();
  if (early !== null) return { refused: early };
  if (offer.files.size === 0) return { removed: 0 };
  await space.store();
  await savesEnded();
  // An import stores its files under "pending-notes", and another library takes the place of this one there. An Undo of
  // a deletion that runs comes first: it uses that queue too.
  return holdSaves(["undo-delete", "pending-notes"], async () => {
    await assertLibraryStays();
    const project = await residentProjectDir(false);
    if (!project) return { removed: 0 };
    const { media: stored, texts, copies, lost } = await readLibrary(project, space);
    if (copies.size > 0) throw new UnreadableLibraryError(new Error(`${[...copies.keys()].join()}: a damaged file was set aside`));
    const media = isTauri() ? await surelyOurs(project, stored) : stored;
    const another = await whyNotAlone();
    // From here to the first removal nothing waits, so nothing can change.
    const late = refusal() ?? another;
    if (late !== null) return { refused: late };
    const gone = unusedIn(media.filter(({ place }) => offer.files.has(place) && !lost.has(exhibitOf(place))), [...texts, ...inMemory(space)]);
    if (gone.length === 0) return { removed: 0 };
    if (!isTauri()) space.endUndo();
    let removed = 0;
    const went: string[] = [];
    try {
      for (const { dir, name, place } of gone) {
        await removeWhenFree(dir, name);
        removed += offer.files.get(place)!;
        went.push(place);
      }
    } catch (e) {
      console.error("[store] not all unused media could be removed", e);
      return { removed, stopped: true };
    } finally {
      if (isTauri()) void forgetDropped(went);
    }
    return { removed };
  });
}

const sameBytes = (a: ArrayBuffer, b: ArrayBuffer): boolean => {
  const x = new Uint8Array(a), y = new Uint8Array(b);
  return x.length === y.length && x.every((byte, i) => byte === y[i]);
};
/**
 * Remove a damaged copy, if it is still byte for byte the one that the person was told of. Call it only for a
 * person who said yes and who can have the bytes. Rejects, with the copy still there, when it cannot be removed,
 * or when another part of the library cannot be read: the copy can then help to repair it.
 */
export async function removeDamagedCopy(copy: DamagedCopy, space: LibrarySpace): Promise<CopyRemoval> {
  if (isTauri()) return { refused: "The desktop app keeps this file in its library folder." };
  const refusal = () => whyNotHere(copy.library, space);
  const early = refusal() ?? await whyNotAlone();
  if (early !== null) return { refused: early };
  await space.store();
  await savesEnded();
  // The saves that can set a file aside. In the order in which an import holds them, or the two wait for each other.
  return holdSaves(["undo-delete", "library-meta", "pending-notes"], async () => {
    await assertLibraryStays();
    const project = await residentProjectDir(false);
    const copies = project ? (await readLibrary(project, space)).copies : new Map<string, ArrayBuffer>();
    const another = await whyNotAlone();
    const [name, folder] = copy.place.split("/").reverse() as [string, string?];
    let dir: FsDirectory, now: ArrayBuffer;
    try {
      if (!project) throw new Error("no such directory: the library");
      dir = folder === undefined ? project : await project.getDirectory(folder);
      now = await (await dir.getFile(name)).readable();
    } catch (e) {
      if (isNotFound(e)) return { refused: "The copy is not there any more." };
      throw e;
    }
    // From here to the removal nothing waits, so nothing can change.
    const late = refusal() ?? another;
    if (late !== null) return { refused: late };
    if (!sameBytes(now, copy.bytes)) return { refused: "The copy changed after you opened this question. Close this, then look at the new one." };
    try {
      await dir.remove(name); // not removeWhenFree: a file that is being written is not the one that was compared
    } catch (e) {
      const gone = await dir.getFile(name).then(() => false, isNotFound);
      if (!gone) throw e;
    }
    copies.delete(copy.place);
    return { removed: true, more: copies.size > 0 };
  });
}
