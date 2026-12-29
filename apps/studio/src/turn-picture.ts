// Turn a picture by a quarter, with everything that has a place on it: the notes, and the parts that sections show.
//
// Three stores change: library.json, the notes of the exhibit, and its section history. A page can go between any two of
// their writes, and a turned picture under notes that are not turned is worse than either state. So the new files are
// written first, where nothing names them; then one file, `turning.json`, says all that is to change; then the stores
// follow, library.json as the last one. While it says so, the next start finishes what this page did not (`finishTurns`).
// Before that file is complete, all is as it was; after it, all is turned.
//
// Or all goes back, when the device has no room for the rest. As long as library.json names the picture from before, the
// new one is what makes the room for that. So it goes first, and a start that does not find it goes the same way back.
// Prior art: a move that finds no room removes what it made (move-content.ts).
//
// Where something is, is not what the author wrote. So a turn changes the places in every version of a note and of a
// section, old and deleted ones too, and makes no new version (ADR-0033).
//
// The picture is always drawn from the first file, so that ten turns cost as much quality as one. That file is kept as
// the original of a phone photo is (`provenance.originalName`), and goes only where those go.
//
// Prior art: Tropy keeps an angle (src/commands/photo/rotate.js). Archie cannot: IIIF gives the places of notes in pixels
// of the picture, and other viewers do not read an angle. ADR-0031 has the way to tell the next start.
import {
  ASSET_PREFIX, MAX_MASTER_DIM, THUMB_PREFIX, canvasIdFor, mimeFromName, orientationTransform, turnFragment, turnTarget, wholeFile,
  type AnnotationRecord, type ClientId, type FsDirectory, type LogicalId, type Quarter, type Section, type SectionLog, type W3CTarget,
} from "@render/core";
import { readRecord, writeRecord } from "./act-record.js";
import { isAsset, readThumbUrl } from "./asset-store.js";
import { readAssetBlob, readOriginalBlob, saveAssetFile, saveOriginalFile, saveThumbFile } from "./media-files.js";
import type { BakedMaster, BakeOptions } from "./bake.js";
import type { createExhibitSession } from "./exhibit-session.svelte.js";
import type { LibraryStore } from "./library-meta.svelte.js";
import { structureRevlogEnabled } from "./feature-flags.js";
import { openLibraryId } from "./open-library.js";
import { THUMB_DIM, TURNED_QUALITY } from "./picture-canvas.js";
import { residentProjectDir } from "./resident-store.js";
import { enqueueSave, failedKeys, forgetFailedSaves, holdSaves, mayPersist } from "./save-queue.svelte.js";
import { openExhibitAnnotationsDir, readLibraryText, removeOwnMedia, type LibraryMeta, type ObjectMeta } from "./store.js";
import { tellRemovals, type Removal } from "./link-record.js";
import type { StructureSession } from "./structure-session.svelte.js";
import { readMoving } from "./stopped-move.js";
import { TURNING_FILE } from "./turns-on-demand.js";
import { loadNotes } from "./stored-notes.js";
import { rememberTurn, type Turn } from "./turned-places.js";
import type { Act } from "./undo-line.svelte.js";
import type { UndoWire } from "./undo-wire.js";

export type { Quarter };

/** Is this a picture of which Archie has the file, and that it can draw? */
export const canTurn = (item: Pick<ObjectMeta, "source" | "mediaType" | "tileSource">): boolean =>
  isAsset(item.source) && (item.mediaType ?? "image") === "image" && !item.tileSource && !/\.(gif|svg)$/i.test(item.source); // these can move, or have no pixels

export interface TurnDeps {
  baseUrl: string;
  author: () => ClientId;
  lib: Pick<LibraryStore, "meta" | "unsaved" | "patchExhibit" | "setObjects" | "parkUnsaved">;
  structure: Pick<StructureSession, "ensureLoaded" | "change" | "openLog" | "flush">;
}
export interface TurnHereDeps extends TurnDeps {
  /** The exhibit that is open, with its notes. */
  session: Pick<ReturnType<typeof createExhibitSession>, "openSlug" | "save" | "isStoredAnyway" | "dirty" | "session">;
  wire: Pick<UndoWire, "relocate">;
  offerUndo: (act: Act) => void;
  /** Tell the person why something did not work. */
  tell: (message: string) => void;
  setPlate: (id: string, url: string) => void;
  /** The bound folder has a file that nothing shows now. */
  fileGone: (gone: Removal) => void;
  draw?: (file: Blob, how: BakeOptions) => Promise<BakedMaster>;
}

