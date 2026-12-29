// Moves an exhibit to another address, or items to another exhibit, in the store (ADR-0031). It is stored with one save
// that counts, of library.json. `moving.json` says before the first write what will be made and what will go. So a page
// that closes at any moment leaves all of the old, or all of the new, for `finishMoves` at the next start.
import {
  ARCHIE_READING, ASSET_PREFIX, THUMB_PREFIX, WORKING_IRI_BASE as BASE, headsByLogicalId, isNotFound, mintUlid, readAnnotationsReport, readdressLog, readdressText, toExhibitsJson, toWorkingAddresses,
  workingToLibrary, writeAnnotations, type AnnotationLog, type AnnotationRecord, type ClientId, type FsDirectory, type ItemOfNote, type Move, type Reading, type W3CTarget,
} from "@render/core";
import { MEDIA_DIRS } from "./asset-store.js";
import { copyFiles, eachOf, placeOf } from "./media-files.js";
import { tellRemovals, type Removal } from "./link-record.js";
import { moveImportFreshness } from "./import-freshness.js";
import { openLibraryId } from "./open-library.js";
import { libraryIsStored, parkLibrary } from "./parked-library.js";
import { followParkedNotes, hasParkedNotes, restoreParkedNotes } from "./parked-notes.js";
import { readJson } from "./persisted.js";
import { putBack } from "./removal.js";
import { assertLibraryStays, residentProjectAtRoot, residentProjectDir } from "./resident-store.js";
import { FOLDER_QUEUE, assertMayPersist, holdSaves } from "./save-queue.svelte.js";
import { openExhibitAnnotationsDir, readLibraryText, removeWhenFree, saveLibraryMeta, storedAddresses, type ExhibitMeta, type LibraryMeta, type ObjectMeta, type PendingNote } from "./store.js";
import { MOVING_FILE, readMoving, type EndedMove, type Moving } from "./stopped-move.js";
import { TURNING_FILE, openTurns } from "./turns-on-demand.js";
import { TYPING_FILE, TYPING_QUEUE } from "./typing-draft.svelte.js";

/** Texts that already had a link to the new place, and that this move changed too. By the place of the text. Without them
 *  the way back would also take those links along. */
export type Mixed = Record<string, string>;

/** What the way back needs to know, so that it gives the first state and keeps what came after the move. */
interface Back {
  moves: Move[];
  mixed: Mixed;
  /** By the address of the first exhibit: the order of its items, and the cover that went with one. */
  order: Record<string, string[]>;
  covers: Record<string, string>;
  /** By the address of the other exhibit: the readings that came along. */
  came: Record<string, Reading[]>;
  /** By item: what was put before the names of its files. */
  before: Record<string, string>;
}

export interface OpenLibrary {
  /** Store all that is on the screen, and forget the open exhibit and the section logs: what they hold has the old
   *  addresses. False: something could not be stored. Nobody may write until the move has ended. */
  close(): Promise<boolean>;
  now(): LibraryMeta;
  /** `stored` is false when something else changed the library meanwhile, so it needs one more save. */
  show(meta: LibraryMeta, stored: boolean): void;
  author: () => ClientId;
}

export interface Moved extends EndedMove {
  /** For `moveBack`. */
  back: Back;
}

const isWhole = (m: Move): boolean => m.from.objectId === undefined;
const within = (path: string, dir: string): boolean => path.startsWith(`${dir}/`);
/** The first exhibit there was has its logs at the top (store.ts exhibitDir). */
export const logsOf = (slug: string): string[] => ["annotations", "structure"].map((log) => (slug === "sample" ? log : `exhibits/${slug}/${log}`));
export const peaksOf = (slug: string): string => (residentProjectAtRoot() ? `.archie-cache/peaks/${slug}` : `exhibits/${slug}/assets-peaks`);

// --- what changes in a text ---------------------------------------------------------------------------------------

