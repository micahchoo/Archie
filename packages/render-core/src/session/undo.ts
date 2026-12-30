// Undo and Redo for the notes of one session. The log is append-only (ADR-0003), so nothing is taken out of it: to
// take a change back, this appends a version that has what was there before. What the author sees is then what is
// stored, published, exported and given to a colleague.
//
// tldraw's HistoryManager has the same shape (a pending step that `mark` closes, an undo stack and a redo stack), and
// its undo writes to its store too. The difference is in how a step is taken back. The records here can have changed
// since, by an act that has its own Undo or by a colleague's log, so a step takes back only what it changed (`putBack`).
//
// Cost (.claude/rules/perf-measure-the-flow.md §3): each note of a step costs one append and one read of its own heads.
// Nothing here grows with the log.
import type { AnnotationRecord } from "../wadm/types.js";
import type { LogicalId, RevId } from "../wadm/brand.js";
import type { AnnotationSession, NewNote, NoteEdit } from "./session.js";
import { putBack } from "../spine/put-back.js";

type ResolveChoice = Parameters<AnnotationSession["resolve"]>[1];

/** The versions of one note that nothing replaced yet: none before it exists, one as a rule, more in a conflict. */
type Heads = readonly AnnotationRecord[];

/** What one act did, note by note: the heads before it and after it. */
export type Step = ReadonlyMap<LogicalId, { readonly was: Heads; readonly wrote: Heads }>;

/** An act on something else than a note: an item that was removed, a description. It has its place in the order of all
 *  acts, and takes itself back. */
export interface OtherAct {
  /** What was done, as one sentence. Null: there is nothing left to take back. */
  readonly message: () => string | null;
  /** False: it did not work, so the act stays. */
  readonly undo: () => void | Promise<boolean>;
  /** Do it again after its Undo, as far as nobody changed the same since. Not given: it cannot be redone. Words that a
   *  person typed need it, because an Undo of them would else lose them. */
  readonly redo?: () => void;
}
const isOther = (act: Step | OtherAct): act is OtherAct => "message" in act;

/** Steps that Undo remembers. More than a visit has, and small in memory: a step refers to records of the log. */
const DEFAULT_LIMIT = 500;

/** By step: what brings its versions to the places of now, when it is not the same as then. */
const placesOf = new WeakMap<Step, (note: AnnotationRecord) => AnnotationRecord>();

const isGone = (heads: Heads): boolean => heads.every((h) => h.deleted);
/** The version that a step wrote, or one that Undo or Redo wrote in its place: those keep its editor and its time. */
const standsFor = (head: AnnotationRecord, wrote: AnnotationRecord): boolean =>
  head.rev === wrote.rev || (head.modifiedAt === wrote.modifiedAt && head.lastEditor === wrote.lastEditor && head.deleted === wrote.deleted);

export interface UndoOptions {
  limit?: number;
  /** Called with each version that is about to be put back. The answer is what is stored: something that the version
   *  names can be gone by now. */
  asStored?: (note: AnnotationRecord) => AnnotationRecord;
  /** Asked at each step. The answer brings a version of that time to its place of now (`AnnotationSession.relocate`). */
  placesSince?: () => (note: AnnotationRecord) => AnnotationRecord;
}

export class AnnotationUndoManager {
  private readonly limit: number;
  private readonly asStored: (note: AnnotationRecord) => AnnotationRecord;
  private readonly placesSince: UndoOptions["placesSince"];
  private pending: Map<LogicalId, { was: Heads; wrote: Heads }> = new Map();
  private isAside = false;
  /** The versions that were written through here. The others came with a colleague's log. */
  private readonly own = new Set<RevId>();
  /** All acts, oldest first. One list: with one for each kind, nobody could say which act is the newest. */
  private readonly undos: (Step | OtherAct)[] = [];
  private readonly redos: (Step | OtherAct)[] = [];
  /** The session's revision, if every change of a note came through here. See `observeLog`. */
  private expectedRevision = 0;

  constructor(private readonly session: AnnotationSession, options: UndoOptions = {}) {
    this.limit = options.limit ?? DEFAULT_LIMIT;
    this.asStored = options.asStored ?? ((note) => note);
    this.placesSince = options.placesSince;
  }

  // ── Changes: every one goes through here, not to the session directly ──

  createNote(input: NewNote): LogicalId {
    const id = this.session.createNote(input);
    this.changed(id, []);
    return id;
  }

  editNote(logicalId: LogicalId, changes: NoteEdit): void {
    const was = this.session.conflictHeads(logicalId);
    this.session.editNote(logicalId, changes);
    this.changed(logicalId, was);
  }

  deleteNote(logicalId: LogicalId): void {
    const was = this.session.conflictHeads(logicalId);
    this.session.deleteNote(logicalId);
    this.changed(logicalId, was);
  }