const isOn = ({ target }: Pick<AnnotationRecord, "target">, canvas: string): boolean => (typeof target === "string" ? target : target.source) === canvas;

/** What of an item changes with its picture. */
type Picture = Pick<ObjectMeta, "source" | "width" | "height" | "thumbnail" | "format" | "provenance" | "turned">;
const pictureOf = ({ source, width, height, thumbnail, format, provenance, turned }: ObjectMeta): Picture => ({
  source, ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}), ...(thumbnail !== undefined ? { thumbnail } : {}),
  ...(format !== undefined ? { format } : {}), ...(provenance !== undefined ? { provenance: plain(provenance) } : {}), ...(turned !== undefined ? { turned } : {}),
});
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T; // the library is reactive, and this outlives it
function withPicture(object: ObjectMeta, picture: Picture): ObjectMeta {
  const { source: _s, width: _w, height: _h, thumbnail: _t, format: _f, provenance: _p, turned: _q, ...rest } = object;
  return { ...rest, ...picture };
}

/** The place of each version of a note, and the part that each version of a section shows. By `rev`, so that to do it
 *  again changes nothing. */
interface Places {
  places: Record<string, W3CTarget>;
  starts: Record<string, string>;
}
/** All of one turn, for the start that has to finish it. */
interface Turning extends Places {
  slug: string;
  id: string;
  from: Picture;
  to: Picture;
  /** Before the turn. `places` and `starts` are after it. */
  was: Places;
  /** The same for the sections in library.json, by section. */
  sections: Record<string, [was: string, is: string]>;
  /** All of it is stored. The record stays, because the next start removes the picture that nothing shows any more. */
  done?: true;
}
const isTurning = (v: unknown): v is Turning => {
  const t = v as Turning | null;
  return typeof t?.slug === "string" && typeof t.id === "string" && typeof t.from?.source === "string" && typeof t.to?.source === "string" && [t.places, t.starts, t.sections, t.was?.places, t.was?.starts].every((o) => o && typeof o === "object");
};

/** The same turn, the other way. */
const back = (t: Turning): Turning => ({
  ...t, from: t.to, to: t.from, places: t.was.places, starts: t.was.starts, was: { places: t.places, starts: t.starts },
  sections: Object.fromEntries(Object.entries(t.sections).map(([id, [was, is]]) => [id, [is, was]])),
});
const placeIn = ({ places }: Turning) => (r: AnnotationRecord): W3CTarget => places[r.rev] ?? r.target;
const startIn = ({ starts }: Turning) => (log: SectionLog): SectionLog | null =>
  (log.some((s) => starts[s.rev] !== undefined && starts[s.rev] !== s.start) ? log.map((s) => (starts[s.rev] === undefined ? s : { ...s, start: starts[s.rev]! })) : null);
const turnedSections = (all: readonly Section[] | undefined, id: string, sections: Turning["sections"]): Section[] =>
  (all ?? []).map((s) => (s.objectId === id && s.start !== undefined && s.start === sections[s.id]?.[0] ? { ...s, start: sections[s.id]![1] } : s));

const NOT_READ = "Archie couldn't read this picture, so it was not turned.";
const NOT_STORED = "The picture was not turned, because it couldn't be stored. Free some space on this device, then try again.";
const NOT_UNDONE = "The picture was not turned back, because it couldn't be stored. Free some space on this device, then turn it with the buttons.";
const UNFINISHED = "An earlier turn in this exhibit is not finished. Reload the page, then try again.";
const MOVING = "An earlier move in this library is not finished, so the picture was not turned. Reload the page, then try again.";
const UNREAD = "Some notes or sections of this exhibit can't be read, so the picture was not turned: they would stay in the wrong place.";
const WAITS = "Your last changes are not stored yet. Choose “Try again” at the top of the page first.";

