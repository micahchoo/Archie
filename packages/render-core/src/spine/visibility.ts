// Hide-by-ancestry read derivation (Archie-6b8e; spine-gate Archie-494c semantic #6).
//
// Tombstoning a section writes ONE section tombstone and ZERO note records. Its attributed notes
// become HIDDEN at read time — a pure derivation over (annotation heads × tombstoned-section set).
// Because nothing was written to the notes, `appendUndeleteSection` restores their visibility
// ATOMICALLY: the next projection simply stops hiding them. A note deleted on its own is a
// different fact: its tombstone drops `section` (log.ts `_deleteCarry`), so un-deleting the
// section does NOT revive it.

import type { LogicalId } from "../wadm/brand.js";
import type { AnnotationLog } from "../wadm/types.js";
import { headsByLogicalId } from "./heads.js";
import { localSectionId, type SectionKey } from "./structure.js";

/** The tombstoned-section keys reduced to their LOCAL ids — the grammar `AnnotationRecord.section`
 *  speaks (exhibit-scoped local id, matching `reading`'s registry-local scoping; a composed
 *  SectionKey would redundantly embed the exhibitId inside an already exhibit-scoped log). */
function tombstonedLocalIds(tombstoned: ReadonlySet<SectionKey>): Set<string> {
  const out = new Set<string>();
  for (const key of tombstoned) out.add(localSectionId(key));
  return out;
}

/**
 * The hide-by-ancestry set: logicalIds of notes hidden AT READ because every live head is
 * attributed to a tombstoned section. Pure, idempotent derivation of
 * (annotation log × `projectSections(...).tombstoned`) — ZERO writes, which is exactly why
 * `appendUndeleteSection` restores visibility atomically (the derivation just stops returning
 * the id). A note's own tombstone is independent: already-deleted notes have no live head and
 * never appear here. An unattributed note is never hidden; a DANGLING attribution (id matching no
 * section at all) is tolerated and visible (structure semantic #5).
 *
 * Plural live heads (an unresolved concurrent merge) hide the note only when ALL of them are
 * attributed to tombstoned sections — if one branch moved the note out, hiding it would
 * suppress live authored content (honest degradation, same posture as plural-head projection).
 */
export function hiddenNoteIds(log: AnnotationLog, tombstoned: ReadonlySet<SectionKey>): ReadonlySet<LogicalId> {
  const hiddenLocals = tombstonedLocalIds(tombstoned);
  if (hiddenLocals.size === 0) return new Set();
  const out = new Set<LogicalId>();
  for (const [lid, heads] of headsByLogicalId(log)) {
    const live = heads.filter((h) => !h.deleted);
    if (live.length > 0 && live.every((h) => h.section !== undefined && hiddenLocals.has(h.section))) out.add(lid);
  }
  return out;
}
