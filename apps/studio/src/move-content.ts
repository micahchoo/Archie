// Moves an exhibit to another address, or items to another exhibit, in the store (ADR-0031). It is stored with one save
// that counts, of library.json. `moving.json` says before the first write what will be made and what will go. So a page
// that closes at any moment leaves all of the old, or all of the new, for `finishMoves` at the next start.
import {
  ASSET_PREFIX, THUMB_PREFIX, WORKING_IRI_BASE as BASE, headsByLogicalId, isNotFound, readAnnotationsReport, readdressLog, readdressText,
  writeAnnotations, type AnnotationLog, type ClientId, type FsDirectory, type ItemOfNote, type Move,
} from "@render/core";
import { MEDIA_DIRS, copyFiles, eachOf, placeOf } from "./asset-store.js";
import { moveImportFreshness } from "./import-freshness.js";
import { openLibraryId } from "./open-library.js";
import { libraryIsStored, parkLibrary } from "./parked-library.js";
import { followParkedNotes, hasParkedNotes, restoreParkedNotes } from "./parked-notes.js";
import { readJson } from "./persisted.js";
import { assertLibraryStays, residentProjectAtRoot, residentProjectDir } from "./resident-store.js";
import { FOLDER_QUEUE, assertMayPersist, holdSaves } from "./save-queue.svelte.js";
import { openExhibitAnnotationsDir, readLibraryText, removeWhenFree, saveLibraryMeta, storedAddresses, type ExhibitMeta, type LibraryMeta, type ObjectMeta, type PendingNote } from "./store.js";
import { MOVING_FILE, readMoving, type Moving } from "./stopped-move.js";
import { TYPING_FILE, TYPING_QUEUE } from "./typing-draft.svelte.js";

/** Texts that already had a link to the new place, and that this move changed too. By the place of the text. Without them
 *  the way back would also take those links along. */
export type Mixed = Record<string, string>;

export interface OpenLibrary {
  /** Store all that is on the screen, and forget the open exhibit and the section logs: what they hold has the old
   *  addresses. False: something could not be stored. Nobody may write until the move has ended. */
  close(): Promise<boolean>;
  now(): LibraryMeta;
  /** `stored` is false when something else changed the library meanwhile, so it needs one more save. */
  show(meta: LibraryMeta, stored: boolean): void;
  author: () => ClientId;
}

export interface Moved {
  /** Give it to the move that takes this one back. */
  mixed: Mixed;
  /** The exhibits in which something changed: a linked folder has to write them again. */
  changed: string[];
}

const isWhole = (m: Move): boolean => m.from.objectId === undefined;
const within = (path: string, dir: string): boolean => path.startsWith(`${dir}/`);
/** The first exhibit there was has its logs at the top (store.ts exhibitDir). */
const logsOf = (slug: string): string[] => ["annotations", "structure"].map((log) => (slug === "sample" ? log : `exhibits/${slug}/${log}`));
const peaksOf = (slug: string): string => (residentProjectAtRoot() ? `.archie-cache/peaks/${slug}` : `exhibits/${slug}/assets-peaks`);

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

