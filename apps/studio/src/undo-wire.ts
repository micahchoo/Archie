// Studio note commands: each mutation is an undo action; body edits coalesce during a
// short typing burst and batch() groups synchronous imports/drags. Session replacement
// and startWith() reset history. A note whose reading the exhibit no longer has is a general note:
// it reads as one here, and the next write saves it as one, because publishing leaves out a note that
// names a reading which is not in the list. Callers never manage marks or projection reconciliation.

import {
  AnnotationUndoManager,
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

export interface UndoWire {
  /** Group synchronous mutations (a completed import or composite gesture) as one action. */
  batch<T>(action: () => T): T;
  /** Add the notes a new exhibit starts with. They are not a note change the author made, so
   *  history begins empty after them and undo cannot take them away. */
  startWith(notes: readonly NewNote[]): void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Move the notes of one reading to another; `null` is general notes. With `only`, no other note moves.
   *  Returns the notes that moved. This is part of a change to the readings, which brings its own Undo,
   *  so note history does not hold it: undo there would name a reading that is gone. A note with two
   *  competing versions stays until the conflict is settled. */
  moveReading(from: string | null, to: string | null, only?: readonly LogicalId[]): LogicalId[];
  createNote(input: NewNote): LogicalId;
  editNote(logicalId: LogicalId, changes: NoteEdit): void;
  deleteNote(logicalId: LogicalId): void;
  /** Delete the live notes of an item that goes. It is part of removing the item, so it is no note change and
   *  adds nothing to this history. Returns the act that brings them back, in storage and not only on screen. */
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
      const strip = (r: AnnotationRecord): AnnotationRecord => { const { reading: _gone, ...rest } = r; return rest; };
      shown = { from, under, notes: from.some((r) => isGone(r.reading)) ? from.map((r) => (isGone(r.reading) ? strip(r) : r)) : from };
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
  /** Change the notes in the session itself. What undo shows or hides stays as it is. */
  function past(action: (session: AnnotationSession) => void): void {
    const mgr = manager();
    typing = null;
    action(getSession());
    mgr.resyncLog();
    notify();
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
    moveReading(from, to, only) {
      const session = getSession();
      const mgr = manager();
      typing = null;
      mgr.mark(`readings:${++sequence}`);
      const among = only && new Set(only);
      const ids = session.notes()
        .filter((r) => (r.reading ?? null) === from && (!among || among.has(r.logicalId)) && session.conflictHeads(r.logicalId).length === 1)
        .map((r) => r.logicalId);
      for (const id of ids) session.editNote(id, { reading: to });
      mgr.resyncLog();
      notify();
      return ids;
    },
    get canUndo() { return manager().canUndo; },
    get canRedo() { return manager().canRedo; },
    createNote: input => perform(m => { const id = m.createNote(input); settle(m, id); return id; }),
    editNote: (id, changes) => perform(m => { m.editNote(id, changes); settle(m, id); },
      Object.keys(changes).length === 1 && changes.body !== undefined ? id : undefined),
    deleteNote: id => perform(m => m.deleteNote(id)),
    removeNotes(ids) {
      const gone = ids.map((id) => ({ id, rev: getSession().conflictHeads(id)[0]!.rev }));
      past((session) => { for (const { id } of gone) session.deleteNote(id); });
      return () => past((session) => {
        for (const { id, rev } of gone) {
          const heads = session.conflictHeads(id);
          // A colleague's copy can have brought it back, or made a conflict of it, in the meantime.
          if (heads.length === 1 && heads[0]!.deleted) session.restoreNote(id, rev);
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