type Relink = (text: string, key: string) => string;
/** Every text in `data`. A text is known by the ids around it and its field, so also after the move. The same object when nothing changed. */
function eachText<T>(data: T, relink: Relink, key = ""): T {
  if (typeof data === "string") return relink(data, key) as T;
  if (data === null || typeof data !== "object") return data;
  let changed = false;
  const parts = Object.entries(data).map(([name, value]: [string, unknown]) => {
    const { id, rev } = (Array.isArray(data) && value ? value : {}) as { id?: string; rev?: string };
    const next = eachText(value, relink, `${key}/${id ?? rev ?? name}`);
    changed ||= next !== value;
    return [name, next] as const;
  });
  if (!changed) return data;
  return (Array.isArray(data) ? parts.map(([, value]) => value) : Object.fromEntries(parts)) as T;
}
function relinkerOf({ moves, notes, mixed }: Pick<Moving, "moves" | "notes" | "mixed">, found: Mixed): Relink {
  const itemOfNote: ItemOfNote = (id) => notes[id];
  const back: Move[] = moves.map(({ from, to }) => ({ from: { ...from, slug: to.slug }, to: { slug: from.slug } }));
  return (text, key) => {
    if (!text.includes("archie:")) return text;
    const was = mixed[key];
    if (was !== undefined && (text === was || text === readdressText(was, back, itemOfNote))) return was;
    const next = readdressText(text, moves, itemOfNote);
    if (next !== text && readdressText(text, back, itemOfNote) !== text) found[key] = text;
    return next;
  };
}

// --- files --------------------------------------------------------------------------------------------------------

export async function pathsIn(project: FsDirectory, path: string): Promise<string[]> {
  try {
    const { dir, name } = await placeOf(project, path), found: string[] = [], within = await dir.getDirectory(name);
    for await (const e of within.entries()) found.push(...(e.kind === "file" ? [`${path}/${e.name}`] : await pathsIn(project, `${path}/${e.name}`)));
    return found.sort();
  } catch (e) {
    if (isNotFound(e)) return [];
    throw e;
  }
}
export async function readText(project: FsDirectory, path: string): Promise<string | null> {
  try {
    const { dir, name } = await placeOf(project, path);
    return new TextDecoder().decode(await (await dir.getFile(name)).readable());
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}
export async function writeText(project: FsDirectory, path: string, text: string): Promise<void> {
  const { dir, name } = await placeOf(project, path, true), w = await (await dir.getFile(name, { create: true })).writable();
  await w.write(text);
  await w.close();
}
/** Change a JSON file, as store.ts and page-store.ts write it. One that is not there, or is damaged, stays as it is. */
async function changeJson(project: FsDirectory, path: string, change: (data: unknown) => unknown, to = path): Promise<boolean> {
  const text = await readText(project, path);
  let data: unknown;
  try { data = JSON.parse(text ?? ""); } catch { return false; }
  const next = change(data);
  if (next === data) return false;
  await writeText(project, to, JSON.stringify(next, null, path === TYPING_FILE ? 0 : 2));
  return true;
}
/** Remove files, and the directories that are empty then. One that is in use keeps no other: it rejects at the end. */
export async function removePaths(project: FsDirectory, paths: readonly string[], tries?: number): Promise<void> {
  const dirs = new Set<string>(), failed: unknown[] = [];
  const remove = async (path: string, ifEmpty = false) => {
    try {
      const { dir, name } = await placeOf(project, path);
      if (ifEmpty) for await (const _ of (await dir.getDirectory(name)).entries()) return;
      await removeWhenFree(dir, name, tries);
    } catch (e) { if (!isNotFound(e)) failed.push(e); }
  };
  for (const path of paths) {
    await remove(path);
    for (let at = path.lastIndexOf("/"); at > 0; at = path.lastIndexOf("/", at - 1)) dirs.add(path.slice(0, at));
  }
  dirs.delete("exhibits");
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) await remove(dir, true);
  if (failed.length > 0) throw failed[0];
}
/** One page of notes, or of the history of a section, with the new addresses. `slug`, `items`: the exhibit it comes from.
 *  A note can still have the address of a website (stored-notes.ts). After the move nothing could tell that it is on this item. */
function movePage(data: unknown, moves: readonly Move[], relink: Relink, slug: string, items: readonly string[], readAs: Record<string, string> = {}): unknown {
  const page = eachText(data, relink) as { items?: unknown };
  if (!Array.isArray(page?.items)) return page;
  let changed = false;
  const next = page.items.map((was: { target?: unknown; [ARCHIE_READING]?: string } | null) => {
    if (!was?.target) return was;
    const reading = readAs[was[ARCHIE_READING] ?? ""], item = reading === undefined ? was : { ...was, [ARCHIE_READING]: reading };
    changed ||= item !== was;
    const place = [{ target: item.target }] as unknown as AnnotationLog, [moved] = readdressLog(toWorkingAddresses(place, slug, items), moves, BASE, () => undefined);
    if (moved!.target === item.target) return item;
    changed = true;
    return { ...item, target: moved!.target };
  });
  return changed ? { ...page, items: next } : page;
}

