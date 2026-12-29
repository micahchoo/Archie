// What the Review window asks about: each note and each section with competing versions, in one form, with the acts
// that settle it. No version goes without the author's own press, and the line with Undo takes the press back. The
// three choices are those of a merge editor (VS Code: accept current, accept incoming, accept both).
import { commentTextOf, tagsOf, type AnnotationRecord, type ClientId, type LogicalId, type Reading, type Section } from "@render/core";
import { cameFrom, versionKey } from "./came-from-file.js";
import { editorLabel, isName } from "./collab-attribution.js";
import { namesOnly } from "./passage-text.js";
import { newSectionId } from "./section-edits.js";
import { canReopen, headsOfId, keepSection, reopenSection, sectionConflicts, sideNow, type SectionConflict, type SectionSide } from "./section-versions.js";
import type { StructureSession } from "./structure-session.svelte.js";
import type { Act } from "./undo-line.svelte.js";
import { placesSince } from "./turned-places.js";
import type { UndoWire } from "./undo-wire.js";

export interface ReviewVersion {
  rev: string;
  /** "You", the name of the other person, or where the version comes from. */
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
  structure: Pick<StructureSession, "openLog" | "change">;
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
  const files = cameFrom();
  /** Whose the version is: yours, that of somebody with a name, one from a file, or only what was here before that file. */
  function originOf(id: string, all: readonly Stamped[]) {
    const fileOf = (v: Stamped) => files(versionKey(id, v)), one = all.some((v) => fileOf(v) !== undefined);
    return (v: Stamped) => {
      const file = fileOf(v), named = isName(String(v.lastEditor)), yours = named && String(v.lastEditor) === String(you) && file === undefined;
      const name = named && String(v.lastEditor) !== String(you) ? editorLabel(v.lastEditor, you) : undefined;
      return {
        yours, first: yours || (one && file === undefined),
        who: yours ? "You" : file !== undefined ? `${name ? `${name}, from` : "From"} the file “${file}”` : name ?? (one ? "Already in your library" : editorLabel(v.lastEditor, you)),
        kept: (kind: string) => yours ? `your version of the ${kind}` : name ? `${name}’s version of the ${kind}`
          : file !== undefined ? `the version of the ${kind} from the file` : one ? `the version of the ${kind} that was already in your library` : `one version of the ${kind}`,
      };
    };
  }
  type Origin = ReturnType<typeof originOf>;
  const ordered = <T extends Stamped>(all: readonly T[], from: Origin) => [...all].sort((a, b) => Number(from(b).first) - Number(from(a).first) || (a.modifiedAt < b.modifiedAt ? 1 : -1));
  const stamp = (v: Stamped & { deleted: boolean }, from: Origin) => ({ rev: v.rev, who: from(v).who, when: whenOf(v.modifiedAt), deleted: v.deleted });
  /** "Kept your version of the note." When all versions are from the same, that says nothing. */
  const saidKept = (kind: string, v: Stamped & { deleted: boolean }, all: readonly Stamped[], from: Origin) =>
    v.deleted ? `Deleted the ${kind}.` : !differs(all.map((x) => from(x).who)) ? `Kept one version of the ${kind}.` : `Kept ${from(v).kept(kind)}.`;
  const saidAll = (kind: string, n: number) => `Kept ${n === 2 ? "both" : `all ${n}`} versions. ${n === 2 ? "The other one is" : "The others are"} now ${n === 2 ? `a ${kind} of its own` : `${kind}s of their own`}.`;

  function noteCase(id: LogicalId): ReviewCase {
    const found = deps.wire.conflictHeads(id), from = originOf(id, found), heads = ordered<AnnotationRecord>(found, from), live = heads.filter((h) => !h.deleted);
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
      versions: heads.map((h) => ({ ...stamp(h, from), text: textOf(h), facts: facts(h) })),
      same: live.length === heads.length && !Object.values(isOther).some(Boolean) && !differs(live.map(textOf)),
      canKeepAll: live.length === heads.length && (differs(live.map(textOf)) || Object.values(isOther).some(Boolean)),
      keep: (rev) => offer(deps.wire.keepVersion(id, rev), saidKept("note", heads.find((h) => h.rev === rev)!, heads, from)),
      keepAll: () => offer(deps.wire.keepAllVersions(id, heads[0]!.rev), saidAll("note", heads.length)),
    };
  }

  function sectionCase({ id, versions, places }: SectionConflict): ReviewCase {
    const from = originOf(id, versions), heads = ordered(versions, from), live = heads.filter((h) => !h.deleted);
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
      const now = deps.structure.change(slug, (log) => keepSection(log, id, kept.rev, { lastEditor: deps.you() }));
      if (!now) return;
      const at = now.findIndex((s) => s.id === id);
      const added = [...copies].map(([copyId, v]): Section => ({
        id: copyId, title: v.title, objectId: v.objectId, ...(v.start !== undefined ? { start: v.start } : {}), ...(v.prose !== undefined ? { prose: v.prose } : {}),
      }));
      store.write([...now.slice(0, at + 1), ...added, ...now.slice(at + 1)]);
      const since = placesSince();
      deps.offerUndo({
        message: () => (canReopen(deps.structure.openLog(slug) ?? [], id, kept) ? said : null),
        undo: () => {
          // What was written in a copy goes back into the version that it came from.
          const others = copies.size === 0 ? heads.filter((h) => h !== kept).map(since.section) : [...copies].map(([copyId, then]) => {
            const v = since.section(then);
            const [copy, ...more] = headsOfId(deps.structure.openLog(slug) ?? [], copyId);
            return copy && more.length === 0 && !copy.deleted ? { ...sideNow(v, copy), order: v.order } : v;
          });
          const again = deps.structure.change(slug, (log) => reopenSection(log, id, since.section(kept), others));
          if (again) store.write(again.filter((s) => !copies.has(s.id)));
        },
      });
    }
    return {
      id, kind: "section",
      versions: heads.map((h) => ({ ...stamp(h, from), title: h.title, text: namesOnly(h.prose ?? ""), facts: facts(h) })),
      same: live.length === heads.length && !words && !isOther.item && !isOther.place,
      canKeepAll: live.length === heads.length && (words || isOther.item),
      keep: (rev) => { const kept = heads.find((h) => h.rev === rev)!; settle(kept, new Map(), saidKept("section", kept, heads, from)); },
      keepAll: () => settle(heads[0]!, new Map(heads.slice(1).map((h) => [newSectionId(), h])), saidAll("section", heads.length)),
    };
  }

  return [...deps.wire.conflicts().map(noteCase), ...sectionConflicts(deps.structure.openLog(deps.slug()) ?? []).map(sectionCase)];
}