export type PictureTurns = ReturnType<typeof createPictureTurns>;
export function createPictureTurns(deps: TurnHereDeps) {
  const exhibitOf = (slug: string) => deps.lib.meta.exhibits.find((e) => e.slug === slug);
  const itemOf = (slug: string, id: string) => exhibitOf(slug)?.objects.find((o) => o.id === id);

  // One after the other: a second turn starts from what the first one made.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(job: () => Promise<T>): Promise<T> => {
    const run = last.then(job);
    last = run.catch(() => {});
    return run;
  };

  /** The turns in the file, of the library that they are in. The last one can be `open`. */
  let told: { library: string | null; all: Turning[] } | null = null;
  let open: Turning | null = null;
  const tell = (library: string | null, all: Turning[]): Promise<boolean> => enqueueSave("turning", "The turned picture", async () => {
    if (openLibraryId() !== library) throw new Error("another library is open");
    const project = await residentProjectDir();
    if (!project) throw new Error("there is no store");
    await writeRecord(project, TURNING_FILE, all.length > 0 ? all : null);
  }, { told: true });
  async function toldHere(): Promise<Turning[]> {
    const library = openLibraryId();
    if (told?.library !== library) told = { library, all: await turnsIn(await residentProjectDir(false)) };
    return told!.all;
  }

  /** Store what the last turn changed. False: some of it is still only on the screen. */
  async function settle(): Promise<boolean> {
    if (!open) return true;
    const it = open, library = told!.library;
    if (deps.session.openSlug !== it.slug || openLibraryId() !== library) { open = null; return true; } // a later start sees to it
    const exhibit = exhibitOf(it.slug);
    const listed = !deps.lib.unsaved || !exhibit || await deps.lib.setObjects(it.slug, exhibit.objects);
    await deps.session.save(it.slug);
    const written = await deps.structure.flush(it.slug).then(() => true, () => false);
    if (!listed || !written || deps.session.dirty) return false;
    Object.assign(it, { done: true, places: {}, starts: {}, sections: {}, was: { places: {}, starts: {} } });
    open = null;
    await tell(library, told!.all); // when this fails, the next turn writes it along, and the next start has nothing to change
    return true;
  }

  /** What has to change with the picture, or why it cannot. */
  function plan(slug: string, id: string, width: number, height: number, quarter: Quarter): Pick<Turning, "places" | "starts" | "sections" | "was"> | string {
    const canvas = canvasIdFor(deps.baseUrl, slug, id), places: Turning["places"] = {}, starts: Turning["starts"] = {}, sections: Turning["sections"] = {}, was: Places = { places: {}, starts: {} };
    const { session } = deps.session, no = (what: string) => `The picture was not turned: Archie can't turn ${what}. To turn the picture, add it again as a new item. The notes stay with this one.`;
    if (session.loadCorruption.length > 0) return UNREAD;
    const ofId = new Map<LogicalId, string>(session.notes().map((r) => [r.logicalId, wordsOf(r)]));
    for (const r of session.entries) {
      if (!isOn(r, canvas)) continue;
      const { value, unscalable } = turnTarget(r.target, width, height, quarter);
      if (unscalable !== undefined) {
        const isNow = session.conflictHeads(r.logicalId).includes(r), said = `“${ofId.get(r.logicalId) ?? wordsOf(r)}”`;
        return no(ofId.has(r.logicalId) ? `the shape ${isNow ? "of" : "in an earlier version of"} the note ${said}` : `the shape of the deleted note ${said}`);
      }
      if (value !== r.target) { places[r.rev] = value; was.places[r.rev] = r.target; }
    }
    const all = exhibitOf(slug)?.sections ?? [], log = deps.structure.openLog(slug);
    if (!log && structureRevlogEnabled() && all.length > 0) return UNREAD;
    for (const s of [...all, ...log ?? []]) {
      if (s.objectId !== id || s.start === undefined) continue;
      const { value, unscalable } = turnFragment(s.start, width, height, quarter);
      if (unscalable !== undefined) return no(`the part that ${"rev" in s && !all.some((now) => now.start === s.start) ? "an earlier version of " : ""}the section “${s.title}” shows`);
      if (value === s.start) continue;
      if ("rev" in s) { starts[s.rev] = value; was.starts[s.rev] = s.start; } else sections[s.id] = [s.start, value];
    }
    return { places, starts, sections, was };
  }

  /** The place of a note, and the part of a section, on the picture after a turn. */
  function turnOf(slug: string, id: string, { width, height }: { width: number; height: number }, quarter: Quarter): Turn {
    const canvas = canvasIdFor(deps.baseUrl, slug, id);
    return {
      note: (n) => {
        const target = isOn(n, canvas) ? turnTarget(n.target, width, height, quarter).value : n.target;
        return target === n.target ? n : { ...n, target };
      },
      section: (s) => (s.objectId === id && s.start !== undefined ? { ...s, start: turnFragment(s.start, width, height, quarter).value } : s),
    };
  }
  /** Store the notes and the history of the sections. False: this device did not take them. */
  async function storePlaces(slug: string): Promise<boolean> {
    await deps.session.save(slug);
    const written = await deps.structure.flush(slug).then(() => true, () => false);
    return written && !failedKeys().includes(`ann:${slug}`);
  }
  /** The turn found no room: all is as it was, on the screen at once, and then in the store. Nothing may write library.json
   *  until this has ended. Resolves when the notes are stored; `listed` is the save of the library after it. */
  async function takeBack(it: Turning, undo: Turn): Promise<{ listed: Promise<boolean> }> {
    const { slug, id } = it, to = back(it), partIn = startIn(to);
    const did = await holdSaves([`ann:${slug}`, `structure:${slug}`], async () => {
      rememberTurn(undo);
      // What was made in the meantime stands on the turned picture, and the record does not know it.
      deps.wire.relocate((n) => to.places[n.rev] ?? undo.note(n).target);
      deps.structure.change(slug, (log) => {
        const next = (partIn(log) ?? log).map((s) => (to.starts[s.rev] === undefined ? undo.section(s) : s));
        return next.some((s, i) => s.start !== log[i]!.start) ? next : null;
      });
      const { sections = [], objects } = exhibitOf(slug)!, known = turnedSections(sections, id, to.sections);
      if (sections.some((s) => s.objectId === id)) deps.lib.patchExhibit(slug, { sections: known.map((s, i) => (s === sections[i] ? undo.section(s) : s)) });
      const listed = deps.lib.setObjects(slug, objects.map((o) => (o.id === id ? withPicture(o, to.to) : o)));
      deps.fileGone(replaced(slug, id, to.from));
      Object.assign(it, to); // for `settle`
      // It makes the room for the notes that have to be written again.
      if (await storedSource(slug, id) === to.to.source) await removeFiles(slug, id, [to.from], deps.lib.meta, "");
      forgetFailedSaves(slug);
      return { listed };
    });
    // The store can have all of them as they were, because no page took a turn. Anything else is told by the save status, and
    // the next start does it.
    if (!(await storePlaces(slug)) && await holdSaves([`ann:${slug}`], () => deps.session.isStoredAnyway(slug)).catch(() => false)) forgetFailedSaves(slug, "ann");
    return did;
  }

  /** Give the item its other picture, whose file is stored, and turn all that is on it. Null, or why it did not. */
  async function put(slug: string, id: string, to: Picture, quarter: Quarter, size: { width: number; height: number }): Promise<string | null> {
    if (!(await settle())) return WAITS;
    const library = openLibraryId(), all = await toldHere();
    if (all.some((t) => !t.done && t.slug === slug)) return UNFINISHED;
    const was = itemOf(slug, id)?.source;
    const turn = turnOf(slug, id, size, quarter), undo = turnOf(slug, id, { width: size.height, height: size.width }, quarter === 1 ? -1 : 1);
    type Did = { it: Turning; listed: Promise<boolean> };
    // No save runs meanwhile, so what is stored is what the record says until all of it is on the screen.
    const show = () => holdSaves([`ann:${slug}`, `structure:${slug}`], async (): Promise<Did | string> => {
      const stop = async (why: string) => {
        // On a full device only a removal works. The file then does not name the pictures of earlier turns, and “Free space” finds those.
        if (!(await tell(library, all)) && !(await tell(library, []))) throw new Error("the record of a turn that was not made could not be removed");
        return why;
      };
      // The end of a move writes the item as it was before the turn.
      if (await residentProjectDir(false).then((project) => project && readMoving(project)) !== null) return MOVING;
      let it: Turning | null = null;
      for (let tries = 0; tries < 5; tries++) {
        const exhibit = exhibitOf(slug), object = itemOf(slug, id);
        const planned = exhibit && object && object.source === was && deps.session.openSlug === slug && openLibraryId() === library ? plan(slug, id, size.width, size.height, quarter) : NOT_READ;
        if (typeof planned === "string") return it ? stop(planned) : planned;
        const now: Turning = { slug, id, from: pictureOf(object!), to, ...planned };
        if (!it || JSON.stringify(now) !== JSON.stringify(it)) { // at first, and after an edit while the record was written
          it = now;
          if (!(await tell(library, [...all, it]))) return stop(NOT_STORED);
          continue;
        }
        all.push(open = it);
        // From here nothing waits until all of it is on the screen, so no edit comes in between.
        rememberTurn(turn);
        deps.wire.relocate(placeIn(it));
        deps.structure.change(slug, startIn(it));
        if (Object.keys(it.sections).length > 0) deps.lib.patchExhibit(slug, { sections: turnedSections(exhibit!.sections, id, it.sections) });
        const listed = deps.lib.setObjects(slug, exhibitOf(slug)!.objects.map((o) => (o.id === id ? withPicture(o, to) : o)));
        deps.fileGone(replaced(slug, id, it.from));
        return { it, listed }; // not awaited here: that save waits for this
      }
      return stop(WAITS);
    });
    // And library.json waits for the rest, because until it changes all can go back.
    const did = await holdSaves(["library-meta"], async () => {
      const shown = await show();
      if (typeof shown === "string" || await storePlaces(slug) || !mayPersist()) return shown;
      return { ...shown, ...await takeBack(shown.it, undo), isBack: true };
    });
    if (typeof did === "string") return did;
    let isBack = "isBack" in did;
    if (!(await did.listed) && !isBack && mayPersist()) {
      isBack = true;
      await (await holdSaves(["library-meta"], () => takeBack(did.it, undo))).listed;
    }
    await settle(); // what is not stored is told by the save status, and the next start finishes it
    if (isBack) return NOT_STORED;
    const name = to.source.slice(ASSET_PREFIX.length);
    const plate = await readThumbUrl(slug, name).catch(() => null) ?? await readAssetBlob(slug, name).then(async (b) => b && URL.createObjectURL(await wholeFile(b))).catch(() => null);
    if (plate) deps.setPlate(id, plate);
    return null;
  }

  /** Draw the turned picture and store it. */
  async function make(slug: string, object: ObjectMeta, quarter: Quarter): Promise<{ to: Picture; width: number; height: number } | string> {
    const library = openLibraryId(), { id, provenance } = object, was = object.source.slice(ASSET_PREFIX.length);
    const mime = (({ "image/jpeg": "image/jpeg", "image/png": "image/png" }) as Record<string, string>)[mimeFromName(was)] ?? "image/webp"; // what a canvas can write; WebKitGTK writes a PNG for the last
    const draw = deps.draw ?? (await import("./bake-async.js")).bakeDisplayMasterAsync;
    const drawn = (file: Blob, degrees: number) => draw(file, { mime, quality: TURNED_QUALITY, maxDim: MAX_MASTER_DIM, thumbDim: THUMB_DIM, rotate: ((degrees + 360) % 360) as 0 | 90 | 180 | 270 });
    let first: Blob | null = null, baked: BakedMaster | null = null, back = false;
    const straight = provenance && provenance.transform.rotate - orientationTransform(provenance.exifOrientation).rotate; // how far it was turned here
    try {
      if (provenance) first = await readOriginalBlob(slug, provenance.originalName);
      if (first) baked = await drawn(first, straight! + 90 * quarter);
      if (baked && object.width !== undefined && (baked.width !== object.height || baked.height !== object.width)) baked = null; // not the file that this picture was made from
    } catch (e) { console.warn("[turn] the first file could not be drawn", e); }
    const ours = baked === null; // the picture as it is becomes the first file
    try {
      if (ours) {
        first = await readAssetBlob(slug, was);
        baked = first && await drawn(first, 90 * quarter);
      } else back = provenance!.exifOrientation === 1 && (straight! + 90 * quarter + 360) % 360 === 0;
    } catch (e) { console.warn("[turn] the picture could not be drawn", e); }
    if (!first || !baked) return NOT_READ;
    const { blob, width, height, thumb } = baked, source = first;
    const picture = back ? source // it stands as it came, so it is that file again
      : await import("./location/credits.js").then((m) => m.withCredits(blob, source)).catch((e: unknown) => { console.warn("[turn] the credits stay behind", e); return blob; });
    // The person's name for the file stays in it, because a download shows it.
    const rest = (was.startsWith(`${id}-`) ? was.slice(id.length + 1) : was).replace(/^[0-9a-f]{8}\./, "").replace(/\.[^.]*$/, "");
    const ending = back ? provenance!.originalName.split(".").pop()! : { "image/jpeg": "jpg", "image/png": "png" }[blob.type || mime] ?? "webp";
    const name = `${id}-${crypto.randomUUID().slice(0, 8)}.${rest}.${ending}`;
    const originalName = ours ? was : provenance!.originalName;
    const store = (write: () => Promise<void>) => enqueueSave(`assets:${slug}`, "Media", () => holdSaves(["pending-notes"], async () => {
      if (openLibraryId() !== library) throw new Error("another library is open");
      await write();
    }), { told: true });
    if (ours && !(await store(() => saveOriginalFile(slug, originalName, source)))) return NOT_STORED;
    if (!(await store(() => saveAssetFile(slug, name, picture)))) return NOT_STORED;
    const small = !!thumb && await store(() => saveThumbFile(slug, name, thumb)); // the grid shows the picture itself without it
    const degrees = ((ours ? 90 * quarter : provenance!.transform.rotate + 90 * quarter) + 360) % 360 as 0 | 90 | 180 | 270;
    const turned = (((object.turned ?? 0) + quarter + 4) % 4) as 0 | 1 | 2 | 3;
    return {
      width: height, height: width, // of the picture as it is now: that is what the notes are on
      to: {
        source: `${ASSET_PREFIX}${name}`, width, height, ...(small ? { thumbnail: `${THUMB_PREFIX}${name}` } : {}), ...(object.format !== undefined ? { format: mimeFromName(name) } : {}),
        ...(turned === 0 ? {} : { turned }),
        ...(back ? {} : { provenance: { exifOrientation: ours ? 1 : provenance!.exifOrientation, transform: { ...(ours ? orientationTransform(1) : provenance!.transform), rotate: degrees, swapsAxes: degrees % 180 !== 0 }, originalName } }),
      },
    };
  }

  return {
    /** Every turn that was asked for has ended. */
    idle: async (): Promise<void> => { await last; },
    /** The exhibits can have other addresses, and the file too. Ask `idle` first. */
    forget(): void { told = open = null; },
    /** Turn an item of the open exhibit. Null when it is done, or why it was not: then nothing changed. */
    turn: (id: string, quarter: Quarter): Promise<string | null> => inTurn(async () => {
      const slug = deps.session.openSlug, object = slug ? itemOf(slug, id) : undefined;
      if (!slug || !object || !canTurn(object)) return NOT_READ;
      const from = pictureOf(object), library = openLibraryId();
      // Asked before the work, so that nothing is written in vain. It is asked again after it.
      const early = plan(slug, id, object.width ?? 1, object.height ?? 1, quarter);
      if (typeof early === "string") return early;
      const made = await make(slug, object, quarter);
      if (typeof made === "string") return made;
      const { to, ...size } = made;
      const isHere = () => deps.session.openSlug === slug && openLibraryId() === library && itemOf(slug, id)?.source === from.source;
      const why = isHere() ? await put(slug, id, to, quarter, size) : "The picture was not turned, because you left this item.";
      if (why !== null) {
        if (openLibraryId() === library) await removeFiles(slug, id, [to], deps.lib.meta, "");
        return why;
      }
      const label = object.label || "Untitled";
      let isOver = false;
      deps.offerUndo({
        message: () => (!isOver && deps.session.openSlug === slug && itemOf(slug, id)?.source === to.source ? `Turned “${label}” to the ${quarter === 1 ? "right" : "left"}.` : null),
        undo: () => inTurn(async () => {
          if (isOver || itemOf(slug, id)?.source !== to.source) return false;
          const no = await put(slug, id, from, quarter === 1 ? -1 : 1, { width: to.width!, height: to.height! })
            .catch((e: unknown) => { console.error("[turn] it could not be taken back", e); return "That did not work. Reload the page, then try again."; });
          isOver = no === NOT_STORED; // that took away the picture of before, to make room
          if (no !== null) deps.tell(isOver ? NOT_UNDONE : no);
          return no === null;
        }),
      });
      return null;
    }),
  };
}