// --- the plan ----------------------------------------------------------------------------------------------------

interface Plan extends Moving {
  /** Files as they are, and pages that change. */
  copies: [from: string, to: string][];
  pages: [from: string, to: string, slug: string, item?: string][];
  /** By item: the readings of its notes that have another id in the new exhibit. */
  readAs: Record<string, Record<string, string>>;
  before: Back["before"];
}

async function plan(project: FsDirectory, moves: readonly Move[], meta: LibraryMeta, back: Back | null): Promise<Plan> {
  const made: Plan = { moves: [...moves], arrives: [], made: [], gone: [], notes: {}, mixed: back?.mixed ?? {}, copies: [], pages: [], items: {}, readings: {}, unread: {}, order: back?.order ?? {}, covers: back?.covers ?? {}, readAs: {}, before: {} };
  const exhibitAt = (slug: string): ExhibitMeta => {
    const exhibit = meta.exhibits.find((e) => e.slug === slug);
    if (!exhibit) throw new Error(`No exhibit has the address "${slug}"`);
    return exhibit;
  };
  const whole = moves.filter(isWhole), fromTo = new Map(moves.map((m) => [m.from.slug, m.to.slug]));
  if (moves.some((m) => fromTo.has(m.to.slug)) || (whole.length > 0 && whole.length < moves.length)) throw new Error("These moves have to be made one after the other");

  for (const { from, to } of whole) {
    const taken = to.slug === "sample" || !/^[a-z0-9_-]+$/.test(to.slug) || meta.exhibits.some((e) => e.slug === to.slug) || (await storedAddresses(to.slug)).has(to.slug);
    if (taken) throw new Error(`The address "${to.slug}" is not free`);
    made.arrives.push({ slug: to.slug, exhibit: exhibitAt(from.slug).id });
    const logs = logsOf(from.slug), toLogs = logsOf(to.slug), dir = `exhibits/${from.slug}`, peaks = peaksOf(from.slug);
    const places = [...new Set([...logs, dir, ...(within(peaks, dir) ? [] : [peaks])])];
    const paths = new Set((await Promise.all(places.map((at) => pathsIn(project, at)))).flat());
    for (const path of paths) {
      const log = logs.findIndex((at) => within(path, at));
      if (log >= 0) made.pages.push([path, toLogs[log]! + path.slice(logs[log]!.length), from.slug]);
      else made.copies.push([path, within(path, dir) ? `exhibits/${to.slug}${path.slice(dir.length)}` : peaksOf(to.slug) + path.slice(peaks.length)]);
    }
  }

  const ofItems = moves.filter((m) => !isWhole(m));
  for (const slug of new Set(ofItems.map((m) => m.from.slug))) {
    const ids = new Map(ofItems.filter((m) => m.from.slug === slug).map((m) => [m.from.objectId!, m.to.slug])), { objects } = exhibitAt(slug);
    const stay = new Set(objects.filter((o) => !ids.has(o.id)).flatMap(filesOf).map((path) => path(slug)));
    for (const [id, to] of ids) {
      const object = objects.find((o) => o.id === id);
      const { title, objects: others } = exhibitAt(to);
      if (!object) throw new Error(`"${slug}" has no item "${id}"`);
      // Two copies of one example have items with the same ids. An exhibit can hold only one of the two.
      if (others.some((o) => o.id === id) || made.arrives.some((a) => a.slug === to && a.object === id)) throw new CannotMoveError(`“${title}” already has “${object.label}”. Nothing was moved.`);
      made.arrives.push({ slug: to, object: id });
      const was = back?.before[id], first = was === undefined ? object : withNames(object, (name) => (name.startsWith(was) ? name.slice(was.length) : name));
      const files = filesOf(object), there = new Set([...await pathsIn(project, `exhibits/${to}`), ...await pathsIn(project, peaksOf(to)), ...made.copies.map(([, at]) => at)]);
      let before = "";
      for (let n = 1; filesOf(first).some((path) => there.has(path(to, before))); n++) before = `${id}-${n > 1 ? `${n}-` : ""}`;
      if (before !== "") made.before[id] = before;
      const next = made.items[id] = before === "" ? first : withNames(first, (name) => before + name), names = filesOf(next);
      const stored = new Set([...await pathsIn(project, `exhibits/${slug}`), ...await pathsIn(project, peaksOf(slug))]);
      for (const [i, file] of files.entries()) {
        const path = file(slug);
        if (!stored.has(path)) continue;
        made.copies.push([path, names[i]!(to)]);
        if (!stay.has(path)) made.gone.push(path);
      }
    }
    const [annotations] = logsOf(slug), notes = await readNotes(project, annotations!, exhibitAt(slug));
    if (notes.corrupt.length > 0) throw new CannotMoveError(`Some notes of “${exhibitAt(slug).title}” are damaged, so Archie can't tell which of them belong to these items. Nothing was moved.`);
    let waits: PendingNote[] = [];
    await changeJson(project, "pending-notes.json", (data) => { waits = (data as Waiting)[slug] ?? []; return data; });
    const { readings = [] } = exhibitAt(slug), asWell: Record<string, Record<string, string>> = {};
    /** The notes of `item` that are read as `used` keep their reading. The same name is the same reading; one that is not
     *  there comes along when a note `shows` it now, and not for an old version only. */
    const keepReadings = (item: string, used: readonly (string | undefined)[], shows: boolean) => {
      const to = ids.get(item)!, readAs = made.readAs[item] = asWell[to] ??= {};
      for (const reading of readings.filter((r) => used.includes(r.id) && !(r.id in readAs))) {
        const there = [...exhibitAt(to).readings ?? [], ...made.readings[to] ?? []], taken = there.find((r) => r.id === reading.id);
        const same = taken && nameOf(taken) === nameOf(reading) ? taken : readings.filter((r) => nameOf(r) === nameOf(reading)).length === 1 && there.find((r) => nameOf(r) === nameOf(reading));
        if (!same && !shows) continue;
        const next = same || (taken ? { ...reading, id: mintUlid() } : reading);
        if (!same) (made.readings[to] ??= []).push(next);
        readAs[reading.id] = next.id;
      }
    };
    for (const [id, heads] of headsByLogicalId(notes.log)) {
      const item = [...ids.keys()].find((o) => heads.some((h) => isOn(h, slug, o)));
      if (item === undefined) continue;
      made.notes[id] = item;
      const page = `history/${id}.json`, to = `${logsOf(ids.get(item)!)[0]}/${page}`;
      if (await readText(project, to) !== null) throw new Error(`The note "${id}" is in both exhibits`);
      made.pages.push([`${annotations}/${page}`, to, slug, item]);
      keepReadings(item, heads.map((h) => h.reading), true);
      keepReadings(item, notes.log.filter((h) => h.logicalId === id).map((h) => h.reading), false);
    }
    // On the way back, the readings that came along go, but not one that has a note now, or other words.
    const read = new Set([...notes.log.filter((h) => made.notes[h.logicalId] === undefined).map((h) => h.reading), ...waits.filter((w) => !ids.has(w.objectId)).map((w) => w.reading)]);
    const came = (back?.came[slug] ?? []).filter((c) => !read.has(c.id) && readings.some((now) => now.id === c.id && nameOf(now) === nameOf(c) && now.description === c.description));
    if (came.length > 0) made.unread[slug] = came.map((c) => c.id);
    for (const w of waits) if (ids.has(w.objectId)) keepReadings(w.objectId, [w.reading], true);
  }
  const pairs = [...made.pages, ...made.copies];
  made.made = pairs.map(([, to]) => to);
  made.gone = [...new Set([...made.gone, ...(whole.length > 0 ? pairs : made.pages).map(([from]) => from)])];
  return made;
}

