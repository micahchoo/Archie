// Joins a colleague's library with the stored one, in the store (ADR-0032). library-join.ts says what the joined library is.
//
// First the media of the items that come are copied, to places where nothing is; a small file names them. Then one file,
// `joining.json`, says all else that changes, as it is after the join. When that file is whole, the join counts, and the
// stores follow. So a page that closes at any moment leaves the library as it was, or all of the join, for `finishJoin` at
// the next start. Undo is the same act with what was there before.
//
// Not a second library beside the first (ADR-0027): that copies every picture that is here already.
import {
  ASSET_PREFIX, AnnotationSession, MemoryFilesystem, WORKING_IRI_BASE as BASE, asExhibitId, isBundledExample, isNotFound, libraryToWorking, localSectionId, objIdFromCanvasId, readStructureReport, targetSource, toWorkingAddresses, writeAnnotations, writeStructure,
  type AnnotationLog, type FsDirectory, type Filesystem, type LoadedLibrary, type SectionLog,
} from "@render/core";
import { migrateLibraryDir } from "./migrate-ids.js";
import { readRecord, writeRecord } from "./act-record.js";
import { MEDIA_DIRS } from "./asset-store.js";
import { copyMediaFrom, eachOf } from "./media-files.js";
import { tellRemovals, type Removal } from "./link-record.js";
import { addressesInStore } from "./exhibit-addresses.js";
import { planJoin, type JoinPlan, type JoinSide, type Thing } from "./library-join.js";
import { filesOf, logsOf, pathsIn, peaksOf, readNotes, readText, removePaths, withNames, writeText, type OpenLibrary } from "./move-content.js";
import { openLibraryId } from "./open-library.js";
import { hasParkedNotes, restoreParkedNotes } from "./parked-notes.js";
import { assertLibraryStays, residentExternallyChanged, residentProjectDir } from "./resident-store.js";
import { FOLDER_QUEUE, assertMayPersist, holdSaves } from "./save-queue.svelte.js";
import { JOINING_FILE, JOIN_MEDIA_FILE } from "./stopped-join.js";
import { readMoving, type EndedMove } from "./stopped-move.js";
import { ResidentExternalChangeError, exhibitDir, loadPendingNotes, openExhibitAnnotationsDir, readLibraryText, removeWhenFree, saveLibraryMeta, writeLibraryText, type LibraryMeta } from "./store.js";
import { readIncomingStructure } from "./structure-import.js";
import { openTurns } from "./turns-on-demand.js";
import { TYPING_QUEUE } from "./typing-draft.svelte.js";

/** A library that was read from a file or a folder. */
export interface Incoming { loaded: LoadedLibrary; fs: Filesystem }
export interface Joining {
  library: LibraryMeta;
  /** The pages of notes and sections, by path. Null: it is not there. */
  pages: Record<string, string | null>;
  /** Files, and whole exhibits, that nothing needs after this. Only an Undo has them. */
  gone: string[];
  end: EndedMove;
}
export interface Joined extends EndedMove {
  plan: JoinPlan;
  /** Media files that the other library names and could not give. */
  missing: string[];
  /** For `undoJoin`. */
  back: Joining;
  /** The library after the join, and the notes and sections of what changed. An Undo takes back that, and nothing later. */
  after: { library: LibraryMeta; logs: string };
}

/** The library is as it was, and the message tells the person why. */
export class CannotJoinError extends Error { override name = "CannotJoinError"; }
/** An Undo came too late: something changed since. */
export class ChangedSinceError extends CannotJoinError { override name = "ChangedSinceError"; }
/** The act is stored and cannot be brought to its end here. This page may not write any more: the next start ends it. */
export class UnfinishedJoinError extends Error { override name = "UnfinishedJoinError"; }
const noRoom = (what: string) => `There is not enough free space ${what}. Nothing was changed. Free some space, then try again.`;
const isFull = (e: unknown): boolean => (e as Error | null)?.name === "QuotaExceededError";

// --- the two sides ------------------------------------------------------------------------------------------------

