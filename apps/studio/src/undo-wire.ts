// Studio note commands: each mutation is an undo action; body edits coalesce during a
// short typing burst and batch() groups synchronous imports/drags. Session replacement
// and startWith() reset history. A note whose reading the exhibit no longer has is a general note:
// it reads as one here, and the next write saves it as one, or a later reading of that name would take it.
// Callers never manage marks or projection reconciliation.

import {
  AnnotationUndoManager,
  inListedReading,
  putBack,
  type AnnotationSession,
  type AnnotationLog,
  type AnnotationRecord,
  type W3CAnnotation,
  type NewNote,
  type NoteEdit,
  type LogicalId,
  type Reading,
  recordsToWorking,
} from "@render/core";
import { matches, typingInField } from "./shortcuts.js";

/** The resolution payload `session.resolve` / `mgr.resolveNote` takes — re-derived, never
 *  re-declared. */
export type ResolveChoice = Parameters<AnnotationSession["resolve"]>[1];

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
  /** Resolve a conflict through the undo history (the `session.resolve(...)` call shape MergeReview uses). */
  resolve(logicalId: LogicalId, choice?: ResolveChoice): void;
  /** Merge a colleague's log — passthrough to `session.importChanges`, then re-baseline the
   *  bypass tripwire (the merge's revisions are the ONE by-design bypass) and pulse `notify`. */
  importChanges(incoming: AnnotationLog): LogicalId[];
  undo(): void;
  redo(): void;
  // ── The undo-aware READ SURFACE the editor consumes (the shape editor-model's deps accept) ──
  /** Session heads + the overlay — what the surface should draw. */
  notes(): AnnotationRecord[];
  /** Working (logicalId-keyed) WADM projection over the same undo-aware notes. */
  workingAnnotations(): W3CAnnotation[];
  /** Log-truth passthroughs: an overlay never hides a conflict or the raw log. */
  conflicts(): LogicalId[];
  conflictHeads(logicalId: LogicalId): AnnotationRecord[];
  get entries(): AnnotationLog;
}

