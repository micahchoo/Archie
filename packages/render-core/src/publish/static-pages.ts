// Static pages — the self-describing published artifact (ADR-0014 / archie-linkability Q-2).
// Pure string builders (site.ts does the IO): a library landing page, a per-exhibit page carrying
// the FULL heads projection's note texts with per-note anchors (`note-<logicalId>` — the DURABLE
// REF; frozen grammar, see static-pages.test.ts), and sitemap.txt. This is an archival/citation
// surface, NOT a second exhibit UI — zero JavaScript, tiny inline style, links out to the
// interactive Viewer when `viewerBase` is known. Bodies render through the injected `renderBody`
// (Studio passes the SAME snarkdown+DOMPurify pipeline the live Viewer uses — P-1 Q3's no-drift
// invariant); the default renderer ESCAPES everything (the safe floor for non-DOM contexts).

import { TREE_VIEWER_PAGE } from "./tree-viewer-page.js";
import type { Library, Exhibit, MediaType, RightsFields } from "../model/model.js";
import type { AnnotationRecord } from "../wadm/types.js";
import { cslItemFor, citationText, apaText, bibtexText, type CslItem } from "../cite/citation.js";
import { recordToAnnotation } from "../spine/serialize.js";
import { targetSource } from "../spine/serialize.js";
import { isHttpUrl } from "../url/http-url.js";
import { commentOfAnnotation, tagsOfAnnotation } from "../query/published.js";
import { formatClock } from "../av/time.js";
import { mediaFragmentOfAnnotation } from "../geometry/mediafragment.js";
import { metadataRows } from "../model/metadata-display.js";
import { canvasIdFor } from "../iiif/canvasid.js";
import { sectionName } from "../iiif/manifest.js";
import { licenseLabel } from "../iiif/rights.js";
import { routeToHash } from "../url/route.js";
import { escapeHtml as esc } from "../text/escape.js";

export interface StaticPageOptions {
  baseUrl: string;
  /** The interactive Viewer's base URL (the canonical instance). Absent = no outbound links. */
  viewerBase?: string;
  /** `viewerBase` is the reader that this tree carries, so it surely shows this library. It is then the first and
   *  largest link of each page, and the text pages are the second one. */
  ownReader?: true;
  /** Markdown → SAFE html. Default escapes everything (entity-encoded, paragraph breaks only). */
  renderBody?: (md: string) => string;
  /** The year in which the site was published: in the citation and in JSON-LD. Only the year, because a day would
   *  make each page of the site a new one at each publish. Absent: the pages say none. */
  publishedYear?: string;
  /**
   * A note's BIOGRAPHY: logicalId → every deduped record for it, oldest first (Archie-a1d4). Exactly
   * what `recordsByLogicalId` returns and what the JSON history sidecar is built from — one grouping,
   * so the rendered version numbers cannot drift from the citation ids.
   *
   * Absent = no version block, and the page is byte-identical to before. That matters: a publish
   * without a log, and every pre-existing caller, must keep their current output.
   */
  history?: ReadonlyMap<string, readonly AnnotationRecord[]>;
}

/** The SEO head projection a page carries (Q-8): Open Graph + Twitter card + a canonical link + one
 *  schema.org JSON-LD object. URLs are ABSOLUTE (built from the publish baseUrl). */
export interface PageMeta {
  title: string;
  description?: string;
  /** ABSOLUTE og:image URL. OMITTED when the tree carries no image to point at — advertising a card
   *  that was never written is worse than carrying no card (Archie-5a15: both static pages named
   *  `og-card.png`, nothing in the repo ever wrote one, and it 404'd on the live site). */
  ogImage?: string;
  /** ABSOLUTE canonical URL of this page. */
  canonical: string;
  /** og:type — "article" for an exhibit, "website" for the library landing. */
  ogType: "article" | "website";
  /** The schema.org object serialized into `<script type="application/ld+json">`. */
  jsonLd: Record<string, unknown>;
  /** The CSL item this page is citable as (Archie-321c) — projected to `citation_*` + `DC.*` tags,
   *  which is what Zotero's and Google Scholar's translators actually read. Absent = no tags. */
  csl?: CslItem;
}

/**
 * The machine-citable head block (Archie-321c): Google Scholar's `citation_*` names plus the
 * Dublin Core `DC.*` set. These are what a reference manager's page translator reads — Zotero's
 * generic translator looks for exactly these, and finds neither OpenGraph nor schema.org JSON-LD
 * sufficient for an item type + author + date.
 *
 * VALIDATE-AND-OMIT, per the decision: every tag is emitted only when its source field exists. In
 * particular an unknown author degrades to OMITTED, never to "Anonymous" — a fabricated author is a
 * false attribution carried into somebody's bibliography, which is worse than an incomplete record
 * the citing scholar can see is incomplete.
 */