/** Is the note on this item? Only its place says that: its words can link to an item that it is not on. */
function isOn({ target }: AnnotationRecord, slug: string, objectId: string): boolean {
  const place = [{ target }] as unknown as AnnotationLog;
  return readdressLog(place, [{ from: { slug, objectId }, to: { slug: "" } }], BASE, () => undefined) !== place;
}
const nameOf = (r: Reading): string => r.name.trim().toLowerCase();

/** The files of an item: where each one is in an exhibit, with something before its name. */
export function filesOf(o: ObjectMeta): ((slug: string, before?: string) => string)[] {
  const after = (prefix: string, ref: string | undefined) => (ref?.startsWith(prefix) ? [ref.slice(prefix.length)] : []);
  const [assets, thumbs, originals] = MEDIA_DIRS, masters = after(ASSET_PREFIX, o.source);
  const at = (dir: (slug: string) => string, name: string) => (slug: string, before = "") => `${dir(slug)}/${before}${name}`;
  return [
    ...masters.flatMap((name) => [at((s) => `exhibits/${s}/${assets}`, name), at(peaksOf, `${name}.json`)]),
    ...after(THUMB_PREFIX, o.thumbnail).map((name) => at((s) => `exhibits/${s}/${thumbs}`, name)),
    ...new Set([o.originalName, o.provenance?.originalName].filter((n) => n !== undefined)),
  ].map((f) => (typeof f === "string" ? at((s) => `exhibits/${s}/${originals}`, f) : f));
}
export function withNames(o: ObjectMeta, name: (was: string) => string): ObjectMeta {
  const renamed = (prefix: string, ref: string) => (ref.startsWith(prefix) ? prefix + name(ref.slice(prefix.length)) : ref);
  return {
    ...o, source: renamed(ASSET_PREFIX, o.source),
    ...(o.thumbnail === undefined ? {} : { thumbnail: renamed(THUMB_PREFIX, o.thumbnail) }),
    ...(o.originalName === undefined ? {} : { originalName: name(o.originalName) }),
    ...(o.provenance ? { provenance: { ...o.provenance, originalName: name(o.provenance.originalName) } } : {}),
  };
}