async function pathsIn(project: FsDirectory, path: string): Promise<string[]> {
  try {
    const { dir, name } = await placeOf(project, path), found: string[] = [], within = await dir.getDirectory(name);
    for await (const e of within.entries()) found.push(...(e.kind === "file" ? [`${path}/${e.name}`] : await pathsIn(project, `${path}/${e.name}`)));
    return found.sort();
  } catch (e) {
    if (isNotFound(e)) return [];
    throw e;
  }
}
async function readText(project: FsDirectory, path: string): Promise<string | null> {
  try {
    const { dir, name } = await placeOf(project, path);
    return new TextDecoder().decode(await (await dir.getFile(name)).readable());
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}
async function writeText(project: FsDirectory, path: string, text: string): Promise<void> {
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
/** Remove files, and the directories that are empty then. */
async function removePaths(project: FsDirectory, paths: readonly string[]): Promise<void> {
  const dirs = new Set<string>();
  const remove = async (path: string, ifEmpty = false) => {
    try {
      const { dir, name } = await placeOf(project, path);
      if (ifEmpty) for await (const _ of (await dir.getDirectory(name)).entries()) return;
      await removeWhenFree(dir, name);
    } catch (e) { if (!isNotFound(e)) throw e; }
  };
  for (const path of paths) {
    await remove(path);
    for (let at = path.lastIndexOf("/"); at > 0; at = path.lastIndexOf("/", at - 1)) dirs.add(path.slice(0, at));
  }
  dirs.delete("exhibits");
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) await remove(dir, true);
}
/** One page of notes, or of the history of a section, with the new addresses. */
function movePage(data: unknown, moves: readonly Move[], relink: Relink): unknown {
  const page = eachText(data, relink) as { items?: unknown };
  if (!Array.isArray(page?.items)) return page;
  let changed = false;
  const items = page.items.map((item: { target?: unknown } | null) => {
    if (!item?.target) return item;
    const [moved] = readdressLog([{ target: item.target }] as unknown as AnnotationLog, moves, BASE, () => undefined);
    if (moved!.target === item.target) return item;
    changed = true;
    return { ...item, target: moved!.target };
  });
  return changed ? { ...page, items } : page;
}

// --- the plan ----------------------------------------------------------------------------------------------------

interface Plan extends Moving {
  /** Files as they are, and pages that change. */
  copies: [from: string, to: string][];
  pages: [from: string, to: string][];
}

async function plan(project: FsDirectory, moves: readonly Move[], meta: LibraryMeta, mixed: Mixed): Promise<Plan> {
  const made: Plan = { moves: [...moves], arrives: [], made: [], gone: [], notes: {}, mixed, copies: [], pages: [], items: {}, also: {} };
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
      if (log >= 0) made.pages.push([path, toLogs[log]! + path.slice(logs[log]!.length)]);
      else made.copies.push([path, within(path, dir) ? `exhibits/${to.slug}${path.slice(dir.length)}` : peaksOf(to.slug) + path.slice(peaks.length)]);
    }
  }

  const ofItems = moves.filter((m) => !isWhole(m));
  for (const slug of new Set(ofItems.map((m) => m.from.slug))) {
    const ids = new Map(ofItems.filter((m) => m.from.slug === slug).map((m) => [m.from.objectId!, m.to.slug])), { objects } = exhibitAt(slug);
    const stay = new Set(objects.filter((o) => !ids.has(o.id)).flatMap(filesOf).map((f) => f.path(slug)));
    for (const [id, to] of ids) {
      const object = objects.find((o) => o.id === id);
      exhibitAt(to);
      if (!object) throw new Error(`"${slug}" has no item "${id}"`);
      made.arrives.push({ slug: to, object: id });
      const files = filesOf(object), there = new Set([...await pathsIn(project, `exhibits/${to}`), ...await pathsIn(project, peaksOf(to)), ...made.copies.map(([, at]) => at)]);
      let before = "";
      for (let n = 1; files.some((f) => there.has(f.path(to, before))); n++) before = `${id}-${n > 1 ? `${n}-` : ""}`;
      made.items[id] = before === "" ? object : withNames(object, before);
      const stored = new Set([...await pathsIn(project, `exhibits/${slug}`), ...await pathsIn(project, peaksOf(slug))]);
      for (const f of files) {
        const path = f.path(slug);
        if (!stored.has(path)) continue;
        made.copies.push([path, f.path(to, before)]);
        if (!stay.has(path)) made.gone.push(path);
      }
    }
    const [annotations] = logsOf(slug), notes = await readNotes(project, annotations!);
    if (notes.corrupt.length > 0) throw new Error(`Some notes of "${slug}" cannot be read, so it is not known which of them go along`);
    for (const [id, heads] of headsByLogicalId(notes.log)) {
      const item = [...ids.keys()].find((o) => heads.some((h) => readdressLog([h], [{ from: { slug, objectId: o }, to: { slug: "" } }], BASE, () => undefined)[0] !== h));
      if (item === undefined) continue;
      made.notes[id] = item;
      const page = `history/${id}.json`, to = `${logsOf(ids.get(item)!)[0]}/${page}`;
      if (await readText(project, to) !== null) throw new Error(`The note "${id}" is in both exhibits`);
      made.pages.push([`${annotations}/${page}`, to]);
    }
  }
  const pairs = [...made.pages, ...made.copies];
  made.made = pairs.map(([, to]) => to);
  made.gone = [...new Set([...made.gone, ...(whole.length > 0 ? pairs : made.pages).map(([from]) => from)])];
  return made;
}