async function sectionsOf(project: FsDirectory, slug: string, id: string): Promise<SectionLog> {
  let dir: FsDirectory;
  try { dir = await (await exhibitDir(project, slug, false)).getDirectory("structure"); } catch (e) { if (isNotFound(e)) return []; throw e; }
  const { log, corrupt } = await readStructureReport(dir, "working", asExhibitId(id));
  if (corrupt.length > 0) throw new CannotJoinError(DAMAGED(slug));
  return log;
}
const DAMAGED = (title: string) => `Some notes or sections of “${title}” are damaged, so Archie can't add a library to this one. Nothing was changed.`;

/** The library in `project`, whole. A damaged page rejects: what it holds would look as if it was not there. */
export async function readSide(project: FsDirectory, meta: LibraryMeta): Promise<JoinSide> {
  const logs: Record<string, AnnotationLog> = {}, sections: Record<string, SectionLog> = {};
  await eachOf(meta.exhibits.filter((e) => !isBundledExample(e)), async ({ slug, id, title, objects }) => {
    const notes = await readNotes(project, logsOf(slug)[0]!, { slug, objects });
    if (notes.corrupt.length > 0) throw new CannotJoinError(DAMAGED(title));
    logs[slug] = notes.log;
    const history = await sectionsOf(project, slug, id);
    if (history.length > 0) sections[slug] = history;
  });
  return { meta, logs, sections };
}

/** Item ids from before ADR-0026. */
const isOldId = (id: string) => /^o\d+$/.test(id);
async function readThere({ loaded, fs }: Incoming): Promise<JoinSide> {
  const root = await fs.root(), meta = libraryToWorking(loaded.library), sections: Record<string, SectionLog> = {};
  await eachOf(meta.exhibits, async ({ slug, id, title }) => {
    const { log, corrupt } = await readIncomingStructure(root, slug, id);
    if (corrupt.length > 0) throw new CannotJoinError(`Some sections of “${title}” in the other library are damaged, so it can't be added. Nothing was changed.`);
    if (log.length > 0) sections[slug] = log;
  });
  const logs = Object.fromEntries(meta.exhibits.map(({ slug, objects }) => [slug, toWorkingAddresses(loaded.logs[slug] ?? [], slug, objects.map((o) => o.id))]));
  const there: JoinSide = { meta, logs, sections };
  return meta.exhibits.some((e) => e.objects.some((o) => isOldId(o.id))) ? withNewIds(there) : there;
}
/** The one way to new ids is over a store, so it gets one for a moment. */
async function withNewIds({ meta, logs, sections }: JoinSide): Promise<JoinSide> {
  const dir = await new MemoryFilesystem().root();
  for (const { slug } of meta.exhibits) {
    const home = await exhibitDir(dir, slug, true);
    await writeAnnotations(await home.getDirectory("annotations", { create: true }), "working", logs[slug] ?? [], { baseUrl: BASE });
    if (sections[slug]) await writeStructure(await home.getDirectory("structure", { create: true }), "working", sections[slug]);
  }
  await writeLibraryText(dir, JSON.stringify(meta));
  await migrateLibraryDir(dir);
  return readSide(dir, JSON.parse((await readLibraryText(dir))!) as LibraryMeta);
}

/** Is nothing stored at an address like one of these? */
async function freeAddresses(there: JoinSide, inFolder: (slug: string) => boolean): Promise<(slug: string) => boolean> {
  const taken = await Promise.all(there.meta.exhibits.map((e) => addressesInStore(e.slug)));
  return (slug) => !inFolder(slug) && !taken.some((is) => is(slug));
}

/** What a join would do, for the question before it. All that is on the screen has to be stored. */
export async function previewJoin(incoming: Incoming, meta: LibraryMeta, you: OpenLibrary["author"], inFolder: (slug: string) => boolean): Promise<JoinPlan> {
  const project = await residentProjectDir(false);
  if (!project) throw new CannotJoinError("This browser keeps nothing, so a library can't be added here.");
  const [here, there] = await Promise.all([readSide(project, meta), readThere(incoming)]);
  const plan = planJoin(here, there, { base: BASE, you: you(), isFree: await freeAddresses(there, inFolder) });
  return { ...plan, lacks: (await lacking(plan, there, incoming.fs)).map(({ path: _, ...item }) => item) };
}

