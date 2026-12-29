// The links in the text of a note. The field is plain text, so it shows a link as `[name](archie:…)`. These say to the
// author what that is (NoteLinks.svelte), and put a link in or take it out without a word lost.
import { isHttpUrl, parseLinkRef, type Library } from "@render/core";
import type { CmdEntry } from "./cmdk-entry.js";
import { LINK, citedWords, linkOn } from "./passage-text.js";

export interface NoteLink { name: string; ref: string; from: number; to: number }

export const linksIn = (text: string): NoteLink[] =>
  [...text.matchAll(LINK)].filter((m) => !m[1]).map((m) => ({ name: m[2]!, ref: m[3]!, from: m.index, to: m.index + m[0].length }));

/** Put a link in at `from`–`to`. Selected words become the words of the link, and a link that they touch gets the new
 *  place. With no words, or with more lines than one, it is a word of its own after them, with the name it came with. */
export function withLink(text: string, from: number, to: number, link: string): { text: string; caret: number } {
  const selected = text.slice(from, to);
  if (selected.trim()) {
    from += selected.length - selected.trimStart().length;
    to -= selected.length - selected.trimEnd().length;
    if (from === 0 || text[from - 1] === "\n") from += /^(#{1,6}|[-*+>]|\d+\.)\s+(?=\S)/.exec(text.slice(from, to))?.[0].length ?? 0; // the sign stays in front
    for (const old of linksIn(text)) if (old.from < to && old.to > from) { from = Math.min(from, old.from); to = Math.max(to, old.to); }
  }
  const words = citedWords(text.slice(from, to));
  if (words) link = linkOn(words, link);
  else from = to;
  const before = text.slice(0, from), after = text.slice(to);
  const put = words ? link : `${/[^\s([{“‘"'«]$/.test(before) ? " " : ""}${link}${/^[\s.,;:!?)\]}”’"'»]/.test(after) ? "" : " "}`;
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
/** The exhibits that these links name. */
export const slugsOf = (refs: readonly string[]): Set<string> => new Set(refs.flatMap((ref) => parseLinkRef(ref)?.exhibitSlug ?? []));