  /** Settle a conflict. Undo opens it again, with both versions. */
  resolveNote(logicalId: LogicalId, choice: ResolveChoice = {}): void {
    const was = this.session.conflictHeads(logicalId);
    this.session.resolve(logicalId, choice);
    this.changed(logicalId, was);
  }

  /** Run changes that are one act with an Undo of its own. They are no step here, or they could be taken back twice.
   *  Give the returned step to `takeBack`. */
  aside(act: () => void): Step {
    const pending = this.pending, step = (this.pending = new Map());
    this.isAside = true;
    try { act(); } finally {
      this.pending = pending;
      this.isAside = false;
    }
    return step;
  }

  // ── History ──

  /** End the step: what comes now is a new one. */
  mark(): void {
    if (this.pending.size === 0) return;
    this.pushUndo(this.pending);
    this.pending = new Map();
  }

  /** Take back the newest act of which something is left. Those above it have nothing to take back. A promise: that
   *  act needs time. */
  undo(): void | Promise<void> {
    this.mark();
    for (let act = this.undos.pop(); act; act = this.undos.pop()) {
      if (isOther(act)) {
        if (act.message() !== null) return this.run(act, this.undos.length);
        continue;
      }
      const done = this.takeBack(act);
      if (done.size > 0) { this.redos.push(done); return; }
    }
  }

  /** Returns what was done again, or null. */
  redo(): OtherAct | "notes" | null {
    for (let act = this.redos.pop(); act; act = this.redos.pop()) {
      if (isOther(act)) {
        act.redo!();
        if (act.message() === null) continue; // somebody changed the same since: nothing was done
        this.pushUndo(act);
        return act;
      }
      const done = this.takeBack(act);
      if (done.size > 0) { this.pushUndo(done); return "notes"; }
    }
    return null;
  }

  /** An act that was just done, on something else than a note. */
  offer(act: OtherAct): void {
    this.mark();
    this.pushUndo(act);
    const steps = this.redos.filter((undone) => !isOther(undone));
    this.redos.splice(0, Infinity, ...steps);
  }

  /** Take back this one act, also when it is not the newest: its own button names it. */
  undoOther(act: OtherAct): void | Promise<void> {
    const at = this.undos.indexOf(act);
    if (at < 0) return;
    this.undos.splice(at, 1);
    return this.run(act, at);
  }

  /** The acts on other things than notes, oldest first. */
  others(): OtherAct[] { return this.undos.filter(isOther); }

  forgetOthers(): void {
    const steps = this.undos.filter((act) => !isOther(act));
    this.undos.splice(0, Infinity, ...steps);
    const redos = this.redos.filter((act) => !isOther(act));
    this.redos.splice(0, Infinity, ...redos);
  }

  /** What Undo takes back now. */
  get newest(): OtherAct | "notes" | null {
    if (this.isLeft(this.pending)) return "notes";
    for (let i = this.undos.length - 1; i >= 0; i--) {
      const act = this.undos[i]!;
      if (isOther(act) ? act.message() !== null : this.isLeft(act)) return isOther(act) ? act : "notes";
    }
    return null;
  }
  /** The notes that Undo changes now. None when it takes back something else than a note change. */
  get undoes(): LogicalId[] {
    const left = this.left(this.pending);
    if (left.length > 0) return left;
    for (let i = this.undos.length - 1; i >= 0; i--) {
      const act = this.undos[i]!;
      if (isOther(act)) { if (act.message() !== null) return []; continue; }
      const ids = this.left(act);
      if (ids.length > 0) return ids;
    }
    return [];
  }
  /** What Redo does again now. */
  get newestUndone(): OtherAct | "notes" | null {
    for (let i = this.redos.length - 1; i >= 0; i--) {
      const act = this.redos[i]!;
      if (isOther(act)) return act;
      if (this.isLeft(act)) return "notes";
    }
    return null;
  }
  /** The notes that Redo changes now. */
  get redoes(): LogicalId[] {
    for (let i = this.redos.length - 1; i >= 0; i--) {
      const act = this.redos[i]!;
      if (isOther(act)) return [];
      const ids = this.left(act);
      if (ids.length > 0) return ids;
    }
    return [];
  }
  get canUndo(): boolean { return this.newest !== null; }
  get canRedo(): boolean { return this.redos.length > 0; }

  /** Take back what is left of a step. Returns the step that this was, so to take that one back is to redo. */
  takeBack(step: Step): Step {
    const done = new Map<LogicalId, { was: Heads; wrote: Heads }>();
    this.stamp(done);
    for (const [id, change] of step) {
      const back = this.wayBack(step, id, change);
      if (!back) continue;
      const wrote = back.to === "deleted"
        ? [this.session.deleteNote(id, back.from[0])]
        : back.to.map((note) => this.session.restoreNote(id, this.asStored(note), back.from));
      this.expectedRevision += wrote.length;
      for (const note of wrote) this.own.add(note.rev);
      done.set(id, { was: back.from, wrote });
    }
    return done;
  }