/** The items that come and whose picture or recording is not in the other library. It says so to nobody by itself. */
async function lacking({ media }: JoinPlan, there: JoinSide, fs: Filesystem): Promise<(Thing & { path: string })[]> {
  const root = await fs.root(), found: (Thing & { path: string })[] = [];
  // Where the file says its own pictures are. The reader of a library leaves that address on an item whose picture is not there.
  const places = new Map(await Promise.all([...new Set(media.map((m) => m.from))].map(async (slug) => {
    const id = await root.getDirectory(slug).then((d) => d.getFile("manifest.json")).then((f) => f.readable()).then((b) => (JSON.parse(new TextDecoder().decode(b)) as { id?: string }).id).catch(() => undefined);
    return [slug, id?.endsWith("/manifest.json") ? `${id.slice(0, -"manifest.json".length)}${MEDIA_DIRS[0]}/` : ASSET_PREFIX] as const;
  })));
  await eachOf(media, async ({ item, from, to }) => {
    const { source, label } = there.meta.exhibits.find((e) => e.slug === from)!.objects.find((o) => o.id === item)!;
    const place = [ASSET_PREFIX, places.get(from)!].find((p) => source.startsWith(p));
    if (place === undefined) return;
    const path = `${from}/${MEDIA_DIRS[0]}/${source.slice(place.length)}`, [slug, dir, name] = path.split("/") as [string, string, string];
    const size = await root.getDirectory(slug).then((d) => d.getDirectory(dir)).then((d) => d.getFile(name)).then((f) => f.size()).catch(() => 0);
    if (size === 0) found.push({ title: label, exhibit: to, item, path });
  });
  return found;
}

// --- what is written ----------------------------------------------------------------------------------------------

async function filesUnder(dir: FsDirectory, at: string, all: Record<string, string> = {}): Promise<Record<string, string>> {
  for await (const { name, kind } of dir.entries()) {
    if (kind === "directory") await filesUnder(await dir.getDirectory(name), `${at}/${name}`, all);
    else all[`${at}/${name}`] = new TextDecoder().decode(await (await dir.getFile(name)).readable());
  }
  return all;
}

/** The pages that differ, as they are after the join and as they are now. */
async function changedPages(project: FsDirectory, here: JoinSide, joined: JoinSide): Promise<{ next: Joining["pages"]; was: Joining["pages"] }> {
  const next: Joining["pages"] = {}, was: Joining["pages"] = {};
  const compare = async (at: string, write: (dir: FsDirectory) => Promise<void>) => {
    const dir = await new MemoryFilesystem().root();
    await write(dir);
    const files = await filesUnder(dir, at);
    const isThere = new Set(await pathsIn(project, at));
    for (const path of isThere) if (path.startsWith(`${at}/history/`) && files[path] === undefined && !path.endsWith("/index.json")) { next[path] = null; was[path] = await readText(project, path); }
    await eachOf(Object.entries(files), async ([path, text]) => {
      const now = isThere.has(path) ? await readText(project, path) : null;
      if (now !== text) { next[path] = text; was[path] = now; }
    });
  };
  for (const { slug } of joined.meta.exhibits) {
    const [notes, sections] = logsOf(slug) as [string, string], log = joined.logs[slug], history = joined.sections[slug];
    if (log && log !== here.logs[slug]) await compare(notes, (dir) => writeAnnotations(dir, "working", log, { baseUrl: BASE }));
    if (history && history !== here.sections[slug]) await compare(sections, (dir) => writeStructure(dir, "working", history));
  }
  return { next, was };
}

