// A section that was changed in two places has two versions, and nobody can write in it until one is chosen
// (MERGE-CONTRACT.md C4). Here is the choice and its Undo, both as appends to the section log. Prior art: the same
// two acts for a note, `resolveConflict` and the Undo of it (C12, C2).
import {
  append, appendDeleteSection, asExhibitId, appendEditSection, headsByLogicalId, localSectionId, mintRevId, resolveSectionConflict,
  type Section, type SectionLog, type SectionRecord, type SectionStamp,
} from "@render/core";
import { reconcileSections, workingStructure } from "./structure-reconcile.js";

/** One version, with who wrote it and when. */
export type SectionSide = SectionRecord;
export interface SectionConflict {
  id: string;
  versions: readonly SectionSide[];
  /** The place in the narrative that each version gives the section, from 1. In the order of `versions`. */
  places: readonly number[];
}

/** Every version that no other one follows. More than one = in conflict. */
export const headsOfId = (log: SectionLog, id: string): SectionRecord[] => {
  for (const [key, heads] of headsByLogicalId(log)) if (localSectionId(key) === id) return [...heads];
  return [];
};

export function sectionConflicts(log: SectionLog): SectionConflict[] {
  const all = [...headsByLogicalId(log)];
  return all.filter(([, heads]) => heads.length > 1).map(([key, versions]) => {
    // A section that is itself in conflict stands at its first place, as on the page (workingStructure).
    const others = all.filter(([k]) => k !== key).flatMap(([, heads]) => {
      const live = heads.filter((h) => !h.deleted).map((h) => h.order).sort();
      return live.length > 0 ? [live[0]!] : [];
    });
    return { id: localSectionId(key), versions, places: versions.map((v) => 1 + others.filter((order) => order < v.order).length) };
  });
}

/** The section becomes this version, exactly: `resolveSectionConflict` alone fills a view or a text that it does not
 *  have from the other version (C14). Null = there is no such choice any more. */
export function keepSection(log: SectionLog, id: string, rev: string, stamp: SectionStamp): SectionLog | null {
  const heads = headsOfId(log, id), kept = heads.find((h) => h.rev === rev);
  if (!kept || heads.length < 2) return null;
  const { logicalId: key, order, objectId, title, start, prose } = kept;
  let next = resolveSectionConflict(log, key, { ...stamp, lastEditor: kept.lastEditor, order, objectId, title, ...(start !== undefined ? { start } : {}), ...(prose !== undefined ? { prose } : {}) });
  if (heads.some((h) => (start === undefined && h.start !== undefined) || (prose === undefined && h.prose !== undefined))) {
    next = appendEditSection(next, key, { ...stamp, lastEditor: kept.lastEditor, start: start ?? null, prose: prose ?? null }).log;
  }
  return kept.deleted ? appendDeleteSection(next, key, stamp).log : next;
}

/** The other versions as sections of their own, below the one that was kept. Each has the name of who wrote it. */
export function addCopies(log: SectionLog, id: string, copies: ReadonlyMap<string, SectionSide>): SectionLog {
  let next = log, below = id;
  for (const [copyId, { logicalId, objectId, title, start, prose, lastEditor }] of copies) {
    const sections = workingStructure(next, new Set()).sections, at = sections.findIndex((s) => s.id === below) + 1;
    const copy: Section = { id: copyId, title, objectId, ...(start !== undefined ? { start } : {}), ...(prose !== undefined ? { prose } : {}) };
    next = reconcileSections(next, asExhibitId(logicalId.slice(0, logicalId.indexOf("/"))), [...sections.slice(0, at), copy, ...sections.slice(at)], { lastEditor }).log;
    below = copyId;
  }
  return next;
}

const sameWords = (a: SectionSide, b: SectionSide) =>
  a.title === b.title && a.objectId === b.objectId && (a.start ?? "") === (b.start ?? "") && (a.prose ?? "") === (b.prose ?? "");

/** A version with what was written in it since. Unchanged, it keeps its editor and time. */
export const sideNow = (was: SectionSide, now: SectionSide): SectionSide =>
  sameWords(was, now) ? { ...was, order: now.order } : now;

export function canReopen(log: SectionLog, id: string, kept: SectionSide): boolean {
  const heads = headsOfId(log, id);
  return heads.length === 1 && heads[0]!.deleted === kept.deleted;
}

/** The versions compete again. What was written in the kept one after the choice stays in it. Null = there is another
 *  conflict, or the section was removed or came back since: that act has its own Undo. */
export function reopenSection(log: SectionLog, id: string, kept: SectionSide, others: readonly SectionSide[]): SectionLog | null {
  if (!canReopen(log, id, kept)) return null;
  const now = headsOfId(log, id)[0]!;
  let next = log;
  for (const side of [sideNow(kept, now), ...others]) {
    const { mergeParents: _, ...words } = side;
    next = append(next, { ...words, logicalId: now.logicalId, rev: mintRevId(), version: now.version + 1, parent: now.rev });
  }
  return next;
}