/** The notes of an exhibit, each at the working address of its item. */
export async function readNotes(project: FsDirectory, annotations: string, { slug, objects }: Pick<ExhibitMeta, "slug" | "objects">) {
  try {
    const { dir, name } = await placeOf(project, annotations);
    const { log, corrupt } = await readAnnotationsReport(await dir.getDirectory(name), "working");
    return { log: toWorkingAddresses(log, slug, objects.map((o) => o.id)), corrupt };
  } catch (e) {
    if (isNotFound(e)) return { log: [], corrupt: [] };
    throw e;
  }
}

function backOf(meta: LibraryMeta, { moves, readings, before }: Plan, mixed: Mixed): Back {
  const left = meta.exhibits.filter((e) => moves.some((m) => m.from.slug === e.slug && !isWhole(m)));
  return {
    moves: moves.map(({ from, to }) => ({ from: { ...from, slug: to.slug }, to: { slug: from.slug } })), mixed, came: readings, before,
    order: Object.fromEntries(left.map((e) => [e.slug, e.objects.map((o) => o.id)])),
    covers: Object.fromEntries(left.flatMap((e) => (isDerivedCover(e) ? [[e.slug, e.cover!]] : []))),
  };
}

/** The library after the move. */
function moved(meta: LibraryMeta, { moves, items, readings, unread, order, covers }: Moving, relink: Relink): LibraryMeta {
  const exhibits = meta.exhibits.map((e) => {
    const goes = moves.filter((m) => m.from.slug === e.slug), whole = goes.find(isWhole);
    if (whole) return { ...e, slug: whole.to.slug };
    const come = moves.filter((m) => m.to.slug === e.slug).map((m) => items[m.from.objectId!]!).filter((o) => !e.objects.some((there) => there.id === o.id));
    if (goes.length + come.length === 0) return e;
    const { cover, readings: were = [] } = e, went = new Set(goes.map((m) => m.from.objectId!)), came = new Set(come.map((o) => o.id));
    const stay = e.objects.filter((o) => !went.has(o.id)), first = order[e.slug]?.flatMap((id) => [...stay, ...come].find((o) => o.id === id) ?? []);
    const next: ExhibitMeta = { ...e, objects: first ? putBack(stay, first, came) : [...stay, ...come] };
    const read = [...were.filter((r) => !unread[e.slug]?.includes(r.id)), ...(readings[e.slug] ?? []).filter((r) => !were.some((there) => there.id === r.id))];
    if (read.length > 0) next.readings = read; else delete next.readings;
    // A library that was opened has the cover that its publish made from an item. It is made again from those that stay.
    const shown = cover === undefined ? covers[e.slug] : goes.length > 0 && isDerivedCover(e) ? undefined : cover;
    if (shown === undefined) delete next.cover; else next.cover = shown;
    return next;
  });
  return eachText({ ...meta, exhibits }, relink, "library");
}

function isDerivedCover({ cover, ...e }: ExhibitMeta): boolean {
  return cover !== undefined && toExhibitsJson(workingToLibrary({ exhibits: [e] })).exhibits[0]!.cover === cover;
}

/** An edit of the library that the page which stopped could not store (parked-library.ts) can have no other copy. It was
 *  made over the old addresses, so it goes along: it gets the new ones, and waits for the stored library as it is now. */