/** The files of an item: where each one is in an exhibit, with something before its name. */
function filesOf(o: ObjectMeta): { path(slug: string, before?: string): string }[] {
  const after = (prefix: string, ref: string | undefined) => (ref?.startsWith(prefix) ? [ref.slice(prefix.length)] : []);
  const [assets, thumbs, originals] = MEDIA_DIRS, masters = after(ASSET_PREFIX, o.source);
  const at = (dir: (slug: string) => string, name: string) => ({ path: (slug: string, before = "") => `${dir(slug)}/${before}${name}` });
  return [
    ...masters.flatMap((name) => [at((s) => `exhibits/${s}/${assets}`, name), at(peaksOf, `${name}.json`)]),
    ...after(THUMB_PREFIX, o.thumbnail).map((name) => at((s) => `exhibits/${s}/${thumbs}`, name)),
    ...new Set([o.originalName, o.provenance?.originalName].filter((n) => n !== undefined)),
  ].map((f) => (typeof f === "string" ? at((s) => `exhibits/${s}/${originals}`, f) : f));
}
function withNames(o: ObjectMeta, before: string): ObjectMeta {
  const renamed = (prefix: string, ref: string) => (ref.startsWith(prefix) ? prefix + before + ref.slice(prefix.length) : ref);
  return {
    ...o, source: renamed(ASSET_PREFIX, o.source),
    ...(o.thumbnail === undefined ? {} : { thumbnail: renamed(THUMB_PREFIX, o.thumbnail) }),
    ...(o.originalName === undefined ? {} : { originalName: before + o.originalName }),
    ...(o.provenance ? { provenance: { ...o.provenance, originalName: before + o.provenance.originalName } } : {}),
  };
}

async function readNotes(project: FsDirectory, annotations: string) {
  try {
    const { dir, name } = await placeOf(project, annotations);
    return await readAnnotationsReport(await dir.getDirectory(name), "working");
  } catch (e) {
    if (isNotFound(e)) return { log: [], corrupt: [] };
    throw e;
  }
}

/** The library after the move. */
function moved(meta: LibraryMeta, { moves, items }: Moving, relink: Relink): LibraryMeta {
  const exhibits = meta.exhibits.map((e) => {
    const goes = moves.filter((m) => m.from.slug === e.slug), whole = goes.find(isWhole);
    if (whole) return { ...e, slug: whole.to.slug };
    const come = moves.filter((m) => m.to.slug === e.slug).map((m) => items[m.from.objectId!]!).filter((o) => !e.objects.some((there) => there.id === o.id));
    if (goes.length + come.length === 0) return e;
    return { ...e, objects: [...e.objects.filter((o) => !goes.some((m) => m.from.objectId === o.id)), ...come] };
  });
  return eachText({ ...meta, exhibits }, relink, "library");
}

/** What `next` has otherwise than `plain`, by exhibit. Null: the field is gone. */
function fieldsOf(plain: LibraryMeta, next: LibraryMeta): Moving["also"] {
  return Object.fromEntries(next.exhibits.flatMap((e) => {
    const was = plain.exhibits.find((p) => p.id === e.id);
    if (!was || was === e) return [];
    const fields = [...new Set([...Object.keys(was), ...Object.keys(e)])] as (keyof ExhibitMeta)[];
    const other = fields.filter((f) => JSON.stringify(was[f]) !== JSON.stringify(e[f]));
    return other.length > 0 ? [[e.id, Object.fromEntries(other.map((f) => [f, e[f] ?? null]))]] : [];
  }));
}
/** An edit of the library that the page which stopped could not store (parked-library.ts) can have no other copy. It was
 *  made over the old addresses, so it goes along: it gets the new ones, and waits for the stored library as it is now. */