const wordsOf = (r: AnnotationRecord): string => {
  const text = (Array.isArray(r.body) ? r.body : r.body ? [r.body] : []).map((b) => (b as { value?: string }).value ?? "").find((v) => v.trim()) ?? "No text yet";
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
};

/** What a linked folder has of a picture that the item has not any more. The writer keeps what the library still names. */
const replaced = (slug: string, objId: string, { source, provenance }: Picture): Removal =>
  ({ slug, objId, assetName: source.slice(ASSET_PREFIX.length), ...(provenance ? { originalName: provenance.originalName } : {}), replaced: true });

/** Remove the files of these pictures that `meta` and `text` do not name. */
async function removeFiles(slug: string, id: string, pictures: readonly Picture[], meta: unknown, text: string): Promise<void> {
  const all = JSON.stringify(meta) + text, isNamed = (what: string | undefined) => what === undefined || all.includes(what);
  // By place, because the picture that was turned first and its kept file have the same name.
  const objects = pictures.map(({ source, thumbnail, provenance }) => ({
    id, label: "", source: isNamed(source) ? "" : source, ...(isNamed(thumbnail) ? {} : { thumbnail }),
    ...(isNamed(provenance && `"originalName":${JSON.stringify(provenance.originalName)}`) ? {} : { provenance }),
  }) as ObjectMeta);
  await removeOwnMedia([{ id: "", slug, title: "", objects }]);
}

