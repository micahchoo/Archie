// Body sanitization (CONTEXT named cut §151 — XSS). Note bodies may carry user-authored
// HTML/markdown; render them THROUGH this. DOMPurify with the html profile strips scripts,
// event-handler attributes, and javascript: URLs while keeping safe formatting. Donor:
// field-studio sanitizeSvg/sanitizeIIIFResource. In a browser it uses the ambient window;
// under Node isomorphic-dompurify supplies its own jsdom window. Framework-agnostic (no Svelte
// dependency) — the publish static-pages path documents this same pipeline, so it belongs in
// @render/core, not @render/svelte.

import DOMPurify from "isomorphic-dompurify";
import snarkdown from "snarkdown";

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

/**
 * Render a markdown body to SAFE HTML for display (note bodies are authored as markdown — e.g. the
 * imported Voynich annotations). snarkdown → sanitizeHtml so markdown content can never inject
 * script. Edit surfaces keep the raw markdown; only DISPLAY goes through this. Empty -> "".
 */
export function renderMarkdown(md: string): string {
  if (typeof md !== "string" || md.length === 0) return "";
  // snarkdown makes one line break of a blank line, so two paragraphs stood as two lines. The mark (a character that
  // no text has) says which breaks were blank lines; where a list, a heading or code took the blank line it goes.
  const marked = md.replace(/\r\n?/g, "\n").replace(/\n[ \t]*\n\s*(?![>*+-]\s|\d+\.\s|#{1,6}\s|```|\s)/g, "\n\n\u2029");
  return sanitizeHtml(snarkdown(marked).replace(/<br \/>\u2029/g, "<br /><br />").replaceAll("\u2029", ""));
}