function takeParkedAlong(text: string, moving: Moving, relink: Relink): void {
  const edited = readJson<{ library?: LibraryMeta }>("archie.parkedLibrary")?.library;
  if (!Array.isArray(edited?.exhibits) || hasArrived(edited, moving)) return;
  const next = moved(edited, moving, relink);
  libraryIsStored(text);
  parkLibrary(next);
}
const hasArrived = (meta: LibraryMeta, { arrives }: Moving): boolean =>
  arrives.every(({ slug, exhibit, object }) => meta.exhibits.some((e) => e.slug === slug && (exhibit === undefined || e.id === exhibit) && (object === undefined || e.objects.some((o) => o.id === object))));

// --- the move ----------------------------------------------------------------------------------------------------

/** Nothing moved, and its message tells the person why. */
export class CannotMoveError extends Error { override name = "CannotMoveError"; }
/** The media are here twice for a moment. That there is no room for it shows only when a
 *  write fails: what a browser says of its free space is not true (persistAsset in ingest-flows.ts has the measurement). */
export class NoRoomError extends CannotMoveError {
  override name = "NoRoomError";
  constructor(cause: unknown) {
    super("There is not enough free space: for a moment, this needs room for a second copy of the media. Nothing was changed. Free some space, then try again.", { cause });
  }
}

/** Make `moves`: whole exhibits, or items, not both. When it rejects, nothing has moved. */
export const moveContent = (moves: readonly Move[], library: OpenLibrary): Promise<Moved> => make(moves, library, null);

/** Take a move back. What came after it stays: other items, notes and words. */
export const moveBack = ({ back }: Moved, library: OpenLibrary): Promise<Moved> => make(back.moves, library, back);

/** What holds every save that a move must not meet. In the order in which an import and a clean-up hold them
 *  (ingest-flows.ts, unused-media.ts), or two wait for each other. */
const holdAll = <T>(exhibits: readonly { slug: string }[], job: () => Promise<T>): Promise<T> =>
  holdSaves([FOLDER_QUEUE, "undo-delete", "library-meta", "pending-notes", TYPING_QUEUE, ...exhibits.flatMap((e) => [`ann:${e.slug}`, `structure:${e.slug}`])], job);

async function make(moves: readonly Move[], library: OpenLibrary, back: Back | null): Promise<Moved> {
  assertMayPersist();
  const id = openLibraryId();
  if (!(await library.close())) throw new Error("Not all of the work is stored, so nothing was moved");
  return holdAll(library.now().exhibits, async () => {
    if (openLibraryId() !== id) throw new Error("Another library is open now");
    await assertLibraryStays();
    const project = await residentProjectDir(false);
    if (!project) throw new Error("This browser has no storage");
    const earlier = await settle(project); // one whose end failed
    for (const { slug, objects } of library.now().exhibits) {
      if (!hasParkedNotes(slug)) continue;
      await restoreParkedNotes(slug, (await openExhibitAnnotationsDir(slug))!, library.author, BASE, objects);
      if (hasParkedNotes(slug)) throw new CannotMoveError("Some notes are not stored yet, so nothing was moved. Reload the page, then try again.");
    }
    const turning = (await openTurns(project)).filter((t) => moves.some((m) => m.from.slug === t.slug && m.from.objectId === t.id));
    if (turning.length > 0) throw new CannotMoveError("A picture that goes along is not turned to the end, so nothing was moved. Reload the page, then try again.");
    const todo = await plan(project, moves, library.now(), back), found: Mixed = {}, relink = relinkerOf(todo, found);
    const itemsAt = new Map(library.now().exhibits.map((e) => [e.slug, e.objects.map((o) => o.id)]));
    const wayBack = backOf(library.now(), todo, found);
    const both = (end: EndedMove): Moved => ({
      back: wayBack, changed: [...new Set([...earlier?.changed ?? [], ...end.changed])],
      filled: [...earlier?.filled ?? [], ...end.filled], left: [...earlier?.left ?? [], ...end.left],
    });
    const { copies, pages, readAs, before, ...record } = todo;
    try {
      await writeText(project, MOVING_FILE, JSON.stringify(record));
      await eachOf(pages, async ([from, to, slug, item]) => {
        if (!(await changeJson(project, from, (data) => movePage(data, moves, relink, slug, itemsAt.get(slug)!, readAs[item ?? ""]), to))) copies.push([from, to]);
      });
      await copyFiles(project, copies);
      await changePending(project, (map) => waiting(map, moves, "both", relink, readAs));
      const now = library.now(), next = moved(now, todo, relink);
      await saveLibraryMeta(next);
      const later = library.now();
      library.show(later === now ? next : moved(later, todo, relink), later === now);
    } catch (e) {
      // The save can have landed and then failed, so library.json says which way it goes.
      const end = await settle(project, relink).catch((again: unknown) => { console.error("[store] a move could not be taken back; the next start does it", again); return null; });
      if (!end?.arrived) throw (e as Error | null)?.name === "QuotaExceededError" ? new NoRoomError(e) : e;
      library.show(moved(library.now(), todo, relink), false);
      return both(end);
    }
    try {
      return both((await settle(project, relink))!);
    } catch (e) {
      console.error("[store] a move is stored, but not all links follow yet; the next start does it", e);
      return both({ ...placesOf(todo), changed: library.now().exhibits.map((x) => x.slug) });
    }
  });
}

