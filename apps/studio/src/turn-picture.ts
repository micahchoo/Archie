// Turn a picture by a quarter, with everything that has a place on it: the notes, and the parts that sections show.
//
// Three stores change: library.json, the notes of the exhibit, and its section history. A page can go between any two of
// their writes, and a turned picture under notes that are not turned is worse than either state. So the new files are
// written first, where nothing names them; then one line in localStorage says all that is to change (it is written at
// once, or not at all); then the stores follow. While that line is there, the next start finishes what this page did not
// (`finishTurns`). Before the line, all is as it was; after it, all is turned.
//
// The picture is always drawn from the first file, so that ten turns cost as much quality as one. That file is kept as
// the original of a phone photo is (`provenance.originalName`), and goes only where those go.
//
// Prior art: Tropy keeps an angle (src/commands/photo/rotate.js). Archie cannot: IIIF gives the places of notes in pixels
// of the picture, and other viewers do not read an angle. stopped-imports.ts has the way to tell the next start.
import {
  AnnotationSession, ASSET_PREFIX, MAX_MASTER_DIM, THUMB_PREFIX, canvasIdFor, mimeFromName, orientationTransform, turnFragment, turnTarget,
  type AnnotationRecord, type ClientId, type LogicalId, type Quarter, type Section,
} from "@render/core";
import { isAsset, readAssetBlob, readOriginalBlob, readThumbUrl, saveAssetFile, saveOriginalFile, saveThumbFile } from "./asset-store.js";
import type { BakedMaster, BakeOptions } from "./bake.js";
import type { createExhibitSession } from "./exhibit-session.svelte.js";
import type { LibraryStore } from "./library-meta.svelte.js";
import { openLibraryId } from "./open-library.js";
import { readJson, safeKeys, safeRemove, safeSet } from "./persisted.js";
import { THUMB_DIM, TURNED_QUALITY } from "./picture-canvas.js";
import { enqueueSave, holdSaves } from "./save-queue.svelte.js";
import { openExhibitAnnotationsDir, removeOwnMedia, type ObjectMeta } from "./store.js";
import type { StructureSession } from "./structure-session.svelte.js";
import { TURN_KEYS } from "./turns-on-demand.js";
import type { Act } from "./undo-line.svelte.js";
import type { UndoWire } from "./undo-wire.js";

export type { Quarter };

/** Is this a picture of which Archie has the file, and that it can draw? */
export const canTurn = (item: Pick<ObjectMeta, "source" | "mediaType" | "tileSource">): boolean =>
  isAsset(item.source) && (item.mediaType ?? "image") === "image" && !item.tileSource && !/\.(gif|svg)$/i.test(item.source); // these can move, or have no pixels

export interface TurnDeps {
  baseUrl: string;
  author: () => ClientId;
  lib: Pick<LibraryStore, "meta" | "unsaved" | "patchExhibit" | "setObjects">;
  structure: Pick<StructureSession, "ensureLoaded" | "apply" | "flush" | "conflictedLocalIds">;
}
export interface TurnHereDeps extends TurnDeps {
  /** The exhibit that is open, with its notes. */
  session: Pick<ReturnType<typeof createExhibitSession>, "openSlug" | "save" | "dirty">;
  wire: Pick<UndoWire, "notes" | "changeNotes" | "conflicts" | "conflictHeads">;
  offerUndo: (act: Act) => void;
  /** Tell the person why something did not work. */
  tell: (message: string) => void;
  setPlate: (id: string, url: string) => void;
  /** The bound folder has a file that nothing shows now. */
  fileGone: (slug: string, id: string, name: string) => void;
  draw?: (file: Blob, how: BakeOptions) => Promise<BakedMaster>;
}

/** What of an item changes with its picture. */
type Picture = Pick<ObjectMeta, "source" | "width" | "height" | "thumbnail" | "format" | "provenance">;
const pictureOf = ({ source, width, height, thumbnail, format, provenance }: ObjectMeta): Picture => ({
  source, ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}), ...(thumbnail !== undefined ? { thumbnail } : {}),
  ...(format !== undefined ? { format } : {}), ...(provenance !== undefined ? { provenance: plain(provenance) } : {}),
});
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T; // the library is reactive, and this outlives it
function withPicture(object: ObjectMeta, picture: Picture): ObjectMeta {
  const { source: _s, width: _w, height: _h, thumbnail: _t, format: _f, provenance: _p, ...rest } = object;
  return { ...rest, ...picture };
}

/** All of one turn, for the start that has to finish it. */
interface Turning {
  library: string | null;
  slug: string;
  id: string;
  /** The size that the places below are on. */
  width: number;
  height: number;
  quarter: Quarter;
  from: Picture;
  to: Picture;
  /** The versions of the notes that are still to be turned. */
  notes: string[];
  /** The part that each section shows, before and after. */
  sections: Record<string, [was: string, is: string]>;
  /** All of it is stored. The line stays, because the next start removes the picture that nothing shows any more. */
  done?: true;
}
const isTurning = (v: unknown): v is Turning => {
  const t = v as Turning | null;
  return typeof t?.slug === "string" && typeof t.id === "string" && typeof t.from?.source === "string" && typeof t.to?.source === "string" && Array.isArray(t.notes) && typeof t.sections === "object";
};

