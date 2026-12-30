// Studio note commands: each mutation is an undo action; body edits coalesce during a
// short typing burst and batch() groups synchronous imports/drags. Session replacement
// and startWith() reset history. Undo and Redo write to the log like an edit, so they are saved like one. A note whose reading the exhibit no longer has is a general note:
// it reads as one here, and the next write saves it as one, or a later reading of that name would take it.
// Callers never manage marks.

import { tick } from "svelte";
import {
  AnnotationUndoManager,
  inListedReading,
  type AnnotationSession,
  type AnnotationLog,
  type AnnotationRecord,
  type W3CAnnotation,
  type W3CTarget,
  type NewNote,
  type NoteEdit,
  type LogicalId,
  type Reading,
  type OtherAct,
  recordsToWorking,
} from "@render/core";
import { matches, undoesItself } from "./shortcuts.js";
import { placesSince } from "./turned-places.js";

/** What an act did to several notes. */
export interface NotesChange {
  /** The notes that changed. */
  ids: readonly LogicalId[];
  /** Is anything of it still there to take back? */
  isLeft(): boolean;
  /** Take back what the act wrote and nobody changed since, in storage too. */
  undo(): void;
}

export interface UndoWire {
  /** Group synchronous mutations (a completed import or composite gesture) as one action. */
  batch<T>(action: () => T): T;
  /** Add the notes a new exhibit starts with. They are not a note change the author made, so
   *  history begins empty after them and undo cannot take them away. */
  startWith(notes: readonly NewNote[]): void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Make the notes of a reading that goes general notes. This is part of a change to the readings, which has its own
   *  Undo. A note with two competing versions stays until the conflict is settled. */
  clearReading(reading: string): NotesChange;
  /** Change several notes as one act that has its own Undo, so this history does not hold it. `change` gets the note
   *  as the author sees it; null = leave it. A note with two competing versions stays as it is. */
  changeNotes(logicalIds: readonly LogicalId[], change: (note: AnnotationRecord) => NoteEdit | null): NotesChange;
  createNote(input: NewNote): LogicalId;
  editNote(logicalId: LogicalId, changes: NoteEdit): void;
  deleteNote(logicalId: LogicalId): void;
  /** Delete several notes: all those of an item that goes, or those that an author selected. The act has its own Undo,
   *  so it adds nothing to this history. Returns the act that brings them back, in storage and not only on screen. */
  removeNotes(logicalIds: readonly LogicalId[]): () => void;
  /** Settle a conflict by one of its versions, exactly as that version is. Like `changeNotes`, it has its own Undo. */
  keepVersion(logicalId: LogicalId, rev: string): NotesChange;
  /** Settle a conflict without a loss: this version stays the note, and each other one becomes a note of its own. */
  keepAllVersions(logicalId: LogicalId, rev: string): NotesChange;
  /** Merge a colleague's log — passthrough to `session.importChanges`, then re-baseline the
   *  bypass tripwire (the merge's revisions are the ONE by-design bypass) and pulse `notify`. */
  importChanges(incoming: AnnotationLog): LogicalId[];
  /** Give versions another place without a new version (`AnnotationSession.relocate`). Tell `rememberTurn` before, or an
   *  Undo of an earlier change brings the old place back. */
  relocate(place: (note: AnnotationRecord) => W3CTarget): void;
  undo(): void | Promise<void>;
  /** Returns what was done again, or null. */
  redo(): OtherAct | "notes" | null;
  /** An act on something else than a note, in its place among the note changes. They outlive the session. */
  offer(act: OtherAct): void;
  undoOther(act: OtherAct): void | Promise<void>;
  others(): readonly OtherAct[];
  forgetOthers(): void;
  /** What `undo` takes back now. */
  readonly newest: OtherAct | "notes" | null;
  /** What `redo` does again now. */
  readonly newestUndone: OtherAct | "notes" | null;
  /** The notes that `undo` and `redo` change now: the host shows them, or the change is out of sight. */
  readonly undoes: readonly LogicalId[];
  readonly redoes: readonly LogicalId[];
  // ── What the editor reads (the shape editor-model's deps accept) ──
  /** The stored notes, each in a reading that exists. */
  notes(): AnnotationRecord[];
  /** The same notes as annotations with a stable id. */
  workingAnnotations(): W3CAnnotation[];
  conflicts(): LogicalId[];
  conflictHeads(logicalId: LogicalId): AnnotationRecord[];
  versionsOf(logicalId: LogicalId): readonly AnnotationRecord[];
  get entries(): AnnotationLog;
}

