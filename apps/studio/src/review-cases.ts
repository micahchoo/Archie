// What the Review window asks about: each note and each section with competing versions, in one form, with the acts
// that settle it. No version goes without the author's own press, and the line with Undo takes the press back. The
// three choices are those of a merge editor (VS Code: accept current, accept incoming, accept both).
import { commentTextOf, tagsOf, type AnnotationRecord, type ClientId, type LogicalId, type Reading, type Section } from "@render/core";
import { editorLabel } from "./collab-attribution.js";
import { namesOnly } from "./passage-text.js";
import { newSectionId } from "./section-edits.js";
import { sideNow, type SectionConflict, type SectionSide } from "./section-versions.js";
import type { StructureSession } from "./structure-session.svelte.js";
import type { Act } from "./undo-line.svelte.js";
import type { UndoWire } from "./undo-wire.js";

export interface ReviewVersion {
  rev: string;
  /** "You", or the name of the other person. */
  who: string;
  /** Date and time in words. Empty when the version has none that can be read. */
  when: string;
  title?: string;
  text: string;
  /** Beside the text, only what is not the same in all versions. */
  facts: string[];
  deleted: boolean;
}
export interface ReviewCase {
  id: string;
  kind: "note" | "section";
  /** The author's own version first. */
  versions: ReviewVersion[];
  /** Nothing that a reader could see is different. */
  same: boolean;
  /** False when one version is a deletion, or when the second would be a copy. */
  canKeepAll: boolean;
  keep(rev: string): void;
  keepAll(): void;
}

export interface ReviewDeps {
  you: () => ClientId;
  wire: Pick<UndoWire, "conflicts" | "conflictHeads" | "keepVersion" | "keepAllVersions">;
  readings: () => readonly Reading[];
  structure: Pick<StructureSession, "conflicts" | "keepVersion" | "reopen" | "canReopen" | "headOf">;
  slug: () => string;
  /** Stores the sections of the exhibit that is open now. An Undo can come when another one is. */
  sections: () => { write: (sections: Section[]) => void };
  itemName: (objectId: string) => string | undefined;
  offerUndo: (act: Act) => void;
}

type Stamped = { rev: string; lastEditor: ClientId; modifiedAt: string };
const differs = (values: readonly unknown[]) => new Set(values.map((v) => JSON.stringify(v ?? null))).size > 1;

