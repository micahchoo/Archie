// The links in the text of a note. The field is plain text, so it shows a link as `[name](archie:…)`. These say to the
// author what that is (NoteLinks.svelte), and put a link in or take it out without a word lost.
import { isHttpUrl, parseLinkRef, type Library } from "@render/core";
import type { CmdEntry } from "./cmdk-entry.js";
import { LINK } from "./passage-text.js";

export interface NoteLink { name: string; ref: string; from: number; to: number }

export const linksIn = (text: string): NoteLink[] =>
  [...text.matchAll(LINK)].filter((m) => !m[1]).map((m) => ({ name: m[2]!, ref: m[3]!, from: m.index, to: m.index + m[0].length }));

/** Put a link in the place of `from`–`to`, as a word of its own. */
export function withLink(text: string, from: number, to: number, link: string): { text: string; caret: number } {
  const before = text.slice(0, from), after = text.slice(to);
  const put = `${/[^\s([{“‘"'«]$/.test(before) ? " " : ""}${link}${/^[\s.,;:!?)\]}”’"'»]/.test(after) ? "" : " "}`;
  return { text: before + put + after, caret: before.length + put.length };
}

/** Take a link out. Its name goes too when Archie wrote it (`given`). Words of the author stay. */
export function withoutLink(text: string, link: NoteLink, given: string | undefined): string {
  const before = text.slice(0, link.from), after = text.slice(link.to);
  if (link.name !== given) return before + link.name + after;
  return /(^|\s)$/.test(before) ? before + after.replace(/^[ \t]/, "") : before + after;
}

export interface LinkPlace { name: string; what: string; where: string }
/** Where a link goes, by name. Null: nowhere, in what the author publishes. */
export function placeOfLink(ref: string, library: Library, entries: readonly CmdEntry[], openSlug: string): LinkPlace | null {
  if (isHttpUrl(ref)) return { name: new URL(ref).host, what: "Website", where: "" };
  const target = parseLinkRef(ref), exhibit = library.exhibits.find((e) => e.slug === target?.exhibitSlug);
  if (!target || !exhibit) return null;
  const where = exhibit.slug === openSlug ? "this exhibit" : exhibit.title;
  if (target.rangeId !== undefined) {
    const section = exhibit.sections?.find((s) => s.id === target.rangeId);
    return section ? { name: section.title, what: "Section", where } : null;
  }
  const id = target.noteLogicalId !== undefined ? `n:${exhibit.slug}:${target.noteLogicalId}` : target.objectId !== undefined ? `o:${exhibit.slug}:${target.objectId}` : `ex:${exhibit.slug}`;
  const entry = entries.find((e) => e.id === id);
  return entry ? { name: entry.label, what: entry.what, where: entry.kind === "exhibit" ? "" : where } : null;
}
/** The exhibits that the links of a text name. */
export const slugsOf = (links: readonly NoteLink[]): Set<string> => new Set(links.flatMap((l) => parseLinkRef(l.ref)?.exhibitSlug ?? []));