  /** Is anything of the step there to take back? */
  isLeft(step: Step): boolean {
    for (const [id, change] of step) if (this.wayBack(step, id, change)) return true;
    return false;
  }

  private left(step: Step): LogicalId[] {
    return [...step].flatMap(([id, change]) => (this.wayBack(step, id, change) ? [id] : []));
  }

  /** The live notes, straight from the session. */
  notes(): AnnotationRecord[] {
    this.observeLog();
    return this.session.notes();
  }

  /** `importChanges` and `relocate` are the changes that do not come through here. Call this after them, or `notes()` reports it. */
  resyncLog(): void {
    this.expectedRevision = this.session.revision.get();
  }

  // ── Internals ──

  /** Which versions to put in place of which, to take one change of one note back. Null when there is nothing to take
   *  back: somebody deleted the note since, or changed the same thing, or a colleague's text would go with the note. */
  private wayBack(step: Step, id: LogicalId, then: { was: Heads; wrote: Heads }): { from: Heads; to: Heads | "deleted" } | null {
    const toNow = placesOf.get(step), was = toNow ? then.was.map(toNow) : then.was, wrote = toNow ? then.wrote.map(toNow) : then.wrote;
    const heads = this.session.conflictHeads(id);
    if (wrote.length > 1) {
      // An Undo had opened a conflict again. Settle it as before, but only if it is still that conflict.
      const isSame = heads.length === wrote.length && wrote.every((w) => heads.some((h) => standsFor(h, w)));
      return isSame ? { from: heads, to: was } : null;
    }
    // A colleague's version can compete with the one from here. Then the step takes back its own side only, and the
    // colleague's text stays to be chosen.
    const now = heads.length === 1 ? heads[0]! : heads.find((h) => standsFor(h, wrote[0]!));
    if (!now) return null;
    const from = [now];
    if (isGone(was)) {
      if (now.deleted || (heads.length === 1 && this.othersWroteSince(id, wrote[0]!))) return null;
      return { from, to: was.length > 0 ? was : "deleted" };
    }
    if (now.deleted) return wrote[0]!.deleted ? { from, to: was } : null;
    if (wrote[0]!.deleted) return null;
    if (was.length === 1) {
      const note = putBack(now, wrote[0]!, was[0]!);
      return note === now ? null : { from, to: [note] };
    }
    // Both versions compete again. What was changed after the choice goes to both of them.
    const sides = was.map((side) => (side.deleted ? side : putBack(now, wrote[0]!, side)));
    return sides.every((side) => side === now) ? null : { from, to: sides };
  }

  private stamp(step: Step): void {
    if (this.placesSince) placesOf.set(step, this.placesSince());
  }

  /** O(versions of this note). */
  private othersWroteSince(id: LogicalId, wrote: AnnotationRecord): boolean {
    const versions = this.session.versionsOf(id);
    return versions.slice(versions.findIndex((v) => v.rev === wrote.rev) + 1).some((v) => !this.own.has(v.rev));
  }

  private run(act: OtherAct, at: number): void | Promise<void> {
    const wait = act.undo();
    if (!wait) { if (act.redo) this.redos.push(act); return; }
    return wait.then((worked) => {
      if (!worked) this.undos.splice(at, 0, act);
      else if (act.redo) this.redos.push(act);
    });
  }

  private pushUndo(act: Step | OtherAct): void {
    this.undos.push(act);
    if (this.undos.length > this.limit) this.undos.shift();
  }

  /** One change is in the log. It ends what can be redone, unless it is no step here. */
  private changed(id: LogicalId, was: Heads): void {
    this.expectedRevision += 1; // each of the four changes appends one version
    const wrote = this.session.conflictHeads(id), before = this.pending.get(id)?.was ?? was;
    this.own.add(wrote[0]!.rev);
    if (this.pending.size === 0) this.stamp(this.pending);
    if (isGone(before) && isGone(wrote)) this.pending.delete(id); // made and deleted in one step
    else this.pending.set(id, { was: before, wrote });
    if (!this.isAside) this.redos.length = 0;
  }

  /** A change that skips this class cannot be undone, and nothing on the screen would say so. O(1). */
  private observeLog(): void {
    const revision = this.session.revision.get(), extra = revision - this.expectedRevision;
    this.expectedRevision = revision;
    if (extra > 0) {
      console.error(
        `AnnotationUndoManager: ${extra} session mutation(s) did not go through this manager, so Undo does not know ` +
        `them. Route note mutations through createNote/editNote/deleteNote/resolveNote, or call resyncLog() after importChanges.`,
      );
    }
  }
}
