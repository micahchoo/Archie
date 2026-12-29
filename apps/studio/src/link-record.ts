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
// An older Archie knows only localStorage. When it ran in between, what it left there is newer than this file. A second
// key shows that: `NOTED_KEY` says how this version left the record, and an older one does not know the key.
//
// A save of the folder ends in the folder, so a kill can fall between its stamp and this file. The file therefore has
// the token of the NEXT save from the moment that the copy is behind, and the text of the next `archie.json` just before
// that is written. A folder with either token and either text is as we left it. The token alone does not prove that: a tool
// that copies the folder can bring the work of another computer before its token.
import type { Binding } from "@render/core";
import { newMirrorToken } from "./mirror-stamp.js";
import { openLibraryId } from "./open-library.js";
import { readJson, safeGet, safeRemove, safeSet } from "./persisted.js";
import { residentProjectDir, watchLibrary } from "./resident-store.js";
import { mayPersist } from "./save-queue.svelte.js";

/** Its name begins with a dot, so nobody takes a store with only this file for one with work in it. */
export const LINK_FILE = ".linked-copy.json";
const BINDING_KEY = "archie.activeBinding.v1", NOTED_KEY = "archie.linkNoted.v1";
/** How this version left the record. `file-stuck`: the file did not get what the record says. */
type Noted = "linked" | "unlinked" | "file-stuck";
/** The library never waits longer than this for the file. */
const FILE_ANSWERS_MS = 2_000;

/** Something the author deleted that the bound folder may still have. No `objId` = the whole exhibit. */
export interface Removal { slug: string; objId?: string; assetName?: string; originalName?: string; /** The page of a note or a section on `objId`. */ history?: string; /** The item stays, with another picture. */ replaced?: true }
const isRemoval = (r: Partial<Record<keyof Removal, unknown>> | null): boolean =>
  typeof r?.slug === "string" && [r.objId, r.assetName, r.originalName, r.history].every((v) => v === undefined || typeof v === "string") && (r.replaced === undefined || r.replaced === true);

/** The binding as it is stored. Its removals are for the folder that this same record describes. */
export interface StoredBinding extends Binding {
  /** The folder's `archie.json` after our last write. It changes with the content, so another one there means
   *  that somebody else's library came in, also when git or a sync tool left our token alone. */
  folderMarker?: string;
  /** The token that the next save puts in the folder. There while the folder is behind. */
  nextToken?: string;
  /** The `archie.json` that the save under way is about to put there. A kill leaves that one or the last one. */
  nextMarker?: string;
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
    ...(typeof b.nextMarker === "string" ? { nextMarker: b.nextMarker } : {}),
    // All or nothing: a list that is not as Archie wrote it deletes nothing.
    ...(Array.isArray(b.removals) && b.removals.every(isRemoval) ? { removals: b.removals } : {}),
  };
}

/** What localStorage says, or null when that is no link. Every tab reads this one. */
export const lastLink = (): StoredBinding | null => linkIn(readJson<StoredBinding>(BINDING_KEY));
/** `noted` is in the record so that a record of an older version, which has it not, is known as one. */
function setLastLink(next: StoredBinding): void {
  const noted: Noted = isStuck ? "file-stuck" : next.kind === "unbound" ? "unlinked" : "linked";
  // A browser can die between the two keys. In this order, that never looks like the work of an older Archie.
  if (next.kind === "unbound") { if (safeGet(NOTED_KEY) !== null) safeSet(NOTED_KEY, noted); safeRemove(BINDING_KEY); return; }
  if (!safeSet(BINDING_KEY, JSON.stringify({ ...next, noted: true }))) {
    // Without the removals: files then stay in the folder, but what is known of the folder is right.
    const { removals, ...rest } = next;
    if (!removals || !safeSet(BINDING_KEY, JSON.stringify({ ...rest, noted: true }))) return;
  }
  safeSet(NOTED_KEY, noted);
}
/** True when localStorage is newer than the file: an older Archie wrote it since, or the file did not take the last note.
 *  A record that a killed browser put back is no such one: it took the second key back with it. */
function recordIsNewer(): boolean {
  const noted = safeGet(NOTED_KEY) as Noted | null;
  if (noted === null) return false;
  const record = readJson<{ noted?: boolean }>(BINDING_KEY);
  return noted === "file-stuck" || (record === null ? noted !== "unlinked" : record.noted !== true);
}
/** What to believe at a start. Of a folder that only localStorage knows, nobody can say that it has every change. A saved
 *  file is not written without a click, so to doubt it would only be a false alarm at each start. */
