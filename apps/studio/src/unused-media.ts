// The media in this browser that nothing in the library uses: of deleted items and exhibits, and of imports that did
// not end. An author who has no space left can remove them. Only a person does that: nothing here runs by itself.
//
// "No item names it" does not say "nobody needs it", so this keeps no list of the fields that can name a file. It
// reads every text of the library, and a file goes only when its name is in none of them.
import type { FsDirectory } from "@render/core";
import { MEDIA_DIRS } from "./asset-store.js";
import { openLibraryId } from "./open-library.js";
import { otherTabs } from "./open-tabs.js";
import { assertLibraryStays, residentProjectDir } from "./resident-store.js";
import { failedKeys, holdSaves, savesEnded } from "./save-queue.svelte.js";
import { removeWhenFree } from "./store.js";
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
}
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
  return others === "none" ? null : "This browser can't tell if Archie is open in another tab, so Archie removes nothing here.";
}
/** Why there is nothing to offer now. */
export async function whyNoOffer(space: LibrarySpace): Promise<string | null> {
  return whyNotNow(space, true) ?? await whyNotAlone();
}

const DIRS: ReadonlySet<string> = new Set([...MEDIA_DIRS, "assets-peaks"]);
interface Stored { dir: FsDirectory; name: string; place: string }

/** All media files, and all text that is not on the screen. */
async function readLibrary(project: FsDirectory): Promise<{ media: Stored[]; texts: string[] }> {
  const media: Stored[] = [], texts: string[] = [];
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
        if (name.endsWith(".corrupt")) throw new Error(`${place.join("/")}: a damaged file that was set aside`);
        const text = new TextDecoder().decode(await (await dir.getFile(name)).readable());
        if (name.endsWith(".json")) JSON.parse(text); // a torn one can have lost a name
        if (place.join() === "library.json") library = true;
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
  return { media, texts };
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
/** What is not in a file of the library: the screen, and what this browser keeps for a page that closed. */
function inMemory(space: LibrarySpace): string[] {
  const kept = Array.from({ length: localStorage.length }, (_, i) => localStorage.getItem(localStorage.key(i)!) ?? "");
  return [...[...space.onScreen(), held.live, typing.lost].map((part) => JSON.stringify(part) ?? ""), ...kept];
}

/** Look, and remove nothing. Rejects with UnreadableLibraryError. */
export async function findUnusedMedia(space: LibrarySpace): Promise<UnusedMedia> {
  const files = new Map<string, number>();
  const offer = (): UnusedMedia => ({ bytes: [...files.values()].reduce((sum, size) => sum + size, 0), files, library: openLibraryId() });
  if (isTauri()) return offer(); // a folder that a person, or a sync tool, can put files in
  await space.store();
  await savesEnded();
  const project = await residentProjectDir(false);
  if (!project) return offer();
  const { media, texts } = await readLibrary(project);
  for (const { dir, name, place } of unusedIn(media, [...texts, ...inMemory(space)])) files.set(place, await (await dir.getFile(name)).size());
  return offer();
}

/**
 * Remove what the author agreed to, less what is used by now. Call it only for a person who said yes.
 * Rejects, with nothing removed, when the library cannot be read.
 */
export async function removeUnusedMedia(offer: UnusedMedia, space: LibrarySpace): Promise<Removal> {
  const refusal = () => whyNotNow(space) ?? (openLibraryId() === offer.library ? null : "Another library is open now. Look again at what it does not use.");
  const early = refusal() ?? await whyNotAlone();
  if (early !== null) return { refused: early };
  if (isTauri() || offer.files.size === 0) return { removed: 0 };
  await space.store();
  await savesEnded();
  // An import stores its files under "pending-notes", and another library takes the place of this one there. An Undo of
  // a deletion that runs comes first: it uses that queue too.
  return holdSaves(["undo-delete", "pending-notes"], async () => {
    await assertLibraryStays();
    const project = await residentProjectDir(false);
    if (!project) return { removed: 0 };
    const { media, texts } = await readLibrary(project);
    const another = await whyNotAlone();
    // From here to the first removal nothing waits, so nothing can change.
    const late = refusal() ?? another;
    if (late !== null) return { refused: late };
    const gone = unusedIn(media.filter(({ place }) => offer.files.has(place)), [...texts, ...inMemory(space)]);
    if (gone.length === 0) return { removed: 0 };
    space.endUndo();
    let removed = 0;
    try {
      for (const { dir, name, place } of gone) {
        await removeWhenFree(dir, name);
        removed += offer.files.get(place)!;
      }
    } catch (e) {
      console.error("[store] not all unused media could be removed", e);
      return { removed, stopped: true };
    }
    return { removed };
  });
}
