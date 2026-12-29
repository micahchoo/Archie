// Minting the viewer links Studio hands out (Archie-4f7c).
//
// `?src=` must live INSIDE the hash (grammar: render-core url/route.ts, ADR-0009). The viewer calls
// parseRoute(location.hash) and never reads location.search, so a real query param is dropped silently
// and the link opens the bare Gallery. Kept as a pure module, out of Publish.svelte, so
// share-link.test.ts can round-trip a minted link through the real parseRoute.

import { isHttpUrl } from "@render/core";

/**
 * The canonical viewer link for a hosted `.archie.zip`.
 *
 * Returns "" for empty/unusable input (junk input must yield no link) —
 * callers branch on the empty string to hide the share affordances entirely.
 *
 * @param canonicalViewer e.g. "https://micahchoo.github.io/Archie/viewer/" (origin + viewerPath)
 * @param zipUrl the hosted archive URL the user pasted
 */
export function viewerShareLink(canonicalViewer: string, zipUrl: string): string {
  const u = zipUrl.trim();
  // Only http(s) — a `javascript:` or `data:` string must never be composed into a link we hand
  // the user to paste elsewhere.
  if (!isHttpUrl(u)) return "";
  // `#/?src=…` — the hash-query grammar route.ts parses. The `/` before `?` is the empty path that
  // means "the Gallery", exactly as `parseRoute("#/?src=x")` reads it; it is not decoration, it
  // keeps the form identical to every other route so a deep-linked variant is a pure suffix change.
  return `${canonicalViewer}#/?src=${encodeURIComponent(u)}`;
}

/** The iframe embed for a share link. Empty in, empty out — same contract as viewerShareLink. */
export function viewerEmbedSnippet(shareLink: string): string {
  if (shareLink === "") return "";
  return `<iframe src="${shareLink}" width="100%" height="600" style="border:0" allowfullscreen loading="lazy" referrerpolicy="no-referrer" title="Archie exhibit"></iframe>`;
}

/** What the Content-Security-Policy of a page must have for `<archie-viewer>`. The files of a library reach the page as
 *  `blob:`. Empty in, empty out. An item that stays on another server needs that server too: Studio cannot name it here. */
export function embedPolicy(zipUrl: string, runtime: string): string {
  const u = zipUrl.trim();
  if (!isHttpUrl(u)) return "";
  return `script-src ${new URL(runtime).origin}; connect-src ${new URL(u).origin}; img-src blob:; media-src blob:`;
}