function citationTags(item: CslItem | undefined): string[] {
  if (!item) return [];
  const tag = (name: string, content: string): string => `<meta name="${esc(name)}" content="${esc(content)}">`;
  const out: string[] = [tag("citation_title", item.title), tag("DC.title", item.title)];
  for (const a of item.author ?? []) {
    const full = a.given ? `${a.family}, ${a.given}` : a.family;
    out.push(tag("citation_author", full), tag("DC.creator", full));
  }
  const year = item.issued?.["date-parts"]?.[0]?.[0];
  if (year !== undefined) out.push(tag("citation_publication_date", String(year)), tag("DC.date", String(year)));
  if (item.publisher) out.push(tag("citation_publisher", item.publisher), tag("DC.publisher", item.publisher));
  if (item["container-title"]) out.push(tag("citation_inbook_title", item["container-title"]));
  if (item.URL) out.push(tag("citation_public_url", item.URL), tag("DC.identifier", item.URL));
  if (item.rights) out.push(tag("DC.rights", item.rights));
  return out;
}

const abs = (u: string | undefined): string | undefined => (isHttpUrl(u) ? u : undefined);

/** og:image for an exhibit: the cover if absolute, else the first object's absolute source, else NONE.
 *
 *  There is deliberately no fallback. The old one named `${baseUrl}og-card.png`, which no code path in
 *  this repo has ever written (Archie-5a15) — so every card-less exhibit advertised a 404 to every
 *  crawler and social unfurler that asked. Callers must be handed the PUBLISHED object projection for
 *  this to resolve: a working `/assets/…` path is not absolute and falls through to undefined. */
function ogImageForExhibit(exhibit: Exhibit): string | undefined {
  return abs(exhibit.cover) ?? abs(exhibit.objects[0]?.source);
}

/** og:image for the library landing: the first listed exhibit that offers one. Same no-fallback rule. */
function ogImageForLibrary(library: Library): string | undefined {
  for (const e of library.exhibits) {
    const img = ogImageForExhibit(e);
    if (img) return img;
  }
  return undefined;
}

/** Plain text with the line ends that the author gave it. */
const lines = (text: string): string => esc(text).replace(/\r?\n/g, "<br>");

/** The escape-only body renderer: entity-encode, keep paragraph structure. The XSS floor. */
export const escapeBody = (md: string): string =>
  `<p>${esc(md).replace(/\r?\n\r?\n+/g, "</p>\n<p>").replace(/\r?\n/g, "<br>")}</p>`;

// One shared, deliberately minimal chrome: readable column, no script, the visitor's own font. The colours are those of
// tokens.css. Each one is above 4.5:1 on the ground (#FBFAF6) and on the tint of a note (#F1F2EC), the darker of the two;
// `node scripts/a11y-check.mjs` is the gate.
const STYLE = `body{max-width:42rem;margin:2rem auto;padding:0 1rem;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.55;color:#17261B;background:#FBFAF6}h1,h2{line-height:1.2}article{margin:1.5rem 0;padding:0.75rem 1rem;border-left:3px solid #2D754C;background:#F1F2EC}article .reading{font-size:0.875rem;color:#7A5A1E}article .tags,footer,.credit{color:#4B574E;font-size:0.9rem}a{color:#2D754C}dl.meta{margin:0.75rem 0;font-size:0.9rem}dl.meta dt{font-size:0.8125rem;color:#4B574E}dl.meta dd{margin:0 0 0.5rem}.open{font-size:1.5rem;margin:1.25rem 0}.open a{display:inline-block;padding:0.6rem 1.25rem;border-radius:6px;background:#2D754C;color:#FBFAF6;text-decoration:none}.text{font-size:0.875rem}details.versions{margin-top:0.5rem;font-size:0.85rem;color:#4B574E}details.versions summary{cursor:pointer}details.versions ol{margin:0.35rem 0 0;padding-left:1.25rem}details.cite{margin:1.5rem 0;font-size:0.9rem}details.cite summary{cursor:pointer}details.cite pre{white-space:pre-wrap;word-break:break-word;margin:0}`;

/** The SEO head tags (Q-8): Open Graph + Twitter card + canonical + JSON-LD. Rendered only when a
 *  page supplies `meta`; the bare shell (no meta) keeps the minimal charset/viewport/title head. */
function metaTags(meta: PageMeta): string {
  const lines = [
    ...(meta.description ? [`<meta name="description" content="${esc(meta.description)}">`] : []),
    `<link rel="canonical" href="${esc(meta.canonical)}">`,
    `<meta property="og:type" content="${meta.ogType}">`,
    `<meta property="og:title" content="${esc(meta.title)}">`,
    ...(meta.description ? [`<meta property="og:description" content="${esc(meta.description)}">`] : []),
    `<meta property="og:url" content="${esc(meta.canonical)}">`,
    ...(meta.ogImage ? [`<meta property="og:image" content="${esc(meta.ogImage)}">`] : []),
    // `summary_large_image` REQUIRES an image; without one Twitter/X renders nothing at all, so the
    // card type degrades with the image rather than advertising a large card over a blank.
    `<meta name="twitter:card" content="${meta.ogImage ? "summary_large_image" : "summary"}">`,
    `<meta name="twitter:title" content="${esc(meta.title)}">`,
    ...(meta.description ? [`<meta name="twitter:description" content="${esc(meta.description)}">`] : []),
    ...(meta.ogImage ? [`<meta name="twitter:image" content="${esc(meta.ogImage)}">`] : []),
    ...citationTags(meta.csl),
    // JSON.stringify already escapes the JSON; guard the one HTML-significant sequence that can break
    // out of a <script> element (`</` → `<\/`).
    `<script type="application/ld+json">${JSON.stringify(meta.jsonLd).replace(/<\//g, "<\\/")}</script>`,
  ];
  return lines.join("\n");
}

