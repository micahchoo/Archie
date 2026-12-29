// The link of this library to a folder or a file, kept in the library's own directory. It says where the copy is, and
// whether that copy holds every change.
//
// localStorage has it too, for who must know it at once. But Chromium writes that to the disk late: a browser that was
// killed had lost up to its last 31 s. The next start then read an old "saved" and told a person that a folder was up
// to date when it was not, or took Archie's own last save for the work of another computer.
//
// So this file is written BEFORE the change: no change of the library lands while the file still says `saved`
// (resident-store.ts asks before each one). When it cannot be written it is removed, because no file means "not known",
// and Studio then writes the folder again. SQLite does the same with its journal: it is on the disk before the page is.
//
// A save of the folder ends in the folder, so a kill can fall between its stamp and this file. The file therefore has
// the token of the NEXT save from the moment that the copy is behind, and a folder with either token is as we left it.
import type { Binding } from "@render/core";
import { newMirrorToken } from "./mirror-stamp.js";
import { openLibraryId } from "./open-library.js";
import { residentProjectDir, watchLibrary } from "./resident-store.js";
import { mayPersist } from "./save-queue.svelte.js";

/** Its name begins with a dot, so nobody takes a store with only this file for one with work in it. */
export const LINK_FILE = ".linked-copy.json";

/** Something the author deleted that the bound folder may still have. No `objId` = the whole exhibit. */
export interface Removal { slug: string; objId?: string; assetName?: string; originalName?: string }
const isRemoval = (r: Partial<Record<keyof Removal, unknown>> | null): boolean =>
  typeof r?.slug === "string" && [r.objId, r.assetName, r.originalName].every((v) => v === undefined || typeof v === "string");

/** The binding as it is stored. Its removals are for the folder that this same record describes. */
export interface StoredBinding extends Binding {
  /** The folder's `archie.json` after our last write. It changes with the content, so another one there means
   *  that somebody else's library came in, also when git or a sync tool left our token alone. */
  folderMarker?: string;
  /** The token that the next save puts in the folder. There while the folder is behind. */
  nextToken?: string;
  removals?: Removal[];
}
/** What a stored text says, or null when that is no link. */
export function linkIn(b: StoredBinding | null): StoredBinding | null {
  if (b?.kind === "unbound") return { kind: "unbound" };
  if (!b || (b.kind !== "folder" && b.kind !== "file") || typeof b.name !== "string") return null;
  return {
    kind: b.kind, name: b.name,
    ...(typeof b.handleKey === "string" ? { handleKey: b.handleKey } : {}),
    ...(b.saved === true ? { saved: true } : {}),
    ...(typeof b.mirrorToken === "string" ? { mirrorToken: b.mirrorToken } : {}),
    ...(typeof b.nextToken === "string" ? { nextToken: b.nextToken } : {}),
    ...(typeof b.library === "string" ? { library: b.library } : {}),
    ...(typeof b.folderMarker === "string" ? { folderMarker: b.folderMarker } : {}),
    // All or nothing: a list that is not as Archie wrote it deletes nothing.
    ...(Array.isArray(b.removals) && b.removals.every(isRemoval) ? { removals: b.removals } : {}),
  };
}

/** The library that the rest is about. A page can open another one, whose directory has no link yet. */
let library: string | null | undefined;
let link: StoredBinding | null = null; // what the file must say. Null: nothing is known
let held: string | null | undefined; // the text of the file. Null: there is none. Undefined: not looked yet
let isNews = true; // an "unbound" says more than no file does
let tail: Promise<unknown> = Promise.resolve();

async function fileText(): Promise<string | null> {
  try {
    const dir = await residentProjectDir(false);
    return dir && new TextDecoder().decode(await (await dir.getFile(LINK_FILE)).readable());
  } catch { return null; } // none, or it cannot be read: then nothing is known
}
async function look(): Promise<void> {
  const id = openLibraryId();
  if (library === id) return;
  const text = await fileText();
  if (library === id || id !== openLibraryId()) return; // a link that was kept meanwhile is newer
  library = id;
  held = text;
  try { link = text === null ? null : linkIn(JSON.parse(text) as StoredBinding | null); } catch { link = null; }
}
async function write(): Promise<void> {
  if (link === null || library !== openLibraryId() || !mayPersist()) return;
  const text = JSON.stringify(link), { saved, kind } = link;
  if (held === undefined) held = await fileText();
  if (text === held || (held === null && kind === "unbound" && !isNews)) return;
  try {
    const dir = await residentProjectDir();
    if (!dir) return;
    const w = await (await dir.getFile(LINK_FILE, { create: true })).writable();
    await w.write(text);
    await w.close();
    held = text;
  } catch (e) {
    console.warn("[link] what is known of the linked copy could not be stored", e);
    if (saved || !mayPersist()) return; // the old text says "behind", which is true or careful
    const dir = await residentProjectDir().catch(() => null);
    await dir?.remove(LINK_FILE).then(() => { held = null; }, () => {});
  }
}
const inTurn = <T>(job: () => Promise<T>): Promise<T> => {
  const run = tail.then(job);
  tail = run.catch(() => {});
  return run;
};

/** The link as the last page left it, with what this one has changed. Null: this library has no record of one. */
export const storedLink = (): Promise<StoredBinding | null> => inTurn(async () => { await look(); return link; });

/** The same at once, or undefined while the file was not looked at. A start finds its library long before it asks this. */
export const linkSoFar = (): StoredBinding | null | undefined => (library === openLibraryId() ? link : undefined);

/** Keep `next` as the link of the library that is open. `wasLinked`: false = as far as the caller knows there was none, so
 *  a store without this file needs none now. Resolves when the store has it. */
export function keepLink(next: StoredBinding, wasLinked = true): Promise<void> {
  const id = openLibraryId();
  if (library !== id) { library = id; held = undefined; }
  link = next;
  isNews = wasLinked;
  return inTurn(write);
}

let onChange = (): void => {};
/** `then` runs before each change of the stored library. It must call the copy behind. */
export function onLibraryChange(then: () => void): void { onChange = then; }

watchLibrary({
  opened: () => { void inTurn(look); },
  async beforeChange(isContent) {
    if (isContent) {
      await inTurn(look);
      onChange();
      // At a start the store changes before anybody has the link (library-boot.ts).
      if (link?.saved && library === openLibraryId()) {
        const { saved: _saved, ...behind } = link;
        void keepLink({ ...behind, ...(behind.kind === "folder" ? { nextToken: newMirrorToken() } : {}) });
      }
    }
    await tail;
  },
});

/** Test seam: a page that has read nothing yet. */
export function forgetLinkForTests(): void { library = undefined; held = undefined; link = null; tail = Promise.resolve(); onChange = () => {}; }
