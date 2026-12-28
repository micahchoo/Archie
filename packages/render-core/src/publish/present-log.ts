// The notes of a copy for the public (ADR-0028): what a visitor can see now, and nothing else.
//
// Studio's log holds every wording that a note ever had, and every note that was deleted. A copy that leaves the
// author's hands for good must not. So a public copy gets one version of each living note, and nothing in it says
// what came before.

import type { AnnotationLog, AnnotationRecord, W3CAnnotation } from "../wadm/types.js";
import { ARCHIE_LAST_EDITOR, ARCHIE_LOGICAL_ID, ARCHIE_REV, ARCHIE_VERSION } from "../wadm/types.js";
import { mintRevId, type LogicalId } from "../wadm/brand.js";
import type { CarryDisposition } from "../model/carry.js";
import type { IIIFManifest } from "../iiif/presentation.js";
import { projectHeads } from "../spine/heads.js";
import { hiddenNoteIds } from "../spine/visibility.js";
import { projectSections, type SectionLog } from "../spine/structure.js";
import { recordFromHistoryAnnotation } from "../spine/deserialize.js";

const _presentCarry = {
  logicalId: "carry",
  rev: "carry", // it names this version only, and lets the author's own copy know it again
  version: "carry", // the address of a citation holds it, and must not change
  parent: { drop: "it names an older version, which is not in the copy" },
  mergeParents: { drop: "they name older versions, which are not in the copy" },
  modifiedAt: "carry",
  lastEditor: "carry", // who wrote what is shown
  deleted: "carry",
  body: "carry",
  target: "carry",
  motivation: "carry",
  reading: "carry",
  section: "carry",
  emphasis: "carry",
  wholeObject: "carry",
  geo: "carry",
} satisfies Record<keyof AnnotationRecord, CarryDisposition>;
void _presentCarry; // zero-runtime: a new field of a record needs a decision here

/**
 * The present version of each note that the exhibit shows. Two versions of one note stay when nobody has chosen
 * between them yet, because the site shows both. Left out: a deleted note, a note that went away with its section
 * (`sections`), and a note that `isShown` refuses, because the item that it is on is not there any more.
 */
export function presentLog(log: AnnotationLog, sections: SectionLog | null, isShown: (note: AnnotationRecord) => boolean): AnnotationLog {
  const hidden: ReadonlySet<LogicalId> = sections && sections.length > 0 ? hiddenNoteIds(log, projectSections(sections, new Set()).tombstoned) : new Set();
  return projectHeads(log).filter((note) => !hidden.has(note.logicalId) && isShown(note)).map((note) => {
    const { mergeParents: _older, ...rest } = note;
    return { ...rest, parent: null };
  });
}

/**
 * The notes of a published exhibit that has no history files: one version each, from its pages. The pages lack what
 * only the history holds, so each note gets a new revision id, and a link in its text is the public address.
 */
export function logFromPages(manifest: IIIFManifest): AnnotationLog {
  const notes = manifest.items.flatMap((canvas) => (canvas.annotations ?? []).flatMap((page) => page.items ?? []));
  return notes.flatMap((note: W3CAnnotation) => {
    const { id, creator } = note as { id?: string; creator?: { name?: unknown } };
    const cited = /([^/]+)\/v(\d+)(?:~[^/]*)?$/.exec(id ?? "");
    const record = recordFromHistoryAnnotation({
      [ARCHIE_LOGICAL_ID]: cited?.[1],
      ...note,
      [ARCHIE_REV]: mintRevId(),
      [ARCHIE_VERSION]: Number(cited?.[2] ?? 1),
      [ARCHIE_LAST_EDITOR]: typeof creator?.name === "string" ? creator.name : "anonymous",
    } as unknown as W3CAnnotation);
    return record ?? [];
  });
}