/**
 * One level's rights block: the MUST-display credit, the licence as VISIBLE linked text, and the
 * descriptive metadata as a finding-aid `<dl>`. Used at all three levels (library · exhibit · object),
 * so the archival page shows the same ladder the embed does.
 *
 * WHY (V103/V104, Archie-a5b1): a surface that strips a required statement is legal exposure, not a
 * missing feature, so this zero-JS page prints credit and licence as text and not only in JSON-LD.
 *
 * ALREADY-RESOLVED VALUES ONLY, like every other surface: the opt-in cascade collapses at publish, so
 * each level prints its OWN fields and nothing is inherited here. That is what makes the three blocks
 * on one page a readable ladder rather than three copies of the same sentence.
 *
 * NO DISCLOSURE. The embed hides the licence and the metadata rows behind an ⓘ; this page
 * ships zero JavaScript and is read by crawlers and by people with the page saved to disk, so
 * everything is in the document. Prior art for visible licence prose on a static scholarly page:
 * quire's `packages/11ty/_includes/components/copyright/licensing.js:24-27` renders
 * `This work is licensed under a <a rel="license" href=…>NAME</a>.` — the `rel="license"` link
 * relation is taken from there.
 */
function rightsHtml(fields: RightsFields | undefined): string {
  const parts: string[] = [];
  const rs = fields?.requiredStatement;
  if (rs) parts.push(`<p class="credit">${esc(rs.label)}: ${esc(rs.value)}</p>`);
  // `licenseLabel` returns the URI itself for a URI outside the approved list — forward-compatible, and
  // still better to a reader than nothing. A library can hold any text here, so only a web address is a link.
  const uri = fields?.rights;
  const licence = licenseLabel(uri);
  if (uri && licence) {
    parts.push(`<p class="credit">License: ${isHttpUrl(uri) ? `<a rel="license" href="${esc(uri.trim())}">${esc(licence)}</a>` : esc(licence)}</p>`);
  }
  // The SAME `metadataRows` projection the Viewer panel and the embed use — excluded properties, blank
  // values, credit echoes and repeat merging all resolve identically, so the three surfaces cannot
  // disagree about what this level says. Repeats join with "; " (MetadataList's delimiter): two values
  // run together read as one.
  const rows = metadataRows(fields);
  if (rows.length > 0) {
    parts.push(
      `<dl class="meta">${rows
        .map((r) => `<dt>${esc(r.label)}</dt><dd>${r.values.map((v) => esc(v.text)).join("; ")}</dd>`)
        .join("")}</dl>`,
    );
  }
  return parts.join("\n");
}

export const PUBLISHED_WITH = "Published with Archie";
const TEXT_PAGE_FOOTER = `${PUBLISHED_WITH} — this page is the exhibit&#8217;s archival text; annotations and deep zoom live in the interactive viewer.`;