export function whenOf(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? "" : at.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function reviewCases(deps: ReviewDeps): ReviewCase[] {
  const you = deps.you();
  const byYou = (v: Stamped) => (String(v.lastEditor) === String(you) ? 0 : 1);
  const ordered = <T extends Stamped>(all: readonly T[]) => [...all].sort((a, b) => byYou(a) - byYou(b) || (a.modifiedAt < b.modifiedAt ? 1 : -1));
  const stamp = (v: Stamped & { deleted: boolean }) => ({ rev: v.rev, who: editorLabel(v.lastEditor, you), when: whenOf(v.modifiedAt), deleted: v.deleted });
  /** "Kept your version of the note." With one name on every version, the name says nothing. */
  const saidKept = (kind: string, v: Stamped & { deleted: boolean }, all: readonly Stamped[]) =>
    v.deleted ? `Deleted the ${kind}.`
    : !differs(all.map((x) => x.lastEditor)) ? `Kept one version of the ${kind}.`
    : byYou(v) === 0 ? `Kept your version of the ${kind}.` : `Kept ${editorLabel(v.lastEditor, you).replace(/^A /, "a ")}’s version of the ${kind}.`;
  const saidAll = (kind: string, n: number) => `Kept ${n === 2 ? "both" : `all ${n}`} versions. ${n === 2 ? "The other one is" : "The others are"} now ${n === 2 ? `a ${kind} of its own` : `${kind}s of their own`}.`;

  function noteCase(id: LogicalId): ReviewCase {
    const heads = ordered<AnnotationRecord>(deps.wire.conflictHeads(id)), live = heads.filter((h) => !h.deleted);
    const isOther = { tags: differs(live.map(tagsOf)), reading: differs(live.map((h) => h.reading)), mark: differs(live.map((h) => h.target)) };
    const facts = (h: AnnotationRecord) => h.deleted ? [] : [
      ...(isOther.tags ? [tagsOf(h).length > 0 ? `Tags: ${tagsOf(h).join(", ")}` : "No tags"] : []),
      ...(isOther.reading ? [h.reading ? `Reading: ${deps.readings().find((r) => r.id === h.reading)?.name ?? h.reading}` : "No reading"] : []),
      ...(isOther.mark && h !== live[0] && differs([h.target, live[0]!.target]) ? ["Its mark is in another place"] : []),
    ];
    const textOf = (h: AnnotationRecord) => namesOnly(commentTextOf(h) ?? "");
    const offer = (change: ReturnType<UndoWire["keepVersion"]>, said: string) =>
      deps.offerUndo({ message: () => (change.isLeft() ? said : null), undo: change.undo });
    return {
      id, kind: "note",
      versions: heads.map((h) => ({ ...stamp(h), text: textOf(h), facts: facts(h) })),
      same: live.length === heads.length && !Object.values(isOther).some(Boolean) && !differs(live.map(textOf)),
      canKeepAll: live.length === heads.length && (differs(live.map(textOf)) || Object.values(isOther).some(Boolean)),
      keep: (rev) => offer(deps.wire.keepVersion(id, rev), saidKept("note", heads.find((h) => h.rev === rev)!, heads)),
      keepAll: () => offer(deps.wire.keepAllVersions(id, heads[0]!.rev), saidAll("note", heads.length)),
    };
  }

  function sectionCase({ id, versions, places }: SectionConflict): ReviewCase {
    const heads = ordered(versions), live = heads.filter((h) => !h.deleted);
    const placeOf = (h: SectionSide) => places[versions.indexOf(h)]!;
    const isOther = { item: differs(live.map((h) => [h.objectId, h.start])), place: differs(live.map(placeOf)) };
    const words = differs(live.map((h) => [h.title, h.prose ?? ""]));
    const facts = (h: SectionSide) => h.deleted ? [] : [
      ...(isOther.item ? [`Shows ${h.start ? "a part of " : ""}${deps.itemName(h.objectId) ?? "an item that is removed"}`] : []),
      ...(isOther.place ? [`Place: section ${placeOf(h)}`] : []),
    ];
    const slug = deps.slug(), store = deps.sections();
    /** `copies`: the versions that became sections of their own, by the id that each got. */
    function settle(kept: SectionSide, copies: ReadonlyMap<string, SectionSide>, said: string) {
      const now = deps.structure.keepVersion(slug, id, kept.rev);
      if (!now) return;
      const at = now.findIndex((s) => s.id === id);
      const added = [...copies].map(([copyId, v]): Section => ({
        id: copyId, title: v.title, objectId: v.objectId, ...(v.start !== undefined ? { start: v.start } : {}), ...(v.prose !== undefined ? { prose: v.prose } : {}),
      }));
      store.write([...now.slice(0, at + 1), ...added, ...now.slice(at + 1)]);
      deps.offerUndo({
        message: () => (deps.structure.canReopen(slug, id, kept) ? said : null),
        undo: () => {
          // What was written in a copy goes back into the version that it came from.
          const others = copies.size === 0 ? heads.filter((h) => h !== kept) : [...copies].map(([copyId, v]) => {
            const copy = deps.structure.headOf(slug, copyId);
            return copy && !copy.deleted ? { ...sideNow(v, copy), order: v.order } : v;
          });
          const again = deps.structure.reopen(slug, id, kept, others);
          if (again) store.write(again.filter((s) => !copies.has(s.id)));
        },
      });
    }
    return {
      id, kind: "section",
      versions: heads.map((h) => ({ ...stamp(h), title: h.title, text: namesOnly(h.prose ?? ""), facts: facts(h) })),
      same: live.length === heads.length && !words && !isOther.item && !isOther.place,
      canKeepAll: live.length === heads.length && (words || isOther.item),
      keep: (rev) => { const kept = heads.find((h) => h.rev === rev)!; settle(kept, new Map(), saidKept("section", kept, heads)); },
      keepAll: () => settle(heads[0]!, new Map(heads.slice(1).map((h) => [newSectionId(), h])), saidAll("section", heads.length)),
    };
  }

  return [...deps.wire.conflicts().map(noteCase), ...deps.structure.conflicts(deps.slug()).map(sectionCase)];
}

/** "1 note and 2 sections need a look." */
export function reviewLine(cases: readonly Pick<ReviewCase, "kind">[]): string {
  const parts = (["note", "section"] as const).flatMap((kind) => {
    const n = cases.filter((c) => c.kind === kind).length;
    return n === 0 ? [] : [`${n} ${kind}${n === 1 ? "" : "s"}`];
  });
  return `${parts.join(" and ")} ${cases.length === 1 ? "needs" : "need"} a look.`;
}
