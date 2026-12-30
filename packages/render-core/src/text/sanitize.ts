// Body sanitization (CONTEXT named cut §151 — XSS). Note bodies may carry user-authored
// HTML/markdown; render them THROUGH this. DOMPurify with the html profile strips scripts,
// event-handler attributes, and javascript: URLs while keeping safe formatting. Donor:
// field-studio sanitizeSvg/sanitizeIIIFResource. In a browser it uses the ambient window;
// under Node isomorphic-dompurify supplies its own jsdom window. Framework-agnostic (no Svelte
// dependency) — the publish static-pages path documents this same pipeline, so it belongs in
// @render/core, not @render/svelte.

import DOMPurify from "isomorphic-dompurify";
import snarkdown from "snarkdown";
import { pairOf } from "./strip-markdown.js";

// "No dead anchors" invariant: when sanitization strips an <a>'s href (a disallowed scheme — a stray
// internal `archie:` cite that escaped the publish rewrite, or a javascript: URL), UNWRAP the anchor to
// its text rather than leave a link-colored element that goes nowhere. Mirrors link.ts's "broken refs
// degrade to plain text, never a dead href". Registered once at module load; runs on every sanitizeHtml
// (hence renderMarkdown) call. replaceWith(string) yields a text node — no document handle needed.
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A" && !node.getAttribute("href")) node.replaceWith(node.textContent ?? "");
});

/** Sanitize an HTML body value for safe rendering. Empty/non-string -> "". */
export function sanitizeHtml(dirty: string): string {
  if (typeof dirty !== "string" || dirty.length === 0) return "";
  // A style can cover the reader (`position: fixed`), and load from a server also where the page is offline. A
  // `<style>` in the app is one for the whole page.
  return DOMPurify.sanitize(dirty, { USE_PROFILES: { html: true }, FORBID_TAGS: ["style"], FORBID_ATTR: ["style"] });
}

const BLOCK_TAG = String.raw`</?(?:p|div|h[1-6]|ul|ol|li|dl|dt|dd|table|caption|thead|tbody|tfoot|tr|td|th|blockquote|pre|hr|section|article|figure|figcaption|details|summary|br)\b[^>]*>`;
const LINE_END = new RegExp(`(${BLOCK_TAG}[ \\t]*)?\\n(?=[ \\t]*(${BLOCK_TAG})?)`, "gi");

/** A line ends where the author ended it: in a letter, a poem or a list of names that is all there is to see, and it is
 *  what the field shows while the author writes. GitHub's comments do the same. Beside a block the block is the break. */
function keepLineEnds(html: string): string {
  return html.split(/(<pre[\s\S]*?<\/pre>)/).map((part, i) => (i % 2 ? part
    : part.replace(LINE_END, (end, before?: string, after?: string) => (before || after ? end : "<br />")))).join("");
}

// Code, a tag, where a link goes, and a bare address (without what ends its sentence): no underscore in them marks words.
const NOT_WORDS = /```[^]*?```|`[^`]+`|<\/?[a-z][^>]*>|\]\([^)]*\)|^\[.+?\]:.*$|(?:https?:\/\/|www\.)[^\s<>)\]]*[^\s<>)\]_*.,;:!?"']/gim;
const [KEPT, PAIR] = ["\uFDD0", "\uFDD1"]; // two characters that no text has

/** snarkdown takes each underscore as a mark, so "scan_0042_final" lost two. It gets only those that are one
 *  (`pairOf`); the others come back after it. */
const hideUnderscores = (md: string): string => md
  .replace(NOT_WORDS, (part) => part.replaceAll("_", KEPT))
  .replace(pairOf("___"), `**${PAIR}$1${PAIR}**`).replace(pairOf("__"), `${PAIR}${PAIR}$1${PAIR}${PAIR}`).replace(pairOf("_"), `${PAIR}$1${PAIR}`)
  .replaceAll("_", KEPT).replaceAll(PAIR, "_");

const FENCES = /(^```[^]*?^```[ \t]*$)/m;
/** A point that has only empty lines between it and the next one of its kind. A line of stars or dashes is a rule. */
const POINT_THEN_GAP = /^((?:\d+\.|([*+-])(?![ \t]*\2[ \t]*\2))[ \t].*)\n(?:[ \t]*\n)+(?=(?:\d+\.|([*+-])(?![ \t]*\3[ \t]*\3))[ \t])/gm;
const NUMBER = "\uFDD2"; // round the number that a list begins with; no text has this character

/** CommonMark 5.3: "The list items may be separated by any number of blank lines", and a list begins with the number of
 *  its first item. snarkdown ends a list at an empty line and begins each with 1, so the story, where Enter makes an
 *  empty line, showed 1, 1, 1. The points stay close, as in a list without empty lines. */
const joinLists = (md: string): string => md.split(FENCES).map((part, i) => (i % 2 ? part : part
  .replace(POINT_THEN_GAP, (all, point: string, mark: string | undefined, next: string | undefined) => (mark === next ? `${point}\n` : all))
  .replace(/^(\d+)\.([ \t]+)(?=\S)/gm, (all, n: string) => (Number(n) === 1 ? all : `${all}${NUMBER}${n}${NUMBER}`)))).join("");
const setStarts = (html: string): string =>
  html.replace(/<ol><li>\uFDD2(\d+)\uFDD2/g, '<ol start="$1"><li>').replace(/\uFDD2\d+\uFDD2/g, "");

/**
 * Render a markdown body to SAFE HTML for display (note bodies are authored as markdown — e.g. the
 * imported Voynich annotations). snarkdown → sanitizeHtml so markdown content can never inject
 * script. Edit surfaces keep the raw markdown; only DISPLAY goes through this. Empty -> "".
 */
export function renderMarkdown(md: string): string {
  if (typeof md !== "string" || md.length === 0) return "";
  // snarkdown makes one line break of a blank line, so two paragraphs stood as two lines. The mark (a character that
  // no text has) says which breaks were blank lines; where a list, a heading or code took the blank line it goes.
  const marked = joinLists(md.replace(/\r\n?/g, "\n")).replace(/\n[ \t]*\n\s*(?![>*+-]\s|\d+\.\s|#{1,6}\s|```|\s)/g, "\n\n\u2029");
  const html = setStarts(snarkdown(hideUnderscores(marked))).replaceAll(KEPT, "_").replace(/<br \/>\u2029/g, "<br /><br />").replaceAll("\u2029", "");
  // A text that brings its own paragraphs is HTML, in which a line end is only a space.
  return sanitizeHtml(/<\/(p|div|li|table)>/i.test(md) ? html : keepLineEnds(html));
}