/** `finishMoves` of stopped-move.ts. */
export async function endMove(project: FsDirectory): Promise<EndedMove | null> {
  const end = await settle(project), meta = await listed(project);
  if (meta) followParkedNotes(meta.exhibits);
  return end?.arrived ? end : null;
}

/** `endLater` of stopped-move.ts: while the library is open, take back a move that did not arrive. Rejects while a file is
 *  still in use, at once, because the saves of the page wait for this. One that arrived changes links in what the page has
 *  read already, so the next start ends it. */
export async function takeBackLate(): Promise<void> {
  const project = await residentProjectDir(false), meta = project && await listed(project);
  if (!meta) return;
  await holdAll(meta.exhibits, async () => {
    assertMayPersist();
    await assertLibraryStays();
    const moving = await readMoving(project), now = await listed(project);
    if (moving === null || moving === "torn" || !now || hasArrived(now, moving)) return;
    await removePaths(project, moving.made, 1);
    await settle(project);
  });
}

async function listed(project: FsDirectory): Promise<LibraryMeta | null> {
  try {
    const meta = JSON.parse(await readLibraryText(project) ?? "") as LibraryMeta | null;
    return Array.isArray(meta?.exhibits) ? meta : null;
  } catch (e) { if (e instanceof SyntaxError) return null; throw e; }
}

/** For a linked folder. It has each file of an item under the same name as the store. */
function placesOf({ moves, gone }: Moving): Pick<EndedMove, "filled" | "left"> {
  const left: Removal[] = moves.map(({ from }) => (from.objectId === undefined ? { slug: from.slug } : { slug: from.slug, objId: from.objectId }));
  const [assets, , originals] = MEDIA_DIRS;
  for (const { from } of moves.filter((m) => !isWhole(m)).filter((m, i, all) => all.findIndex((o) => o.from.slug === m.from.slug) === i)) {
    for (const path of gone) for (const [dir, field] of [[assets, "assetName"], [originals, "originalName"]] as const) {
      const at = `exhibits/${from.slug}/${dir}`;
      if (within(path, at)) left.push({ slug: from.slug, objId: from.objectId!, [field]: path.slice(at.length + 1) });
    }
  }
  return { filled: [...new Set(moves.map((m) => m.to.slug))], left };
}

