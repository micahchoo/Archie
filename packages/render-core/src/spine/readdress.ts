// The one rule for what changes when an exhibit gets another address, or an item goes to another exhibit (ADR-0031).
// The change is made in every version, and it adds none.
import { remapArchieRefs, type LinkTarget } from "../link/link.js";
import type { LogicalId } from "../wadm/brand.js";
import type { AnnotationLog, AnnotationRecord, W3CBody } from "../wadm/types.js";

/** An exhibit that gets another address or, with `objectId`, one of its items that goes to the exhibit at `to`. */
export interface Move {
  from: { slug: string; objectId?: string };
  to: { slug: string };
}

/** The item that a note is on, for the links to that note. Only a move of an item needs it. */
export type ItemOfNote = (id: LogicalId) => string | undefined;

/** Where the thing at `slug` goes. All moves are made at once, so no move sees what another one did. A move of the
 *  item itself comes before a move of its exhibit. */
function newSlug(moves: readonly Move[], slug: string, objectId: string | undefined): string {
  const here = moves.filter((m) => m.from.slug === slug);
  const move = here.find((m) => m.from.objectId !== undefined && m.from.objectId === objectId) ?? here.find((m) => m.from.objectId === undefined);
  return move?.to.slug ?? slug;
}

/** `log` with the new addresses in the place of each note and in the links of its words. The same log when nothing changes.
 *  `base` is what comes before the address in a place. A place at another base stays. */
export function readdressLog(log: AnnotationLog, moves: readonly Move[], base: string, itemOfNote: ItemOfNote): AnnotationLog {
  const place = (iri: string): string => {
    const [, slug, item] = (iri.startsWith(base) && /^([^/]+)\/canvas\/([^/#]+)(?:#.*)?$/s.exec(iri.slice(base.length))) || [];
    if (slug === undefined) return iri;
    const to = newSlug(moves, slug, item);
    return to === slug ? iri : base + to + iri.slice(base.length + slug.length);
  };
  const words = (body: W3CBody): W3CBody => {
    if (!("value" in body) || typeof body.value !== "string") return body;
    const value = readdressText(body.value, moves, itemOfNote);
    return value === body.value ? body : { ...body, value };
  };
  let changed = false;
  const next = log.map((record): AnnotationRecord => {
    const { target, body } = record;
    const source = typeof target === "string" ? target : target.source, to = place(source);
    const bodies = Array.isArray(body) ? body.map(words) : body && words(body);
    const sameWords = Array.isArray(body) ? body.every((b, i) => b === (bodies as W3CBody[])[i]) : body === bodies;
    if (to === source && sameWords) return record;
    changed = true;
    return {
      ...record,
      ...(to === source ? {} : { target: typeof target === "string" ? to : { ...target, source: to } }),
      ...(sameWords ? {} : { body: bodies! }),
    };
  });
  return changed ? Object.freeze(next) : log;
}

/** `md` with the new addresses in its `archie:` links. A region or a time in a link stays. */
export function readdressText(md: string, moves: readonly Move[], itemOfNote: ItemOfNote): string {
  return remapArchieRefs(md, (link: LinkTarget) => {
    const item = link.objectId ?? (link.noteLogicalId && itemOfNote(link.noteLogicalId));
    const exhibitSlug = newSlug(moves, link.exhibitSlug, item);
    return exhibitSlug === link.exhibitSlug ? link : { ...link, exhibitSlug };
  });
}