/** Where each file goes that comes, by where it would be under its own name. A name that is taken there gets the id of an item before it. */
async function placesFor(project: FsDirectory, plan: JoinPlan): Promise<{ library: LibraryMeta; to: Map<string, string> }> {
  const to = new Map<string, string>(), exhibits = [...plan.joined.meta.exhibits];
  for (const slug of new Set(plan.media.map((m) => m.to))) {
    const i = exhibits.findIndex((e) => e.slug === slug), e = exhibits[i]!, ids = new Set(plan.media.filter((m) => m.to === slug).map((m) => m.item));
    const come = e.objects.filter((o) => ids.has(o.id)), there = new Set([...await pathsIn(project, `exhibits/${slug}`), ...await pathsIn(project, peaksOf(slug))]);
    const files = come.flatMap(filesOf);
    let before = "";
    for (let n = 1; files.some((path) => there.has(path(slug, before))); n++) before = `${come[0]!.id}-${n > 1 ? `${n}-` : ""}`;
    for (const path of files) to.set(path(slug), path(slug, before));
    if (before !== "") exhibits[i] = { ...e, objects: e.objects.map((o) => (ids.has(o.id) ? withNames(o, (name) => before + name) : o)) };
  }
  return { library: { ...plan.joined.meta, exhibits }, to };
}

/** For the Undo: every version that is in the store of these exhibits. */
async function logsAt(project: FsDirectory, meta: LibraryMeta, slugs: readonly string[]): Promise<string> {
  const byRev = (log: readonly { rev: string }[]) => [...log].sort((a, b) => (a.rev < b.rev ? -1 : 1));
  const all: unknown[] = [], waiting = await loadPendingNotes();
  for (const slug of [...slugs].sort()) {
    const { id = "", objects = [] } = meta.exhibits.find((e) => e.slug === slug) ?? {};
    all.push([slug, byRev((await readNotes(project, logsOf(slug)[0]!, { slug, objects })).log), byRev(await sectionsOf(project, slug, id)), waiting[slug] ?? []]);
  }
  return JSON.stringify(all);
}
/** Is this library what the join made? A new note changes the date of its exhibit, so most of those show here too. */
/** Without the mark of the section history: to open an exhibit can write that, and it is no change. */
const contentOf = (e: LibraryMeta["exhibits"][number]): string => JSON.stringify({ ...e, sectionsFrom: undefined });
export function isAsJoined(meta: LibraryMeta, { after }: Joined): boolean {
  if (meta === after.library) return true;
  // An exhibit that nobody touched is the same object, and this is asked at every change.
  const { exhibits, ...own } = meta, { exhibits: made, ...first } = after.library;
  return exhibits.length === made.length && JSON.stringify(own) === JSON.stringify(first)
    && exhibits.every((e, i) => e === made[i] || contentOf(e) === contentOf(made[i]!));
}

// --- the act ------------------------------------------------------------------------------------------------------

/** Make the stores what `joining` says. Each step can be made again. What goes, goes first: that makes room. */
async function apply(project: FsDirectory, { library, pages, gone }: Joining): Promise<void> {
  const files = Object.entries(pages);
  await removePaths(project, files.flatMap(([path, text]) => (text === null ? [path] : [])));
  await eachOf(files, async ([path, text]) => { if (text !== null) await writeText(project, path, text); });
  await saveLibraryMeta(library);
  await removePaths(project, gone.filter((path) => path.split("/").length > 2));
  for (const path of gone) if (path.split("/").length === 2) await removeWhenFree(await project.getDirectory("exhibits"), path.split("/")[1]!); // an exhibit
}
/** The media first: without that file, `joining.json` alone says that all is done. */
async function forget(project: FsDirectory): Promise<void> {
  await writeRecord(project, JOIN_MEDIA_FILE, null);
  await writeRecord(project, JOINING_FILE, null);
}

/** `finishJoin` of stopped-join.ts. */
export async function endJoin(project: FsDirectory): Promise<EndedMove | null> {
  const joining = await readRecord<Joining>(project, JOINING_FILE);
  if (joining !== null && joining !== "torn") {
    await apply(project, joining);
    await tellRemovals(joining.end.left);
    await forget(project);
    return joining.end;
  }
  const media = await readRecord<string[]>(project, JOIN_MEDIA_FILE);
  if (Array.isArray(media)) await removePaths(project, media);
  await writeRecord(project, JOINING_FILE, null);
  await writeRecord(project, JOIN_MEDIA_FILE, null);
  return null;
}