/** The picture that library.json names for an item, or null. */
async function storedSource(slug: string, id: string): Promise<string | null> {
  const project = await residentProjectDir(false), text = project && await readLibraryText(project);
  const meta = text ? JSON.parse(text) as LibraryMeta : null;
  return meta?.exhibits.find((e) => e.slug === slug)?.objects.find((o) => o.id === id)?.source ?? null;
}

/** At a start, before an exhibit opens, and in the tab that may write: finish the turns that an earlier page began, and
 *  remove the pictures that nothing shows any more, because their Undo went with that page. Resolves to the exhibits that
 *  changed, for a linked folder. `stuck`: a picture and its notes are not of one turn, so the library must not be shown. */
export async function finishTurns(deps: TurnDeps): Promise<{ changed: string[]; stuck: boolean }> {
  const project = await residentProjectDir(false);
  if (!project) return { changed: [], stuck: false };
  const left: Turning[] = [], changed: string[] = [], gone: Removal[] = [];
  for (const it of await turnsIn(project)) {
    try {
      const wasDone = it.done, notes = await finish(it, deps);
      if (!wasDone) {
        changed.push(it.slug);
        gone.push(...[it.from, it.to].map((picture) => replaced(it.slug, it.id, picture)));
      }
      it.done = true;
      await removeFiles(it.slug, it.id, [it.from, it.to], deps.lib.meta, notes);
    } catch (e) {
      console.error("[turn] a picture is not turned to the end; the next start tries again", e);
      left.push(it);
    }
  }
  const stuck = left.some((it) => !it.done);
  await tellRemovals(gone); // before the record goes
  // With all of it stored, a record that stays changes nothing at the next start.
  await writeRecord(project, TURNING_FILE, left.length > 0 ? left : null).catch((e: unknown) => console.error("[turn] the record could not be written again", e));
  return { changed, stuck };
}
/** What the file says. One that is torn was not complete, so nothing of its turn was stored. */
async function turnsIn(project: FsDirectory | null): Promise<Turning[]> {
  const all = project && await readRecord<unknown>(project, TURNING_FILE);
  return Array.isArray(all) ? all.filter(isTurning) : [];
}
/** Bring one turn to one of its two ends. Returns the notes of the exhibit as text. */
async function finish(it: Turning, deps: TurnDeps): Promise<string> {
  const { slug, id } = it, itemNow = () => deps.lib.meta.exhibits.find((e) => e.slug === slug)?.objects.find((o) => o.id === id);
  if (!deps.lib.meta.exhibits.some((e) => e.slug === slug)) return "";
  const object = itemNow();
  if (it.done || !object || ![it.from.source, it.to.source].includes(object.source)) return JSON.stringify((await notesOf(slug, deps)).session.entries);
  const isStored = async () => await storedSource(slug, id) === it.to.source;
  const name = it.to.source.slice(ASSET_PREFIX.length);
  // Its new picture is gone when an earlier page, or an earlier start, had no room and went back.
  if (!(await isStored()) && await readAssetBlob(slug, name) === null) return bring(back(it), deps);
  try { return await bring(it, deps); } catch (e) { console.warn("[turn] there is no room to end it as it is", e); }
  // The picture that is not named in library.json makes room for the rest.
  const way = await isStored() ? it : back(it);
  const after = { ...deps.lib.meta, exhibits: deps.lib.meta.exhibits.map((x) => (x.slug === slug ? { ...x, objects: x.objects.map((o) => (o.id === id ? withPicture(o, way.to) : o)) } : x)) };
  await removeFiles(slug, id, [way.from], after, "");
  return bring(way, deps);
}
async function notesOf(slug: string, { author, lib }: TurnDeps) {
  const dir = await openExhibitAnnotationsDir(slug);
  if (!dir) throw new Error("there is no store");
  // A page of notes that is damaged stays as it is: only the pages that change are written.
  return { dir, session: await loadNotes(dir, author, slug, lib.meta.exhibits.find((e) => e.slug === slug)!.objects) };
}
/** Give the item the picture `to`, with all that is on it. library.json is the last one, as in `put`. */
async function bring(it: Turning, deps: TurnDeps): Promise<string> {
  const { slug, id, to } = it, { baseUrl, lib, structure } = deps, exhibitNow = () => lib.meta.exhibits.find((e) => e.slug === slug)!;
  const { dir, session } = await notesOf(slug, deps);
  session.relocate(placeIn(it));
  if (!(await enqueueSave(`ann:${slug}`, "Notes", () => session.save(dir, { baseUrl }), { told: true }))) {
    const { entries } = (await notesOf(slug, deps)).session;
    if (entries.some((r) => it.places[r.rev] && JSON.stringify(r.target) !== JSON.stringify(it.places[r.rev]))) throw new Error("the notes could not be stored");
    forgetFailedSaves(slug, "ann"); // the pages that were not written stand as the turn has them
  }
  const sections = turnedSections(exhibitNow().sections, id, it.sections);
  if (Object.keys(it.starts).length > 0) {
    await structure.ensureLoaded(slug, exhibitNow().id, sections, { from: exhibitNow().sectionsFrom, first: startIn(it) }); // turned before the two are compared: half of a turn is no edit
    structure.change(slug, startIn(it));
    await structure.flush(slug);
  }
  if (Object.keys(it.sections).length > 0) lib.patchExhibit(slug, { sections });
  if (!(await lib.setObjects(slug, exhibitNow().objects.map((o) => (o.id === id ? withPicture(o, to) : o))))) {
    if (await storedSource(slug, id) !== to.source) throw new Error("the library could not be stored");
    lib.parkUnsaved(); // only its other edits are not stored
  }
  return JSON.stringify(session.entries);
}