function takeParkedAlong(text: string, moving: Moving, relink: Relink): void {
  const edited = readJson<{ library?: LibraryMeta }>("archie.parkedLibrary")?.library;
  if (!Array.isArray(edited?.exhibits) || hasArrived(edited, moving)) return;
  const next = moved(edited, moving, relink);
  libraryIsStored(text);
  parkLibrary({ ...next, exhibits: next.exhibits.map((e) => {
    const { [e.id]: fields } = moving.also;
    return fields ? Object.fromEntries(Object.entries({ ...e, ...fields }).filter(([, value]) => value !== null)) as unknown as ExhibitMeta : e;
  }) });
}
const hasArrived = (meta: LibraryMeta, { arrives }: Moving): boolean =>
  arrives.every(({ slug, exhibit, object }) => meta.exhibits.some((e) => e.slug === slug && (exhibit === undefined || e.id === exhibit) && (object === undefined || e.objects.some((o) => o.id === object))));

// --- the move ----------------------------------------------------------------------------------------------------

/** Its message is for the person. The media are here twice for a moment. That there is no room for it shows only when a
 *  write fails: what a browser says of its free space is not true (persistAsset in ingest-flows.ts has the measurement). */
export class NoRoomError extends Error {
  override name = "NoRoomError";
  constructor(cause: unknown) {
    super("There is not enough free space: for a moment, this needs room for a second copy of the media. Nothing was changed. Free some space, then try again.", { cause });
  }
}

/**
 * Make `moves`: whole exhibits, or items, not both. When it rejects, nothing has moved. `also` is what else changes in the
 * same save, for example the sections of an item that goes. `mixed` comes from the move that this one takes back.
 */
export async function moveContent(moves: readonly Move[], library: OpenLibrary, { also = (meta) => meta, mixed = {} }: { also?: (meta: LibraryMeta) => LibraryMeta; mixed?: Mixed } = {}): Promise<Moved> {
  assertMayPersist();
  const id = openLibraryId();
  if (!(await library.close())) throw new Error("Not all of the work is stored, so nothing was moved");
  const logs = library.now().exhibits.flatMap((e) => [`ann:${e.slug}`, `structure:${e.slug}`]);
  // In the order in which an import and a clean-up hold them (ingest-flows.ts, unused-media.ts), or two wait for each other.
  return holdSaves([FOLDER_QUEUE, "undo-delete", "library-meta", "pending-notes", TYPING_QUEUE, ...logs], async () => {
    if (openLibraryId() !== id) throw new Error("Another library is open now");
    await assertLibraryStays();
    const project = await residentProjectDir(false);
    if (!project) throw new Error("This browser has no storage");
    const earlier = await settle(project); // one whose end failed
    for (const { slug } of library.now().exhibits) {
      if (!hasParkedNotes(slug)) continue;
      await restoreParkedNotes(slug, (await openExhibitAnnotationsDir(slug))!, library.author, BASE);
      if (hasParkedNotes(slug)) throw new Error(`Some notes of "${slug}" are not stored, so nothing was moved`);
    }
    const todo = await plan(project, moves, library.now(), mixed), found: Mixed = {}, relink = relinkerOf(todo, found);
    const both = (changed: string[]) => [...new Set([...earlier?.changed ?? [], ...changed])];
    const { copies, pages, ...record } = todo;
    const plain = moved(library.now(), todo, relinkerOf(todo, {}));
    record.also = fieldsOf(plain, also(plain));
    try {
      await writeText(project, MOVING_FILE, JSON.stringify(record));
      await eachOf(pages, async ([from, to]) => {
        if (!(await changeJson(project, from, (data) => movePage(data, moves, relink), to))) copies.push([from, to]);
      });
      await copyFiles(project, copies);
      await changePending(project, (map) => waiting(map, moves, "both", relink));
      const now = library.now(), next = also(moved(now, todo, relink));
      await saveLibraryMeta(next);
      const later = library.now();
      library.show(later === now ? next : also(moved(later, todo, relink)), later === now);
    } catch (e) {
      // The save can have landed and then failed, so library.json says which way it goes.
      const end = await settle(project, relink).catch((again: unknown) => { console.error("[store] a move could not be taken back; the next start does it", again); return null; });
      if (!end?.arrived) throw (e as Error | null)?.name === "QuotaExceededError" ? new NoRoomError(e) : e;
      library.show(also(moved(library.now(), todo, relink)), false);
      return { mixed: found, changed: both(end.changed) };
    }
    try {
      return { mixed: found, changed: both((await settle(project, relink))!.changed) };
    } catch (e) {
      console.error("[store] a move is stored, but not all links follow yet; the next start does it", e);
      return { mixed: found, changed: library.now().exhibits.map((x) => x.slug) };
    }
  });
}