/** Store `joining`, and make it so. `was`: the same act the other way, for when that fails. */
async function make(project: FsDirectory, joining: Joining, was: Joining): Promise<void> {
  try { await writeRecord(project, JOINING_FILE, joining); } catch (e) { await endUncounted(project); throw e; }
  try {
    await apply(project, joining);
  } catch (e) {
    console.error("[join] the stores could not follow", e);
    try { await apply(project, was); await writeRecord(project, JOINING_FILE, null); } catch (again) { throw new UnfinishedJoinError("not ended", { cause: again }); }
    await endUncounted(project);
    throw e;
  }
  await tellRemovals(joining.end.left);
  await forget(project).catch((e: unknown) => { throw new UnfinishedJoinError("the record stays", { cause: e }); });
}
/** What does not count goes. When that fails, the next start does it. */
const endUncounted = (project: FsDirectory): Promise<unknown> =>
  endJoin(project).catch((e: unknown) => { console.error("[join] what was begun could not all be removed; the next start does it", e); });

/** With every save held, and nothing else in the middle. */
async function alone<T>(library: OpenLibrary, job: (project: FsDirectory) => Promise<T>): Promise<T> {
  assertMayPersist();
  const id = openLibraryId();
  if (!(await library.close())) throw new CannotJoinError("Your last changes are not stored yet, so nothing was changed. Wait a moment, then try again.");
  const logs = library.now().exhibits.flatMap((e) => [`ann:${e.slug}`, `structure:${e.slug}`]);
  // In the order of move-content.ts, or two wait for each other.
  return holdSaves([FOLDER_QUEUE, "undo-delete", "library-meta", "pending-notes", TYPING_QUEUE, ...logs], async () => {
    assertMayPersist(); // another tab can have taken over while this waited
    if (openLibraryId() !== id) throw new Error("Another library is open now");
    await assertLibraryStays();
    if (await residentExternallyChanged()) throw new ResidentExternalChangeError();
    const project = await residentProjectDir(false);
    if (!project) throw new CannotJoinError("This browser keeps nothing, so a library can't be added here.");
    if (await readMoving(project) !== null || (await openTurns(project)).length > 0 || await readRecord(project, JOINING_FILE) !== null)
      throw new CannotJoinError("Something that you did before is not finished, so nothing was changed. Reload the page, then try again.");
    await endJoin(project); // media of one that did not come to its end
    return job(project);
  });
}

