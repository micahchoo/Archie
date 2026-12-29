// The self-contained export's index.html (archie-linkability Q-3): one file that opens the library in
// any browser with no server, no hosted Archie, and no network.
//
// Everything is INLINE, and that is forced rather than chosen. A file:// page has an opaque origin, so
// `fetch()` of a sibling `.archie.zip` is refused ("blocked by CORS policy … only supported for
// protocol schemes: chrome, data, http, https" — measured in Chromium). The library therefore travels
// as a base64 payload in the document, not as a neighbouring file the page loads.
//
// The bundle is the IIFE build (packages/archie-viewer/dist-single), NOT the shipped ESM one, for the
// same reason at the script level: browsers refuse ES **module** scripts from file://.
import { escapeHtml, toBase64 } from "@render/core";

/**
 * Neutralize `</script` inside inlined JS.
 *
 * The HTML tokenizer ends a `<script>` element at the first `</script` in the raw text — it does NOT
 * understand JS string literals. Minified code that happens to contain that sequence in a string would
 * therefore truncate the document mid-bundle and produce a syntax error nowhere near the cause. `<\/`
 * is the standard escape: identical to `</` for the JS parser, invisible to the HTML tokenizer.
 */
function inlineSafe(js: string): string {
  return js.replace(/<\/script/gi, String.raw`<\/script`);
}

export interface SingleFileExportInput {
  /** The IIFE viewer bundle's source text (packages/archie-viewer/dist-single). */
  bundle: string;
  /** The reader's `@font-face` rules, with the fonts inside them. */
  fonts: string;
  /** The library as `.archie.zip` bytes — the portable format the element's openFile already reads. */
  libraryBytes: Uint8Array;
  /** Document title. The library's own title; falls back to a neutral one. */
  title?: string;
}

/** A browser reads one long `<script>` more slowly the longer it is, and shows nothing meanwhile. So the library is in
 *  parts. A multiple of 3 bytes gives base64 without padding, so each part is whole. */
const PART_BYTES = 3 * 1024 * 1024;
function libraryParts(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let at = 0; at < bytes.length; at += PART_BYTES) {
    parts.push(`<script class="archie-library" type="application/vnd.archie.library+base64">${toBase64(bytes.subarray(at, at + PART_BYTES))}</script>`);
  }
  return parts.join("\n");
}

/**
 * Build the whole export as one HTML string.
 *
 * The order matters. First a small script that says "Opening the library…": the browser runs it while the rest of the file
 * still comes. Then the library, in `<script>`s of a non-JS `type`, so the browser stores their text and does not run it.
 * Then the bundle, and last the script that opens the library. A file that a download cut off lacks that last script, and
 * by then the first one can tell. Base64 contains no `<`, so the library needs no escaping: only the bundle and the
 * title do.
 */
export function buildSingleFileHtml({ bundle, fonts, libraryBytes, title }: SingleFileExportInput): string {
  const docTitle = escapeHtml(title?.trim() || "Archie library");
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${docTitle}</title>
<style>
  ${fonts}
  html, body { margin: 0; height: 100%; background: #fbfaf6; }
  archie-viewer { display: block; height: 100vh; height: 100dvh; }
  .opening { position: fixed; inset: 40% 1rem auto; margin: 0; text-align: center; font: 16px/1.5 system-ui, sans-serif; color: #17261b; }
  .boot-error { font: 16px/1.5 system-ui, sans-serif; color: #ae3f2c; padding: 2rem; }
</style>
<body>
<script>
(function () {
  var line = document.createElement("p");
  line.className = "opening";
  line.setAttribute("role", "status");
  line.textContent = "Opening the library…";
  document.body.appendChild(line);
  document.addEventListener("DOMContentLoaded", function () {
    if (!window.archieStarted) line.textContent = "This file is not complete. Get it again from where it came from.";
  });
})();
</script>
${libraryParts(libraryBytes)}
<script>${inlineSafe(bundle)}</script>
<script>
(function () {
  window.archieStarted = true;
  // Made here and not in the page above: a reader with no library asks the visitor for a file.
  var el = document.createElement("archie-viewer");
  el.setAttribute("offline", "");
  el.setAttribute("whole-page", ""); // so the file opens the place after its "#", and Back works
  var opened = function () { document.querySelector(".opening").remove(); };
  try {
    var parts = [].map.call(document.querySelectorAll(".archie-library"), function (part) {
      var bin = atob(part.textContent), u8 = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      part.remove(); // the text is larger than the library itself
      return u8;
    });
    document.body.appendChild(el);
    el.openFile(new Blob(parts)).then(opened, opened);
  } catch (e) {
    // A boot failure here is silent otherwise — the element would sit on its drop zone as though the
    // reader simply had not been given anything, which reads as "empty library", not "broken file".
    var p = document.createElement("p");
    p.className = "boot-error";
    p.textContent = "This archive couldn't be opened: " + (e && e.message ? e.message : String(e));
    opened();
    document.body.appendChild(p);
    document.body.appendChild(el);
  }
})();
</script>
</body>
</html>
`;
}