function pageShell(title: string, body: string, meta?: PageMeta, footer = TEXT_PAGE_FOOTER): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${meta ? metaTags(meta) + "\n" : ""}<style>${STYLE}</style>
</head>
<body>
${body}
<footer>${footer}</footer>
</body>
</html>
`;
}

// ---------------------------------------------------------------------------------------------
// SELF-REPLICATING PUBLISH (Archie-e09d) — the tree carries its own viewer.
//
// A published tree links out to a canonical hosted Viewer (`viewerBase`). That makes the artifact
// depend on an origin it does not control: move the tree, take the instance down, or read it from a
// mirror, and the interactive half is gone. When the publish step is handed the embed bundle
// (`PublishOptions.getViewerBundle`), the tree instead ships `_viewer/` + this shell, and every
// page's viewer link becomes TREE-RELATIVE.
//
// Tree-relative rather than absolute, deliberately: the published tree is relative-first (the
// publish-base work, Archie-d6ad), so `viewer.html` must resolve from whatever base the tree is
// actually served under — a user directory, a project subpath, a renamed folder, a mirror.
// ---------------------------------------------------------------------------------------------

/** The directory the embed bundle's files are written into, at the tree ROOT. Underscore-prefixed so
 *  it cannot collide with an exhibit slug. GitHub Pages runs Jekyll by default and Jekyll SKIPS
 *  underscore-prefixed directories — which is exactly why `.nojekyll` is written beside it
 *  (site.ts). Renaming this without keeping that file would make the bundle 404 on Pages only. */
export const TREE_VIEWER_DIR = "_viewer";
/** The bundle entry inside {@link TREE_VIEWER_DIR}. Its sibling chunks resolve relative to it. */
export const TREE_VIEWER_ENTRY = "archie-viewer.js";

/** Where a page `depth` directories below the tree root finds {@link TREE_VIEWER_PAGE}.
 *  0 = the library landing, 1 = an exhibit page. */
export function treeViewerBase(depth: number): string {
  return `${"../".repeat(depth)}${TREE_VIEWER_PAGE}`;
}

/** Every script of the reader begins with this. So a publish can tell a script that an earlier one wrote from a file
 *  that the author put there. packages/archie-viewer/build.mjs writes it. */
export const TREE_VIEWER_MARK = "/*! Archie reader */";

/** The one font that every first screen shows: the interface's. The others come when a page has text in them. */
const FIRST_FONT = "source-sans-3-latin-wght-normal.woff2";

/** The scripts of the reader that a place needs beside the entry. A browser learns of a script only from the one before
 *  it, and each of those steps is one more trip, so the page names them all. */
export interface ReaderParts { start: string[]; exhibit: string[]; item: string[]; story: string[]; notes: string[] }

/** The list that packages/archie-viewer/build.mjs wrote into the entry, from the bundler's own facts. Undefined when it is
 *  not there, is damaged or names a file that this reader does not have: the page then asks for no script early, and works. */
export function readerParts(entry: string, has: (name: string) => boolean): ReaderParts | undefined {
  const list = /^\/\*parts (.*)\*\/$/m.exec(entry.slice(0, 10_000))?.[1];
  if (!list) return undefined;
  try {
    const { start, exhibit, item, story, notes } = JSON.parse(list) as ReaderParts;
    const good = [start, exhibit, item, story, notes].every((names) => Array.isArray(names) && names.every((name) => /^[\w.-]+\.js$/.test(name) && has(name)));
    return good ? { start, exhibit, item, story, notes } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The tree's own viewer page: an `<archie-viewer>` that is the whole page, over the tree it sits in.
 *
 * `src` is computed at RUNTIME, and that makes the tree portable: it is the directory this document was actually served
 * from. A baked absolute base would pin the tree to one origin, and `HttpFilesystem` needs an absolute one (`fs/http.ts`).
 * `whole-page` gives the reader the page's address, so `viewer.html#/{slug}` opens an exhibit, Back works, and each
 * place the visitor goes to can be copied from the address bar.
 *
 * `target` repeats the address for an old reader script that a browser may still hold: it does not know `whole-page`.
 *
 * The inline script is a CLASSIC (non-module) script at the end of the body, so it runs before the
 * deferred module bundle: `src` is already on the element when it upgrades.
 *
 * The preloads ask for the viewer's first data files while its code still downloads. Only a name that
 * Studio's `slugify` can make is used, so no other text from the address becomes a request. `crossorigin` makes
 * each preload match the element's own fetch, so the file is downloaded once, and so does `generation`: the reader puts
 * it in the address of every file but `archie.json`, which tells it.
 *
 * `fonts` are the declarations (`fontsForPage` of reader-fonts.ts). The page asks at once for the interface's font only: each other one
 * would take the slow line from the scripts, and comes when there is text in it.
 *
 * `parts` are the reader's scripts, asked for at once: those of every place in the head, those of an exhibit, an item, a
 * story and a notes page only when the visitor goes to one. A name that is gone from the server costs nothing but that request.
 *
 * The visitor goes to a place with the page's address, a link, a button or Back, and each time the page asks for all that
 * the place needs. It must not ask before: a browser can remember that a script did not arrive, and then the click fails
 * also when the connection is good again. The listener for links runs before the reader's own, so that the reader finds
 * its data already asked for. A button has no address, so its listener runs after the reader has written the new one.
 *
 * `version` changes with the entry's content. A host can let a browser keep the entry for minutes, and after a new
 * publish an old entry asks for parts that are gone. The new page then asks for the new entry, not for the kept one.
 *
 * A browser loads no module and no data from `file://`. There the page says so and leads to the plain pages.
 *
 * The height is `dvh`, with `vh` for an older browser: on a phone `vh` counts the part behind the address bar.
 */