/** Join the library. `take`: the details that come in place of one's own (JoinOptions). When it rejects, the stored library is as it was, except for an UnfinishedJoinError. */
export function joinLibrary(incoming: Incoming, library: OpenLibrary, inFolder: (slug: string) => boolean, take?: ReadonlySet<string>): Promise<Joined> {
  return alone(library, async (project) => {
    for (const { slug, title } of library.now().exhibits) {
      if (!hasParkedNotes(slug)) continue;
      await restoreParkedNotes(slug, (await openExhibitAnnotationsDir(slug))!, library.author, BASE);
      if (hasParkedNotes(slug)) throw new CannotJoinError(`Some notes of “${title}” are not stored yet, so nothing was changed. Reload the page, then try again.`);
    }
    const now = library.now(), [here, there] = await Promise.all([readSide(project, now), readThere(incoming)]);
    const plan = planJoin(here, there, { base: BASE, you: library.author(), isFree: await freeAddresses(there, inFolder), ...(take ? { take } : {}) });
    if (!plan.changes) throw new CannotJoinError("Everything in that library is here already.");
    const { library: next, to } = await placesFor(project, plan), { next: pages, was } = await changedPages(project, here, plan.joined);
    const cameHere = new Set(plan.exhibits.map((e) => e.exhibit!)), had = new Map(now.exhibits.map((e) => [e.slug, e]));
    const changed = next.exhibits.filter((e) => e !== had.get(e.slug) || plan.joined.logs[e.slug] !== here.logs[e.slug] || plan.joined.sections[e.slug] !== here.sections[e.slug]).map((e) => e.slug);
    const media = [...to.values()], left = plan.media.filter((m) => !cameHere.has(m.to)).flatMap(({ item, to: slug }) => removalsOf(next, slug, item));
    const joining: Joining = { library: next, pages, gone: [], end: { changed, filled: [...new Set(plan.media.map((m) => m.to))], left: [] } };
    const back: Joining = {
      library: now, pages: was, gone: [...media.filter((path) => !cameHere.has(path.split("/")[1]!)), ...[...cameHere].map((slug) => `exhibits/${slug}`)],
      end: { changed: changed.filter((slug) => !cameHere.has(slug)), filled: [], left: [...left, ...changed.filter((slug) => !cameHere.has(slug)).flatMap((slug) => historiesOf(plan.joined, here, slug)), ...[...cameHere].map((slug) => ({ slug }))] },
    };
    const missing: string[] = [];
    try {
      if (media.length > 0) {
        await writeRecord(project, JOIN_MEDIA_FILE, media);
        const source = await incoming.fs.root();
        for (const { from, to: slug } of plan.media.filter((m, i, all) => all.findIndex((o) => o.from === m.from && o.to === m.to) === i)) {
          missing.push(...await copyMediaFrom(source, project, from, { slug, name: (sub, own) => to.get(`exhibits/${slug}/${sub}/${own}`)?.split("/").at(-1) ?? null }));
        }
        for (const { path } of await lacking(plan, there, incoming.fs)) if (!missing.includes(path)) missing.push(path);
      }
      assertMayPersist(); // the media can take minutes
      await make(project, joining, { ...back, gone: [] });
    } catch (e) {
      if (!(e instanceof UnfinishedJoinError)) await endUncounted(project);
      throw isFull(e) ? new CannotJoinError(noRoom("for what comes"), { cause: e }) : e;
    }
    library.show(next, true);
    return { ...joining.end, plan, missing, back, after: { library: next, logs: await logsAt(project, next, changed) } };
  });
}
/** The pages of the notes and sections that came to an exhibit: an Undo has to take them out of a linked folder by name,
 *  because a save keeps the history of a note that the library has not (ADR-0029). */
function historiesOf(joined: JoinSide, here: JoinSide, slug: string): Removal[] {
  const had = new Set<string>([...here.logs[slug] ?? [], ...here.sections[slug] ?? []].map((v) => v.logicalId)), found = new Map<string, Removal>();
  for (const v of joined.logs[slug] ?? []) if (!had.has(v.logicalId)) found.set(v.logicalId, { slug, objId: objIdFromCanvasId(targetSource(v)), history: `annotations/history/${v.logicalId}.json` });
  for (const v of joined.sections[slug] ?? []) if (!had.has(v.logicalId)) found.set(v.logicalId, { slug, objId: v.objectId, history: `structure/history/${localSectionId(v.logicalId)}.json` });
  return [...found.values()];
}
function removalsOf(meta: LibraryMeta, slug: string, item: string): Removal[] {
  const [assets, , originals] = MEDIA_DIRS, object = meta.exhibits.find((e) => e.slug === slug)!.objects.find((o) => o.id === item)!;
  return [{ slug, objId: item }, ...filesOf(object).flatMap((path): Removal[] => {
    const [, , dir, name] = path(slug).split("/");
    return dir === assets ? [{ slug, objId: item, assetName: name! }] : dir === originals ? [{ slug, objId: item, originalName: name! }] : [];
  })];
}

/** Take a join back: the library as it was before, exactly. It does nothing when something changed since. */
export function undoJoin(joined: Joined, library: OpenLibrary): Promise<EndedMove> {
  return alone(library, async (project) => {
    const { back, after } = joined, now = library.now();
    if (!isAsJoined(now, joined) || await logsAt(project, now, joined.changed) !== after.logs)
      throw new ChangedSinceError("You changed something after the other library was added, so Archie can't undo that any more. Nothing was changed.");
    const forward: Joining = { library: now, pages: {}, gone: [], end: joined };
    for (const path of Object.keys(back.pages)) forward.pages[path] = await readText(project, path);
    try { await make(project, back, forward); } catch (e) { throw isFull(e) ? new CannotJoinError(noRoom("to undo this"), { cause: e }) : e; }
    library.show(back.library, true);
    return back.end;
  });
}