/** `acted`: the author changed notes here. Not at an Undo, and not at an act that has its own (`changeNotes`). */
export function createUndoWire(getSession: () => AnnotationSession, notify: () => void, readings?: () => readonly Reading[], acted?: () => void): UndoWire {
  const isGone = (reading: string | undefined): boolean =>
    reading !== undefined && readings !== undefined && !readings().some((r) => r.id === reading);
  let shown: { from: AnnotationRecord[]; under: readonly Reading[] | undefined; notes: AnnotationRecord[] } | null = null;
  /** The manager's notes, each in a reading that exists. The same array comes back until one side changes. */
  function notes(): AnnotationRecord[] {
    const from = manager().notes();
    const under = readings?.();
    if (shown?.from !== from || shown.under !== under) {
      shown = { from, under, notes: under && from.some((r) => isGone(r.reading)) ? from.map((r) => inListedReading(r, under)) : from };
    }
    return shown.notes;
  }
  /** After a write: a note must not be saved in a reading that is gone. */
  function settle(mgr: AnnotationUndoManager, id: LogicalId): void {
    const heads = getSession().conflictHeads(id);
    if (heads.length === 1 && isGone(heads[0]!.reading)) mgr.editNote(id, { reading: null });
  }
  let current: AnnotationSession | null = null;
  let currentMgr: AnnotationUndoManager | undefined;
  let depth = 0;
  let typing: { id: LogicalId; at: number } | null = null;
  const manager = (): AnnotationUndoManager => {
    const session = getSession();
    if (session !== current || !currentMgr) {
      current = session;
      const others = currentMgr?.others() ?? [];
      currentMgr = new AnnotationUndoManager(session, { asStored, placesSince: () => placesSince().note });
      for (const act of others) currentMgr.offer(act);
      currentMgr.resyncLog();
      typing = null;
    }
    return currentMgr;
  };
  function perform<T>(action: (mgr: AnnotationUndoManager) => T, textId?: LogicalId): T {
    const mgr = manager();
    const now = Date.now();
    if (depth === 0) {
      if (!textId || typing?.id !== textId || now - typing.at >= 800) mgr.mark();
      typing = textId ? { id: textId, at: now } : null;
    }
    const result = action(mgr);
    if (depth === 0) { notify(); acted?.(); }
    return result;
  }
  /** An act beside the history: it has its own Undo. */
  function beside(change: () => void): NotesChange {
    typing = null;
    const step = manager().aside(change);
    notify();
    return {
      ids: [...step.keys()],
      isLeft: () => manager().isLeft(step),
      undo: () => { typing = null; manager().takeBack(step); notify(); },
    };
  }
  const isPlain = (id: LogicalId): boolean => { const heads = getSession().conflictHeads(id); return heads.length === 1 && !heads[0]!.deleted; };
  /** Notes that an Undo brought back while their reading was gone, with that reading: they return to it with it. */
  const waiting = new Map<LogicalId, string>();
  /** A reading can be removed between a change and its Undo. */
  function asStored(note: AnnotationRecord): AnnotationRecord {
    if (note.reading === undefined) return note;
    if (!isGone(note.reading)) { waiting.delete(note.logicalId); return note; }
    waiting.set(note.logicalId, note.reading);
    return inListedReading(note, readings!());
  }
  function changeNotes(ids: readonly LogicalId[], change: (note: AnnotationRecord) => NoteEdit | null): NotesChange {
    const shown = new Map(notes().map((r) => [r.logicalId, r]));
    return beside(() => {
      for (const id of ids) {
        const note = isPlain(id) ? shown.get(id)! : null, edit = note && change(note);
        if (edit) manager().editNote(id, { reading: note.reading ?? null, ...edit });
      }
    });
  }
  /** What the version does not have, the note does not get from the other one: `resolveConflict` would fill it in (C14). */
  function take(id: LogicalId, head: AnnotationRecord): void {
    const { target, motivation, reading, section, emphasis, wholeObject, geo, lastEditor } = head;
    manager().resolveNote(id, {
      target, body: head.body ?? [], lastEditor, // to choose words is not to write them
      ...(motivation !== undefined ? { motivation } : {}), ...(reading !== undefined ? { reading } : {}),
      ...(section !== undefined ? { section } : {}), ...(emphasis !== undefined ? { emphasis } : {}),
      ...(wholeObject !== undefined ? { wholeObject } : {}), ...(geo !== undefined ? { geo } : {}),
    });
    const now = getSession().conflictHeads(id)[0]!;
    const extra = (["reading", "section", "emphasis", "wholeObject", "geo"] as const).filter((k) => now[k] !== undefined && head[k] === undefined);
    if (extra.length > 0) manager().editNote(id, Object.fromEntries(extra.map((k) => [k, null])));
    if (head.deleted) manager().deleteNote(id);
    else settle(manager(), id);
  }
  function keep(id: LogicalId, rev: string, all: boolean): NotesChange {
    const heads = getSession().conflictHeads(id), head = heads.find((h) => h.rev === rev);
    return beside(() => {
      if (!head || heads.length < 2) return; // somebody settled it meanwhile
      take(id, head);
      if (all) for (const other of heads) if (other !== head && !other.deleted) {
        const { logicalId: _id, rev: _rev, version: _v, parent: _p, mergeParents: _m, modifiedAt: _at, deleted: _d, ...words } = other;
        settle(manager(), manager().createNote(words as NewNote));
      }
    });
  }
  return {
    batch<T>(action: () => T): T {
      const mgr = manager();
      const outer = depth === 0;
      if (outer) { typing = null; mgr.mark(); }
      depth += 1;
      try { return action(); }
      finally {
        depth -= 1;
        // Partial synchronous work remains one reversible action if an import throws.
        if (outer) { mgr.mark(); notify(); acted?.(); }
      }
    },
    startWith(notes) {
      const session = getSession();
      for (const note of notes) session.createNote(note);
      current = null; // the next read makes a manager whose history starts here
      notify();
    },
    clearReading(reading) {
      // Those of an earlier reading with this id do not belong to this one.
      for (const [id, of] of waiting) if (of === reading) waiting.delete(id);
      const change = changeNotes(notes().map((r) => r.logicalId), (r) => (r.reading === reading ? { reading: null } : null));
      const cameBack = () => notes().filter((r) => waiting.get(r.logicalId) === reading && r.reading === undefined && isPlain(r.logicalId));
      return {
        ...change,
        isLeft: () => change.isLeft() || cameBack().length > 0,
        undo: () => {
          change.undo();
          manager().takeBack(new Map(cameBack().map((note) => [note.logicalId, { was: [{ ...note, reading }], wrote: [note] }])));
          notify();
        },
      };
    },
    get canUndo() { return manager().canUndo; },
    get canRedo() { return manager().canRedo; },
    createNote: input => perform(m => { const id = m.createNote(input); settle(m, id); return id; }),
    editNote: (id, changes) => perform(m => { m.editNote(id, changes); settle(m, id); },
      Object.keys(changes).length === 1 && changes.body !== undefined ? id : undefined),
    deleteNote: id => perform(m => m.deleteNote(id)),
    changeNotes,
    removeNotes: (ids) => beside(() => { for (const id of ids) if (isPlain(id)) manager().deleteNote(id); }).undo,
    keepVersion: (id, rev) => keep(id, rev, false),
    keepAllVersions: (id, rev) => keep(id, rev, true),
    importChanges(incoming) {
      const mgr = manager();
      typing = null;
      mgr.mark();
      const ids = getSession().importChanges(incoming);
      mgr.resyncLog();
      notify();
      return ids;
    },
    relocate(place) {
      const mgr = manager();
      typing = null;
      mgr.mark();
      getSession().relocate(place);
      mgr.resyncLog();
      notify();
    },
    undo() { typing = null; const wait = manager().undo()?.then(notify); notify(); return wait; },
    offer(act) { typing = null; manager().offer(act); notify(); },
    undoOther(act) { typing = null; const wait = manager().undoOther(act)?.then(notify); notify(); return wait; },
    others: () => manager().others(),
    forgetOthers() { manager().forgetOthers(); notify(); },
    get newest() { return manager().newest; },
    get newestUndone() { return manager().newestUndone; },
    get undoes() { return manager().undoes; },
    get redoes() { return manager().redoes; },
    redo() { typing = null; const done = manager().redo(); notify(); return done; },
    notes,
    workingAnnotations: () => recordsToWorking(notes()),
    conflicts: () => getSession().conflicts(),
    conflictHeads: id => getSession().conflictHeads(id),
    versionsOf: (id) => getSession().versionsOf(id),
    get entries() { return getSession().entries; },
  };
}