export function viewerShellHtml(library: Library, { version, generation, fonts = "", parts }: { version?: string; generation?: string; fonts?: string; parts?: ReaderParts | undefined } = {}): string {
  const g = generation ? `?g=${encodeURIComponent(generation)}` : ""; // as the reader asks for them
  const title = esc(library.title ?? "Library");
  // An exhibit with a story opens with it. The reader learns that only from the exhibit's own file.
  // And a recording opens without the scripts of a picture, which are the largest.
  const slugs = (has: (e: Exhibit) => boolean) => JSON.stringify(listedExhibits(library).filter((e) => /^[a-z0-9-]+$/.test(e.slug) && has(e)).map((e) => e.slug));
  const stories = slugs((e) => !!e.sections?.length);
  const recordings = slugs((e) => e.objects.some((o) => (o.mediaType ?? "image") !== "image"));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="preload" href="archie.json" as="fetch" crossorigin>
<link rel="preload" href="exhibits.json${g}" as="fetch" crossorigin>
${fonts.includes(FIRST_FONT) ? `<link rel="preload" href="./${TREE_VIEWER_DIR}/${FIRST_FONT}" as="font" type="font/woff2" crossorigin>\n` : ""}<style>${fonts}html,body{margin:0;height:100%;background:#FBFAF6}archie-viewer{display:block;height:100vh;height:100dvh}.fallback{max-width:42rem;margin:2rem auto;padding:0 1rem;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.55;color:#17261B}.fallback a{color:#2D754C}</style>
${(parts?.start ?? []).map((name) => `<link rel="modulepreload" href="./${TREE_VIEWER_DIR}/${name}">\n`).join("")}<script type="module" src="./${TREE_VIEWER_DIR}/${TREE_VIEWER_ENTRY}${version ? `?v=${version}` : ""}"></script>
</head>
<body>
<archie-viewer whole-page></archie-viewer>
<div class="fallback" id="from-disk" hidden><p>This page needs a web server, and it was opened as a file. Every exhibit&#8217;s full text, notes and citations are also here as plain pages: <a href="index.html">browse the library</a>.</p></div>
<noscript><div class="fallback"><p>The interactive viewer needs JavaScript. Every exhibit&#8217;s full text, notes and citations are also published as plain pages: <a href="index.html">browse the library</a>.</p></div></noscript>
<script>
(function () {
  if (location.protocol === "file:") {
    document.querySelector("archie-viewer").remove();
    document.getElementById("from-disk").hidden = false;
    return;
  }
  var reader = document.querySelector("archie-viewer");
  reader.setAttribute("src", new URL(".", location.href).href);
  if (location.hash.length > 1) reader.setAttribute("target", location.hash);
  var asked = {};
  function add(href, rel) {
    if (asked[href]) return;
    asked[href] = true;
    var l = document.createElement("link");
    l.rel = rel;
    if (rel === "preload") { l.as = "fetch"; l.crossOrigin = ""; }
    l.href = href;
    document.head.appendChild(l);
  }
  function ask(hash, first) {
    var place = /^#\\/?([a-z0-9-]+)(?![^\\/?])\\/?([^\\/?]*)(\\/[^\\/?])?/.exec(hash);
    if (!place) return;
    ["manifest.json", "readings.json"].forEach(function (f) { add(place[1] + "/" + f${g ? ` + ${JSON.stringify(g)}` : ""}, "preload"); });${parts ? `
    var page = place[2];
    ${JSON.stringify(parts.exhibit)}.concat(
      page === "o" && place[3] && (first || ${recordings}.indexOf(place[1]) < 0) ? ${JSON.stringify(parts.item)}
      : page === "notes" ? ${JSON.stringify(parts.notes)}
      : /^(s|narrative)?$/.test(page) && ${stories}.indexOf(place[1]) >= 0 ? ${JSON.stringify(parts.story)}
      : []
    ).forEach(function (f) { add("./${TREE_VIEWER_DIR}/" + f, "modulepreload"); });` : ""}
  }
  function here() { ask(location.hash); }
  ask(location.hash, true);
  addEventListener("hashchange", here);
  addEventListener("click", here);
  addEventListener("click", function (e) {
    var link = e.composedPath().find(function (n) { return n.localName === "a"; });
    if (link && !link.target && !e.defaultPrevented && !e.button && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) ask(link.getAttribute("href") || "");
  }, true);
})();
</script>
</body>
</html>
`;
}

/** The page a static host serves for an address the site does not have. */
export const NOT_FOUND_PAGE = "404.html";
/** Only a page Archie wrote carries this, so a republish can tell it from one the author made. */
const NOT_FOUND_MARK = `<meta name="generator" content="Archie">`;
export const isOwnNotFoundPage = (html: string): boolean => html.includes(NOT_FOUND_MARK);

/** The host serves this page AT the address that was asked for, at any depth. So a tree-relative link, right
 *  on every other page here, would break: the link is the site's full address, or absent when that is unknown. */
export function notFoundPageHtml(library: Library, baseUrl: string): string {
  const link = isHttpUrl(baseUrl) ? `\n<p><a href="${esc(baseUrl)}index.html">Go to ${esc(library.title ?? "the library")}</a></p>` : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${NOT_FOUND_MARK}
<title>Page not found</title>
<style>${STYLE}</style>
</head>
<body>
<h1>Page not found</h1>
<p>There is no page at this address. The link may be wrong, or the page may have been removed.</p>${link}
</body>
</html>
`;
}

/** What the site advertises: the exhibits the author did not hide. Hiding is curation, not privacy, so a
 *  hidden exhibit keeps its page and its place in the data files. */
const listedExhibits = (library: Library): Library["exhibits"] => library.exhibits.filter((e) => !e.unlisted);

const pageUrls = (library: Library, baseUrl: string): string[] => [`${baseUrl}index.html`, ...listedExhibits(library).map((e) => `${baseUrl}${e.slug}/index.html`)];

/** sitemap.txt — the emitted pages: library first, then the listed exhibits in library order. */
export function sitemapTxt(library: Library, baseUrl: string): string {
  return pageUrls(library, baseUrl).map((u) => `${u}\n`).join("");
}

/** sitemap.xml — the same page set as sitemapTxt, in the sitemaps.org 0.9 schema so crawlers ingest
 *  it directly (ABSOLUTE `<loc>`s, library first then exhibits in order). `lastmod` carries the
 *  year of the publish when known. */
export function sitemapXml(library: Library, baseUrl: string, lastmod?: string): string {
  const urls = pageUrls(library, baseUrl);
  const lm = lastmod ? `\n    <lastmod>${esc(lastmod)}</lastmod>` : "";
  const body = urls.map((u) => `  <url>\n    <loc>${esc(u)}</loc>${lm}\n  </url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

/** schema.org `ImageObject` for one object, with REAL numeric pixel dims when the model carries them.
 *  `contentUrl` is the absolute object source (or the published canvas image URL the publish step set). */
function imageObjectFor(obj: Exhibit["objects"][number]): Record<string, unknown> {
  return {
    "@type": "ImageObject",
    contentUrl: obj.source,
    ...(typeof obj.width === "number" ? { width: obj.width } : {}),
    ...(typeof obj.height === "number" ? { height: obj.height } : {}),
  };
}

/** The library landing page — the human entry a published data repo never had. */
export function libraryPageHtml(full: Library, opts: StaticPageOptions): string {
  const library: Library = { ...full, exhibits: listedExhibits(full) }; // the cover image too, not only the list
  const parts: string[] = [];
  parts.push(`<h1>${esc(library.title ?? "Library")}</h1>`);
  if (opts.ownReader) parts.push(`<p class="open"><a href="${esc(opts.viewerBase!)}">Look at the exhibits</a></p>`);
  if (library.summary) parts.push(`<p>${lines(library.summary)}</p>`);
  const libRights = rightsHtml(library);
  if (libRights) parts.push(libRights);
  if (opts.viewerBase && !opts.ownReader) parts.push(`<p><a href="${esc(opts.viewerBase)}">Open the interactive viewer</a></p>`);
  parts.push("<ul>");
  for (const e of library.exhibits) {
    const page = `${esc(e.slug)}/index.html`;
    const summary = e.summary ? ` — ${esc(e.summary)}` : "";
    parts.push(opts.ownReader
      ? `<li><a href="${esc(opts.viewerBase!)}#/${esc(e.slug)}">${esc(e.title)}</a>${summary} <a class="text" href="${page}" aria-label="Text only: ${esc(e.title)}">Text only</a></li>`
      : `<li><a href="${page}">${esc(e.title)}</a>${summary}</li>`);
  }
  parts.push("</ul>");

  // schema.org CollectionPage (Q-8): one hasPart CreativeWork per exhibit. Honest — only modelled fields.
  const title = library.title ?? "Library";
  const jsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: title,
    url: `${opts.baseUrl}index.html`,
    ...(library.summary ? { description: library.summary } : {}),
    ...(library.rights ? { license: library.rights } : {}),
    ...(library.requiredStatement ? { creditText: library.requiredStatement.value } : {}),
    hasPart: library.exhibits.map((e) => ({
      "@type": "CreativeWork",
      name: e.title,
      url: `${opts.baseUrl}${e.slug}/index.html`,
      ...(e.summary ? { description: e.summary } : {}),
    })),
  };
  const csl = cslItemFor({ title, url: `${opts.baseUrl}index.html`, rights: library, id: String(library.id), type: "webpage", ...(opts.publishedYear ? { publishedAt: opts.publishedYear } : {}) });
  const meta: PageMeta = {
    title,
    ...(library.summary ? { description: library.summary } : {}),
    ...(ogImageForLibrary(library) ? { ogImage: ogImageForLibrary(library)! } : {}),
    canonical: `${opts.baseUrl}index.html`,
    ogType: "website",
    jsonLd,
    csl,
  };
  return pageShell(title, parts.join("\n"), meta, `${PUBLISHED_WITH}.`);
}


/**
 * The "Cite this" block (Archie-321c). Three renderings of ONE CSL item, so they cannot disagree:
 * APA and a plain Chicago-ish line for a reader writing prose, and BibTeX for a reader with a
 * bibliography file. Collapsed in a `<details>` — zero JS, like the version block — because a
 * citation apparatus is a tool you reach for, not something that should push the exhibit down.
 *
 * The CSL-JSON itself is deliberately NOT printed: it is the interchange format, and the `citation_*`
 * head tags already hand it to the reference managers that consume interchange.
 */
function citeBlock(item: CslItem): string {
  return [
    `<details class="cite">`,
    `<summary>Cite this exhibit</summary>`,
    `<dl class="meta">`,
    `<dt>APA</dt><dd>${esc(apaText(item))}</dd>`,
    `<dt>Chicago</dt><dd>${esc(citationText(item))}</dd>`,
    `<dt>BibTeX</dt><dd><pre>${esc(bibtexText(item))}</pre></dd>`,
    `</dl>`,
    `</details>`,
  ].join("\n");
}
const NOTE_IN: Record<MediaType, string> = { image: "View on the image", sound: "Listen to it in the recording", video: "Watch it in the film" };

/**
 * The per-exhibit archival page. `records` = the FULL heads projection (all readings — a
 * reading-scoped citation must resolve), with in-body `archie:` refs already rewritten to display
 * URLs (the same projection rule the JSON heads pages use). Notes group under their object where
 * the target matches a canvas IRI; exhibit/library-level prose lands in an "Exhibit notes" section.
 */
export function exhibitPageHtml(exhibit: Exhibit, records: AnnotationRecord[], opts: StaticPageOptions): string {
  const render = opts.renderBody ?? escapeBody;
  const readings = exhibit.readings ?? [];
  const readingName = (rid: string | undefined): string | undefined =>
    rid === undefined ? undefined : (readings.find((r) => r.id === rid)?.name ?? rid);

  /**
   * The version block: for a note past v1, a COLLAPSED list of its prior versions with a durable
   * anchor each. Strictly additive to the frozen `#note-<logicalId>` grammar (decision P-1) — the
   * article keeps its id and its existing children; this appends inside it, so every existing
   * citation still resolves to the same element.
   *
   * `<details>` because it must be zero-JS: the disclosure is native, so a reader with scripting off
   * (and a crawler) still reaches the content. Anchors are `note-<lid>@v<n>`; `@` is legal in a
   * fragment and cannot collide with a logicalId, which is ULID-shaped.
   *
   * Prior versions carry the biography — when, and by whom when known — NOT their bodies. A page that
   * reprinted every superseded body would bury the current reading under its own history, and the
   * full record is one dereference away in the history sidecar this page's tree already ships.
   */
  const versionsHtml = (rec: AnnotationRecord): string => {
    const all = opts.history?.get(rec.logicalId);
    if (!all) return "";
    const prior = all.filter((r) => r.version < rec.version);
    if (prior.length === 0) return "";
    const rows = prior.map((r) => {
      const when = r.modifiedAt ? `<time datetime="${esc(r.modifiedAt)}">${esc(r.modifiedAt)}</time>` : "";
      // "when available" is load-bearing: a solo library has no editor identity, and printing an
      // empty by-line would read as a missing attribution rather than an absent concept.
      const who = r.lastEditor ? `<span class="editor">${esc(r.lastEditor)}</span>` : "";
      const sep = when && who ? " · " : "";
      return `<li id="note-${esc(rec.logicalId)}@v${r.version}">v${r.version}${when || who ? " — " : ""}${when}${sep}${who}</li>`;
    });
    const n = prior.length;
    return [
      `<details class="versions">`,
      `<summary>${n} earlier version${n === 1 ? "" : "s"}</summary>`,
      `<ol>`,
      ...rows,
      `</ol>`,
      `</details>`,
    ].join("\n");
  };

  const noteHtml = (rec: AnnotationRecord, media: MediaType = "image"): string => {
    const ann = recordToAnnotation(rec, rec.logicalId);
    const comment = commentOfAnnotation(ann);
    const tags = tagsOfAnnotation(ann);
    const rname = readingName(rec.reading);
    const live = opts.viewerBase ? `${opts.viewerBase}${routeToHash({ view: "exhibit", slug: exhibit.slug, noteId: rec.logicalId })}` : undefined;
    const { time } = mediaFragmentOfAnnotation(ann);
    const when = time && media !== "image" ? `${formatClock(time.start)}${time.end !== undefined && time.end > time.start ? `–${formatClock(time.end)}` : ""}` : "";
    return [
      `<article id="note-${rec.logicalId}">`,
      ...(when ? [`<div class="tags">${when}</div>`] : []),
      ...(rname !== undefined ? [`<div class="reading">${esc(rname)}</div>`] : []),
      render(comment),
      ...(tags.length > 0 ? [`<div class="tags">${tags.map((t) => `#${esc(t)}`).join(" ")}</div>`] : []),
      ...(live ? [`<div class="tags"><a href="${esc(live)}">${NOTE_IN[media]}</a></div>`] : []),
      ...(versionsHtml(rec) ? [versionsHtml(rec)] : []),
      `</article>`,
    ].join("\n");
  };

  const parts: string[] = [];
  const back = `<p><a href="../index.html">← Library</a></p>`;
  if (!opts.ownReader) parts.push(back);
  parts.push(`<h1>${esc(exhibit.title)}</h1>`);
  if (opts.ownReader) {
    parts.push(`<p class="open"><a href="${esc(opts.viewerBase!)}#/${esc(exhibit.slug)}">Open the full exhibit</a></p>`);
    parts.push(`<p>This page has only the text of the exhibit.</p>`, back);
  }
  if (exhibit.summary) parts.push(`<p>${lines(exhibit.summary)}</p>`);
  const exRights = rightsHtml(exhibit);
  if (exRights) parts.push(exRights);
  if (opts.viewerBase && !opts.ownReader) parts.push(`<p><a href="${esc(opts.viewerBase)}#/${esc(exhibit.slug)}">Open this exhibit in the interactive viewer</a></p>`);

  // Sections lead, before the per-object notes (V110): in a narrative exhibit the spine IS the reading, and the
  // notes are what it cites. Each carries a deep link on the section rung of the cite ladder (ADR-0021)
  // so a reader can cross from the archive back into the live spine at the right place.
  const sections = exhibit.sections ?? [];
  if (sections.length > 0) {
    parts.push(`<h2>The narrative</h2>`);
    for (const [i, sec] of sections.entries()) {
      const live = opts.viewerBase ? `${opts.viewerBase}${routeToHash({ view: "exhibit", slug: exhibit.slug, sectionId: sec.id })}` : undefined;
      parts.push(
        [
          `<section id="section-${esc(sec.id)}">`,
          `<h3>${esc(sectionName(sec, i))}</h3>`,
          ...(sec.prose ? [render(sec.prose)] : []),
          ...(live ? [`<div class="tags"><a href="${esc(live)}">Read this part in the viewer</a></div>`] : []),
          `</section>`,
        ].join("\n"),
      );
    }
  }

  // What each reading says of itself. The reader shows it when a visitor chooses the reading.
  const introduced = readings.filter((r) => r.description || r.prose);
  if (introduced.length > 0) {
    parts.push(`<h2>Readings</h2>`);
    for (const r of introduced) {
      parts.push([
        `<section id="reading-${esc(r.id)}">`,
        `<h3>${esc(r.name)}</h3>`,
        ...(r.description ? [`<p>${lines(r.description)}</p>`] : []),
        ...(r.prose ? [render(r.prose)] : []),
        `</section>`,
      ].join("\n"));
    }
  }

  const used = new Set<AnnotationRecord>();
  for (const obj of exhibit.objects) {
    const canvasId = canvasIdFor(opts.baseUrl, exhibit.slug, obj.id);
    const mine = records.filter((r) => targetSource(r) === canvasId);
    // The object's OWN credit / licence / metadata, printed under its heading rather than hoisted into
    // one block at the top — quire puts the per-figure credit inside the figure's own caption for the
    // same reason (`packages/11ty/_includes/components/figure/caption.js:25`,
    // `<span class="q-figure__credit">`): on a citation surface the reader needs to know which item a
    // rights statement is about, and a hoisted block cannot say that. This is where the licence
    // actually lives in this corpus — every seed folio carries `rights` on the canvas and none of it
    // reached this page before.
    const objRights = rightsHtml(obj);
    // `object-` is the anchor of a link to the item (resolveViewerLink). An item without notes is here too: the page
    // promises the exhibit's full text, and its name is a part of that.
    parts.push(`<h2 id="object-${esc(obj.id)}">${esc(obj.label)}</h2>`);
    if (obj.summary) parts.push(`<p>${lines(obj.summary)}</p>`);
    if (objRights) parts.push(objRights);
    for (const r of mine) {
      parts.push(noteHtml(r, obj.mediaType));
      used.add(r);
    }
  }
  const rest = records.filter((r) => !used.has(r));
  if (rest.length > 0) {
    parts.push(`<h2>Exhibit notes</h2>`);
    for (const r of rest) parts.push(noteHtml(r));
  }

  // The citable projection of THIS exhibit (Archie-321c) — one CSL item feeding both the head's
  // citation_*/DC.* tags and the on-page "Cite this" block, so the machine-readable and the
  // human-readable citation cannot disagree.
  const exhibitCsl = cslItemFor({
    title: exhibit.title,
    url: `${opts.baseUrl}${exhibit.slug}/index.html`,
    rights: exhibit,
    id: exhibit.slug,
    type: "webpage",
    ...(opts.publishedYear ? { publishedAt: opts.publishedYear } : {}),
  });
  parts.push(citeBlock(exhibitCsl));

  // schema.org CreativeWork (Q-8): map ONLY what the model carries. NO `author` — the model has no
  // structured author. `image`/`hasPart` carry REAL pixel dims; multi-object → hasPart array.
  const images = exhibit.objects.map(imageObjectFor);
  const jsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "CreativeWork",
    name: exhibit.title,
    url: `${opts.baseUrl}${exhibit.slug}/index.html`,
    ...(exhibit.summary ? { description: exhibit.summary } : {}),
    ...(exhibit.rights ? { license: exhibit.rights } : {}),
    ...(exhibit.requiredStatement ? { creditText: exhibit.requiredStatement.value } : {}),
    ...(opts.publishedYear ? { datePublished: opts.publishedYear, dateModified: opts.publishedYear } : {}),
    ...(images.length === 1 ? { image: images[0] } : images.length > 1 ? { hasPart: images } : {}),
  };
  const meta: PageMeta = {
    title: exhibit.title,
    ...(exhibit.summary ? { description: exhibit.summary } : {}),
    ...(ogImageForExhibit(exhibit) ? { ogImage: ogImageForExhibit(exhibit)! } : {}),
    canonical: `${opts.baseUrl}${exhibit.slug}/index.html`,
    ogType: "article",
    jsonLd,
    csl: exhibitCsl,
  };
  return pageShell(`${exhibit.title} — archival text`, parts.join("\n"), meta);
}