const on = (r: Pick<AnnotationRecord, "target">, canvas: string): boolean => (typeof r.target === "string" ? r.target : r.target.source) === canvas;
const turnedSections = (all: readonly Section[] | undefined, id: string, sections: Turning["sections"]): Section[] =>
  (all ?? []).map((s) => (s.objectId === id && s.start !== undefined && s.start === sections[s.id]?.[0] ? { ...s, start: sections[s.id]![1] } : s));

const NOT_READ = "Archie couldn't read this picture, so it was not turned.";
const NOT_STORED = "The picture was not turned, because it couldn't be stored. Free some space on this device, then try again.";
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

  let open: { key: string; it: Turning } | null = null;
  /** Store what the last turn changed. False: some of it is still only on the screen. */
  async function settle(): Promise<boolean> {
    if (!open) return true;
    const { key, it } = open;
    if (deps.session.openSlug !== it.slug || openLibraryId() !== it.library) { open = null; return true; } // a later start sees to it
    const exhibit = exhibitOf(it.slug);
    const listed = !deps.lib.unsaved || !exhibit || await deps.lib.setObjects(it.slug, exhibit.objects);
    await deps.session.save(it.slug);
    const told = await deps.structure.flush(it.slug).then(() => true, () => false);
    if (!listed || !told || deps.session.dirty) return false;
    safeSet(key, JSON.stringify({ ...it, done: true }));
    open = null;
    return true;
  }

  /** What has to change with the picture, or why it cannot. */
  function plan(slug: string, id: string, width: number, height: number, quarter: Quarter): Pick<Turning, "notes" | "sections"> | string {
    const canvas = canvasIdFor(deps.baseUrl, slug, id), notes: string[] = [], sections: Turning["sections"] = {};
    const label = itemOf(slug, id)?.label || "This item";
    if (deps.wire.conflicts().some((note) => deps.wire.conflictHeads(note).some((r) => on(r, canvas)))) return `“${label}” has a note with two versions. Choose in Review what stays, then turn the picture.`;
    for (const r of deps.wire.notes()) {
      if (r.deleted || !on(r, canvas)) continue;
      const { value, unscalable } = turnTarget(r.target, width, height, quarter);
      if (unscalable !== undefined) return `The picture was not turned: Archie can't turn the shape of the note “${wordsOf(r)}”. Draw its place again, then turn the picture.`;
      if (value !== r.target) notes.push(r.rev);
    }
    const twice = deps.structure.conflictedLocalIds(slug);
    for (const s of exhibitOf(slug)?.sections ?? []) {
      if (s.objectId !== id || s.start === undefined) continue;
      if (twice.has(s.id)) return `The section “${s.title}” has two versions. Choose in Review what stays, then turn the picture.`;
      const { value, unscalable } = turnFragment(s.start, width, height, quarter);
      if (unscalable !== undefined) return `The picture was not turned: Archie can't turn the part that the section “${s.title}” shows. Choose that part again, then turn the picture.`;
      if (value !== s.start) sections[s.id] = [s.start, value];
    }
    return { notes, sections };
  }

  /** Give the item its other picture, whose file is stored, and turn all that is on it. Null, or why it did not. */
  async function put(slug: string, id: string, to: Picture, quarter: Quarter, size: { width: number; height: number }): Promise<string | null> {
    if (!(await settle())) return WAITS;
    const exhibit = exhibitOf(slug), object = itemOf(slug, id);
    if (!exhibit || !object || deps.session.openSlug !== slug) return NOT_READ;
    const planned = plan(slug, id, size.width, size.height, quarter);
    if (typeof planned === "string") return planned;
    const it: Turning = { library: openLibraryId(), slug, id, ...size, quarter, from: pictureOf(object), to, ...planned };
    const key = `${TURN_KEYS}${crypto.randomUUID()}`;
    if (!safeSet(key, JSON.stringify(it))) return NOT_STORED;
    open = { key, it };
    // From here nothing waits until all of it is on the screen, so no edit comes in between.
    const turning = new Set<string>(it.notes), canvas = canvasIdFor(deps.baseUrl, slug, id);
    deps.wire.changeNotes(deps.wire.notes().filter((r) => turning.has(r.rev) && on(r, canvas)).map((r) => r.logicalId), (r) => ({ target: turnTarget(r.target, size.width, size.height, quarter).value }));
    if (Object.keys(it.sections).length > 0) {
      const sections = turnedSections(exhibit.sections, id, it.sections);
      deps.lib.patchExhibit(slug, { sections });
      deps.structure.apply(slug, exhibit.id, sections);
    }
    const listed = deps.lib.setObjects(slug, exhibitOf(slug)!.objects.map((o) => (o.id === id ? withPicture(o, to) : o)));
    deps.fileGone(slug, id, it.from.source.slice(ASSET_PREFIX.length));
    await listed;
    await settle(); // what is not stored is told by the save status, and the next start finishes it
    const name = to.source.slice(ASSET_PREFIX.length);
    const plate = await readThumbUrl(slug, name).catch(() => null) ?? await readAssetBlob(slug, name).then((b) => b && URL.createObjectURL(b), () => null);
    if (plate) deps.setPlate(id, plate);
    return null;
  }

  /** Draw the turned picture and store it. */
  async function make(slug: string, object: ObjectMeta, quarter: Quarter): Promise<{ to: Picture; width: number; height: number } | string> {
    const library = openLibraryId(), { id, provenance } = object, was = object.source.slice(ASSET_PREFIX.length);
    const mime = (({ "image/jpeg": "image/jpeg", "image/png": "image/png" }) as Record<string, string>)[mimeFromName(was)] ?? "image/webp"; // what a canvas can write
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
    const ending = back ? provenance!.originalName.split(".").pop()! : { "image/jpeg": "jpg", "image/png": "png" }[mime] ?? "webp";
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
    return {
      width: height, height: width, // of the picture as it is now: that is what the notes are on
      to: {
        source: `${ASSET_PREFIX}${name}`, width, height, ...(small ? { thumbnail: `${THUMB_PREFIX}${name}` } : {}), ...(object.format !== undefined ? { format: mimeFromName(name) } : {}),
        ...(back ? {} : { provenance: { exifOrientation: ours ? 1 : provenance!.exifOrientation, transform: { ...(ours ? orientationTransform(1) : provenance!.transform), rotate: degrees, swapsAxes: degrees % 180 !== 0 }, originalName } }),
      },
    };
  }

  return {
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
      deps.offerUndo({
        message: () => (deps.session.openSlug === slug && itemOf(slug, id)?.source === to.source ? `Turned “${label}” to the ${quarter === 1 ? "right" : "left"}.` : null),
        undo: () => inTurn(async () => {
          if (itemOf(slug, id)?.source !== to.source) return false;
          const no = await put(slug, id, from, quarter === 1 ? -1 : 1, { width: to.width!, height: to.height! });
          if (no !== null) deps.tell(no);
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

/** At a start, before an exhibit opens, and in the tab that may write: finish the turns that an earlier page began, and
 *  remove the pictures that nothing shows any more, because their Undo went with that page. */
export async function finishTurns(deps: TurnDeps): Promise<void> {
  for (const key of safeKeys(TURN_KEYS)) {
    const it = readJson(key, isTurning);
    if (!it || it.library !== openLibraryId()) { safeRemove(key); continue; }
    try {
      const notes = await finish(it, deps);
      await removeFiles(it.slug, it.id, [it.from, it.to], deps.lib.meta, notes);
      safeRemove(key);
    } catch (e) {
      console.error("[turn] a picture is not turned to the end; the next start tries again", e);
    }
  }
}
/** Returns the notes of the exhibit as text. */
async function finish(it: Turning, { baseUrl, author, lib, structure }: TurnDeps): Promise<string> {
  const exhibit = lib.meta.exhibits.find((e) => e.slug === it.slug), object = exhibit?.objects.find((o) => o.id === it.id);
  if (!exhibit) return "";
  const dir = await openExhibitAnnotationsDir(it.slug);
  if (!dir) throw new Error("there is no store");
  const session = await AnnotationSession.load(dir, author);
  if (session.loadCorruption.length > 0) throw new Error("some notes could not be read");
  if (!it.done && object && [it.from.source, it.to.source].includes(object.source)) {
    const waiting = new Set<string>(it.notes);
    const stored = async (key: string, label: string, job: () => Promise<void>) => { if (!(await enqueueSave(key, label, job))) throw new Error(`${label} could not be stored`); };
    const old = session.notes().filter((r) => !r.deleted && waiting.has(r.rev) && session.conflictHeads(r.logicalId).length === 1);
    for (const r of old) session.editNote(r.logicalId as LogicalId, { target: turnTarget(r.target, it.width, it.height, it.quarter).value });
    if (old.length > 0) await stored(`ann:${it.slug}`, "Notes", async () => { await session.save(dir, { baseUrl }); });
    const sections = turnedSections(exhibit.sections, it.id, it.sections);
    if (Object.keys(it.sections).length > 0) {
      lib.patchExhibit(it.slug, { sections });
      await structure.ensureLoaded(it.slug, exhibit.id, sections);
      structure.apply(it.slug, exhibit.id, sections);
      await structure.flush(it.slug);
    }
    const objects = lib.meta.exhibits.find((e) => e.slug === it.slug)!.objects;
    if (!(await lib.setObjects(it.slug, objects.map((o) => (o.id === it.id ? withPicture(o, it.to) : o))))) throw new Error("the library could not be stored");
  }
  return JSON.stringify(session.entries);
}