/** Bring a move that began to one of its two ends. Each step can be made again. */
async function settle(project: FsDirectory, relinker?: Relink): Promise<EndedMove & { arrived: boolean } | null> {
  const moving = await readMoving(project);
  if (moving === null) return null;
  if (moving === "torn") { await removePaths(project, [MOVING_FILE]); return null; }
  const meta = await listed(project);
  if (!meta) return null; // damaged: both places stay until the list is back
  const { moves, made, gone } = moving;
  const arrived = hasArrived(meta, moving);
  const changed = new Set<string>();
  if (arrived) {
    const relink = relinker ?? relinkerOf(moving, {});
    takeParkedAlong((await readLibraryText(project))!, moving, relink);
    for (const m of moves) changed.add(m.to.slug);
    for (const m of moves) if (!isWhole(m)) changed.add(m.from.slug);
    for (const { slug } of meta.exhibits) {
      const pages = (await Promise.all(logsOf(slug).map((log) => pathsIn(project, log)))).flat();
      await eachOf(pages, async (path) => { if (await changeJson(project, path, (data) => eachText(data, relink))) changed.add(slug); });
    }
    await changePending(project, (map) => waiting(map, moves, "to", relink));
    await changeJson(project, TYPING_FILE, (drafts) => eachDraft(drafts, moves));
    await changeJson(project, TURNING_FILE, (turns) => eachTurn(turns, moves));
    for (const m of moves) if (isWhole(m)) moveImportFreshness(m.from.slug, m.to.slug);
    await removePaths(project, gone);
    // The page of current notes is made from the histories, so it is right when they are.
    for (const slug of new Set(moves.filter((m) => !isWhole(m)).flatMap((m) => [m.from.slug, m.to.slug]))) {
      const [annotations] = logsOf(slug), { log } = await readNotes(project, annotations!, meta.exhibits.find((e) => e.slug === slug) ?? { slug, objects: [] });
      const { dir } = await placeOf(project, `${annotations}/heads.json`, true);
      await writeAnnotations(dir, "working", log, { baseUrl: BASE }, new Set());
    }
  } else {
    // The page reads the notes that wait, and stores them again, also when a file below cannot go yet.
    await changePending(project, (map) => waiting(map, moves, "from", (text) => text));
    await removePaths(project, made);
  }
  const places = arrived ? placesOf(moving) : { filled: [], left: [] };
  await tellRemovals(places.left);
  await removePaths(project, [MOVING_FILE]);
  return { arrived, changed: [...changed], ...places };
}

type Waiting = Record<string, PendingNote[]>;
const changePending = (project: FsDirectory, change: (map: Waiting) => Waiting) => changeJson(project, "pending-notes.json", (data) => change(data as Waiting));
/** The notes that wait for a place, at both addresses while the move runs, and at one of them at its end. */
function waiting(map: Waiting, moves: readonly Move[], at: "both" | "from" | "to", relink: Relink, readAs: Plan["readAs"] = {}): Waiting {
  let next = map;
  for (const { from, to } of moves) {
    const goes = (n: PendingNote) => from.objectId === undefined || n.objectId === from.objectId;
    const put = (slug: string, notes: PendingNote[]) => {
      if (notes.length === (next[slug]?.length ?? 0)) return;
      const { [slug]: _, ...others } = next;
      next = notes.length > 0 ? { ...next, [slug]: notes } : others;
    };
    if (at === "both") put(to.slug, [...next[to.slug] ?? [], ...(next[from.slug] ?? []).filter(goes).map((n) => { const reading = readAs[n.objectId]?.[n.reading ?? ""]; return reading === undefined ? n : { ...n, reading }; })]);
    else { const leaves = at === "from" ? to.slug : from.slug; put(leaves, (next[leaves] ?? []).filter((n) => !goes(n))); }
  }
  if (at !== "to") return next;
  // Not by the address in the key: that is what changes.
  const texts = Object.entries(next).map(([slug, notes]) => [slug, eachText(notes, relink, "waiting")] as const);
  return texts.some(([slug, notes]) => notes !== next[slug]) ? Object.fromEntries(texts) : next;
}
/** The turns of an exhibit that has another address now (turn-picture.ts), for the start that ends them or removes their first
 *  pictures. An item that goes has no turn in the middle, and its first picture stays where it was. */
function eachTurn(turns: unknown, moves: readonly Move[]): unknown {
  if (!Array.isArray(turns)) return turns;
  let changed = false;
  type At = Record<string, W3CTarget>;
  const next = (turns as { slug: string; places: At; was?: { places: At } }[]).map((t) => {
    const move = moves.find((m) => isWhole(m) && m.from.slug === t.slug);
    if (!move) return t;
    changed = true;
    const places = (at: At): At => Object.fromEntries(Object.entries(at).map(([rev, target]) => [rev, readdressLog([{ target }] as unknown as AnnotationLog, moves, BASE, () => undefined)[0]!.target]));
    return { ...t, slug: move.to.slug, places: places(t.places), ...(t.was ? { was: { ...t.was, places: places(t.was.places) } } : {}) };
  });
  return changed ? next : turns;
}
/** Words that were being typed when an earlier page crashed. */
function eachDraft(drafts: unknown, moves: readonly Move[]): unknown {
  if (!Array.isArray(drafts)) return drafts;
  let changed = false;
  const next = (drafts as { slug: string; item: string }[]).map((d) => {
    const move = moves.find((m) => m.from.slug === d.slug && (isWhole(m) || m.from.objectId === d.item));
    if (!move) return d;
    changed = true;
    return { ...d, slug: move.to.slug };
  });
  return changed ? next : drafts;
}