/** `finishMoves` of stopped-move.ts. */
export async function endMove(project: FsDirectory): Promise<string[] | null> {
  const end = await settle(project), meta = await listed(project);
  if (meta) followParkedNotes(meta.exhibits);
  return end?.arrived ? end.changed : null;
}

async function listed(project: FsDirectory): Promise<LibraryMeta | null> {
  try {
    const meta = JSON.parse(await readLibraryText(project) ?? "") as LibraryMeta | null;
    return Array.isArray(meta?.exhibits) ? meta : null;
  } catch (e) { if (e instanceof SyntaxError) return null; throw e; }
}

/** Bring a move that began to one of its two ends. Each step can be made again. */
async function settle(project: FsDirectory, relinker?: Relink): Promise<{ arrived: boolean; changed: string[] } | null> {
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
    for (const m of moves) if (isWhole(m)) moveImportFreshness(m.from.slug, m.to.slug);
    await removePaths(project, gone);
    // The page of current notes is made from the histories, so it is right when they are.
    for (const slug of new Set(moves.filter((m) => !isWhole(m)).flatMap((m) => [m.from.slug, m.to.slug]))) {
      const [annotations] = logsOf(slug), { log } = await readNotes(project, annotations!);
      const { dir } = await placeOf(project, `${annotations}/heads.json`, true);
      await writeAnnotations(dir, "working", log, { baseUrl: BASE }, new Set());
    }
  } else {
    await removePaths(project, made);
    await changePending(project, (map) => waiting(map, moves, "from", (text) => text));
  }
  await removePaths(project, [MOVING_FILE]);
  return { arrived, changed: [...changed] };
}

type Waiting = Record<string, PendingNote[]>;
const changePending = (project: FsDirectory, change: (map: Waiting) => Waiting) => changeJson(project, "pending-notes.json", (data) => change(data as Waiting));
/** The notes that wait for a place, at both addresses while the move runs, and at one of them at its end. */
function waiting(map: Waiting, moves: readonly Move[], at: "both" | "from" | "to", relink: Relink): Waiting {
  let next = map;
  for (const { from, to } of moves) {
    const goes = (n: PendingNote) => from.objectId === undefined || n.objectId === from.objectId;
    const put = (slug: string, notes: PendingNote[]) => {
      if (notes.length === (next[slug]?.length ?? 0)) return;
      const { [slug]: _, ...others } = next;
      next = notes.length > 0 ? { ...next, [slug]: notes } : others;
    };
    if (at === "both") put(to.slug, [...next[to.slug] ?? [], ...(next[from.slug] ?? []).filter(goes)]);
    else { const leaves = at === "from" ? to.slug : from.slug; put(leaves, (next[leaves] ?? []).filter((n) => !goes(n))); }
  }
  if (at !== "to") return next;
  // Not by the address in the key: that is what changes.
  const texts = Object.entries(next).map(([slug, notes]) => [slug, eachText(notes, relink, "waiting")] as const);
  return texts.some(([slug, notes]) => notes !== next[slug]) ? Object.fromEntries(texts) : next;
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