export function createUndoWire(getSession: () => AnnotationSession, notify: () => void, readings?: () => readonly Reading[]): UndoWire {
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
  let currentMgr: AnnotationUndoManager;
  let depth = 0;
  let sequence = 0;
  let typing: { id: LogicalId; at: number } | null = null;
  const manager = (): AnnotationUndoManager => {
    const session = getSession();
    if (session !== current) {
      current = session;
      currentMgr = new AnnotationUndoManager(session);
      currentMgr.resyncLog();
      typing = null;
    }
    return currentMgr;
  };
  function perform<T>(action: (mgr: AnnotationUndoManager) => T, textId?: LogicalId): T {
    const mgr = manager();
    const now = Date.now();
    if (depth === 0) {
      if (!textId || typing?.id !== textId || now - typing.at >= 800) mgr.mark(`action:${++sequence}`);
      typing = textId ? { id: textId, at: now } : null;
    }
    const result = action(mgr);
    if (depth === 0) notify();
    return result;
  }
  /** An act beside the history: it has its own Undo. */
  function beside(action: (mgr: AnnotationUndoManager) => void): void {
    typing = null;
    action(manager());
    notify();
  }
  /** The notes on the screen. An undo hides or shows a version over what is stored. */
  const shownNotes = () => new Map(notes().map((r) => [r.logicalId, r]));
  const hasOneVersion = (id: LogicalId) => getSession().conflictHeads(id).length === 1;
  /** As it may be stored: a reading can be removed between an act and its Undo. */
  const listed = (r: AnnotationRecord) => (isGone(r.reading) ? inListedReading(r, readings!()) : r);
  /** Notes that an Undo brought back while their reading was gone, with that reading: they return to it with it. */
  const waiting = new Map<LogicalId, string>();
  function putInStore(mgr: AnnotationUndoManager, id: LogicalId, r: AnnotationRecord): void {
    if (isGone(r.reading)) waiting.set(id, r.reading!); else waiting.delete(id);
    mgr.restoreBeside(id, listed(r));
  }
  /** A note that an undo hides, or a deleted one. */
  const hidden = (id: LogicalId) => listed(getSession().conflictHeads(id)[0]!);
  function changeNotes(ids: readonly LogicalId[], change: (note: AnnotationRecord) => NoteEdit | null): NotesChange {
    const shown = shownNotes(), changes = new Map<LogicalId, { was: AnnotationRecord; wrote: AnnotationRecord }>();
    beside((mgr) => {
      for (const id of ids) {
        if (!hasOneVersion(id)) continue;
        const note = shown.get(id) ?? hidden(id);
        const edit = note.deleted ? null : change(note);
        if (edit) changes.set(id, mgr.editBeside(id, { reading: note.reading ?? null, ...edit }));
      }
    });
    const back = (now: AnnotationRecord) => {
      const change = now.deleted ? undefined : changes.get(now.logicalId);
      const next = change ? putBack(now, change.wrote, change.was) : now;
      return next === now ? undefined : next;
    };
    return {
      ids: [...changes.keys()],
      isLeft: () => changes.size > 0 && notes().some((r) => back(r) !== undefined),
      undo: () => beside((mgr) => {
        const now = shownNotes();
        for (const id of changes.keys()) {
          const next = hasOneVersion(id) ? back(now.get(id) ?? hidden(id)) : undefined;
          if (next) putInStore(mgr, id, next);
        }
      }),
    };
  }
  const resolve = (id: LogicalId, choice: ResolveChoice = {}) => perform(m => { m.resolveNote(id, choice); settle(m, id); });
  return {
    batch<T>(action: () => T): T {
      const mgr = manager();
      const outer = depth === 0;
      if (outer) { typing = null; mgr.mark(`batch:${++sequence}`); }
      depth += 1;
      try { return action(); }
      finally {
        depth -= 1;
        // Partial synchronous work remains one reversible action if an import throws.
        if (outer) { mgr.mark(`end:${++sequence}`); notify(); }
      }
    },
    startWith(notes) {
      const session = getSession();
      for (const note of notes) session.createNote(note);
      current = null; // the next read makes a manager whose history starts here
      notify();
    },
    clearReading(reading) {
      // Also what an undo hides, and what it covers with a version in another reading: the log must not name it either.
      const stored = new Map(getSession().notes().map((r) => [r.logicalId, r]));
      const all = new Set([...stored.keys(), ...notes().map((r) => r.logicalId)]);
      // Those of an earlier reading with this id do not belong to this one.
      for (const [id, of] of waiting) if (of === reading) waiting.delete(id);
      const change = changeNotes([...all], (r) => (r.reading === reading ? { reading: null } : stored.get(r.logicalId)?.reading === reading ? {} : null));
      const cameBack = () => notes().filter((r) => waiting.get(r.logicalId) === reading && r.reading === undefined && hasOneVersion(r.logicalId));
      return {
        ...change,
        isLeft: () => change.isLeft() || cameBack().length > 0,
        undo: () => {
          change.undo();
          beside((mgr) => { for (const note of cameBack()) putInStore(mgr, note.logicalId, { ...note, reading }); });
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
    removeNotes(ids) {
      const gone = new Map<LogicalId, AnnotationRecord>();
      beside((mgr) => { for (const id of ids) gone.set(id, mgr.deleteBeside(id)); });
      return () => beside((mgr) => {
        for (const [id, was] of gone) {
          const heads = getSession().conflictHeads(id);
          // A colleague's copy can have brought it back, or made a conflict of it, in the meantime.
          if (heads.length === 1 && heads[0]!.deleted) putInStore(mgr, id, was);
        }
      });
    },
    resolve,
    importChanges(incoming) {
      const mgr = manager();
      typing = null;
      mgr.mark(`import:${++sequence}`);
      const ids = getSession().importChanges(incoming);
      mgr.resyncLog();
      notify();
      return ids;
    },
    undo() { typing = null; manager().undo(); notify(); },
    redo() { typing = null; manager().redo(); notify(); },
    notes,
    workingAnnotations: () => recordsToWorking(notes()),
    conflicts: () => getSession().conflicts(),
    conflictHeads: id => getSession().conflictHeads(id),
    get entries() { return getSession().entries; },
  };
}

export interface UndoKeyHandlers {
  undo: () => void;
  redo: () => void;
  /** Gate — e.g. only while the editor view is live. Omitted = always enabled. */
  enabled?: () => boolean;
}

/**
 * Window-level ⌘Z / ⇧⌘Z (registry rows in shortcuts.ts are the cheat-sheet's source of truth).
 * While the focus is in a text field the BROWSER's own text undo must win — the note history is
 * not the text history — so typing targets are skipped entirely. Returns the detach function
 * (drop it in a Svelte `$effect` cleanup). Node-env tests exercise `matches` directly; this
 * wrapper is the 6-line DOM mount.
 */
export function installUndoKeyboard(h: UndoKeyHandlers): () => void {
  const onKeydown = (e: KeyboardEvent): void => {
    if (typingInField(e)) return;
    if (h.enabled && !h.enabled()) return;
    if (matches(e, "⌘Z")) {
      e.preventDefault();
      h.undo();
    } else if (matches(e, "⇧⌘Z")) {
      e.preventDefault();
      h.redo();
    }
  };
  window.addEventListener("keydown", onKeydown);
  return () => window.removeEventListener("keydown", onKeydown);
}