function believed(text: string | null): StoredBinding | null {
  const last = lastLink(), isOfThis = last !== null && last.kind !== "unbound" && (last.library ?? null) === library;
  if (text !== null && !recordIsNewer()) try { return linkIn(JSON.parse(text) as StoredBinding | null); } catch { return null; }
  if (last === null) return text === null ? null : { kind: "unbound" };
  if (!isOfThis || (text === null && last.kind === "folder")) return null;
  const { saved, ...rest } = last;
  return saved && last.kind === "file" ? last : rest;
}

/** The library that the rest is about. A page can open another one, whose directory has no link yet. */
let library: string | null | undefined;
let link: StoredBinding | null = null; // what the file must say. Null: nothing is known
let held: string | null | undefined; // the text of the file. Null: there is none. Undefined: not looked yet
let isNews = true; // an "unbound" says more than no file does
let tail: Promise<unknown> = Promise.resolve();
let isStuck = false; // the file does not answer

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
  link = believed(text);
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

/** Wait until the file has what was asked, but not for ever: the library comes first. From then on the record says that
 *  the file cannot be believed, until it answers again. */
async function inTime(job: Promise<unknown>): Promise<void> {
  if (isStuck) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const isLate = await Promise.race([job.then(() => false, () => false), new Promise<boolean>((done) => { timer = setTimeout(() => done(true), FILE_ANSWERS_MS); })]);
  clearTimeout(timer);
  if (!isLate || isStuck) return;
  console.warn("[link] the browser's store does not answer about the linked copy");
  isStuck = true;
  if (library !== openLibraryId()) { library = openLibraryId(); link = null; } // it was never read
  again();
  void tail.then(() => { isStuck = false; again(); });
}
/** The record as it is, with what is known of the file now. */
function again(): void { const last = link ?? lastLink(); if (last && mayPersist()) setLastLink(last); }

/** The link as the last page left it, with what this one has changed. Null: this library has no record of one. */
export const storedLink = async (): Promise<StoredBinding | null> => { await inTime(inTurn(look)); return link; };

/** The same at once, or undefined while the file was not looked at. A start finds its library long before it asks this. */
export const linkSoFar = (): StoredBinding | null | undefined => (library === openLibraryId() ? link : undefined);

/** True when both places have this link. */
export function isKept(it: StoredBinding | null): boolean {
  const linked = it?.kind === "unbound" ? null : it;
  return !recordIsNewer() && JSON.stringify(linked) === JSON.stringify(lastLink()) && (linked === null || held !== null);
}

/** Keep `next` as the link of the library that is open. Resolves when the store has it. */
export function keepLink(next: StoredBinding): Promise<void> {
  const id = openLibraryId(), wasLinked = safeGet(BINDING_KEY) !== null; // without one, a store with no file needs none
  setLastLink(next);
  if (library !== id) { library = id; held = undefined; }
  link = next;
  isNews = wasLinked;
  return inTurn(write);
}

let onRemovals: ((gone: readonly Removal[]) => Promise<void>) | null = null;
/** `then` gets what an act took from its place. Before a page has its link, the record gets it here. */
export function onLibraryRemovals(then: (gone: readonly Removal[]) => Promise<void>): void { onRemovals = then; }
/** A linked folder can still have these. Resolves when the store has them on its list. Whoever ends an act waits for that
 *  before the record of the act goes: after it nothing else knows what went. A log is cut in the same way, only when what
 *  it says is kept elsewhere (the checkpoint of SQLite's WAL). To say the same twice does no harm. */
export async function tellRemovals(gone: readonly Removal[]): Promise<void> {
  if (gone.length === 0 || !mayPersist()) return;
  await inTime(inTurn(look));
  if (onRemovals) await onRemovals(gone);
  else if (link?.kind === "folder" && library === openLibraryId()) {
    const { saved: _saved, removals = [], ...behind } = link, known = new Set(removals.map((r) => JSON.stringify(r)));
    void keepLink({ ...behind, nextToken: behind.nextToken ?? newMirrorToken(), removals: [...removals, ...gone.filter((r) => !known.has(JSON.stringify(r)))] });
  }
  await inTime(tail);
}

let onChange = (): void => {};
/** `then` runs before each change of the stored library. It must call the copy behind. */
export function onLibraryChange(then: () => void): void { onChange = then; }

watchLibrary({
  opened: () => { void inTurn(look); },
  async beforeChange(isContent) {
    if (isContent) {
      await inTime(inTurn(look));
      onChange();
      // At a start the store changes before anybody has the link (library-boot.ts).
      if (link?.saved && library === openLibraryId()) {
        const { saved: _saved, ...behind } = link;
        void keepLink({ ...behind, ...(behind.kind === "folder" ? { nextToken: newMirrorToken() } : {}) });
      }
    }
    await inTime(tail);
  },
});

/** Test seam: a page that has read nothing yet. */
export function forgetLinkForTests(): void { library = undefined; held = undefined; link = null; tail = Promise.resolve(); isStuck = false; onChange = () => {}; onRemovals = null; }