export interface UndoKeyHandlers {
  undo: () => void;
  redo: () => void;
  /** Gate — e.g. only while the editor view is live. Omitted = always enabled. */
  enabled?: (act: "undo" | "redo") => boolean;
}

type Field = HTMLElement & { value?: string };
const textOf = (el: Field): string => el.value ?? el.textContent ?? "";

/**
 * Window-level ⌘Z / ⇧⌘Z (registry rows in shortcuts.ts are the cheat-sheet's source of truth).
 * The BROWSER has them for the words that were typed in a field since it got the focus: the history of acts is not
 * the text history. In every other case it must not have them. Its own undo is one list for all fields of the page, so
 * it would take the last words out of a field that the author has left, and nobody would see it. That is so also when
 * Archie has nothing to take back.
 * Returns the detach function (drop it in a Svelte `$effect` cleanup).
 */
export function installUndoKeyboard(h: UndoKeyHandlers): () => void {
  // The field with the focus. `typed`: the browser has something of it to take back. `undid`: and something to put back.
  let at: { field: Field; from: string; typed: boolean; undid: boolean } | null = null;
  const come = (field: Field) => { at = { field, from: textOf(field), typed: false, undid: false }; };
  const onFocus = (e: FocusEvent): void => come(e.target as Field);
  const onInput = (e: Event): void => {
    if (at?.field !== e.target) return;
    at!.undid = (e as InputEvent).inputType === "historyUndo";
    at!.typed = !at!.undid || textOf(at!.field) !== at!.from;
  };
  const ownerOf = (e: KeyboardEvent, act: "undo" | "redo"): "browser" | "Archie" | null => {
    if (!undoesItself(e)) return "Archie";
    if ((e.target as Element).closest("[aria-modal='true'], dialog")) return "browser"; // what is behind a window is not for its fields
    if (at?.field !== e.target) return "Archie";
    if (at.typed || (act === "redo" && at.undid)) return "browser";
    return at.undid ? null : "Archie"; // all that was typed is taken back. An older act is not what the person means
  };
  const onKeydown = (e: KeyboardEvent): void => {
    const act = matches(e, "⌘Z") ? "undo" : matches(e, "⇧⌘Z") ? "redo" : null;
    const owner = act && ownerOf(e, act);
    if (!act || owner === "browser") return;
    e.preventDefault();
    if (!owner || (h.enabled && !h.enabled(act))) return;
    const draft = undoesItself(e) && (e.target as HTMLElement).dataset.draft;
    h[act]();
    // The field is made again after an Undo ({#key undone.turn}), and the cursor must not be lost with it.
    if (draft) void tick().then(() => {
      if (document.activeElement === document.body) document.querySelector<HTMLElement>(`[data-draft="${CSS.escape(draft)}"]`)?.focus();
    });
  };
  if (document.activeElement) come(document.activeElement as Field);
  window.addEventListener("keydown", onKeydown);
  window.addEventListener("focusin", onFocus);
  window.addEventListener("input", onInput, true);
  return () => {
    window.removeEventListener("keydown", onKeydown);
    window.removeEventListener("focusin", onFocus);
    window.removeEventListener("input", onInput, true);
  };
}
