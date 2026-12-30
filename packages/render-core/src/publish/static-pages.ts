// Static pages — the self-describing published artifact (ADR-0014 / archie-linkability Q-2).
// Pure string builders (site.ts does the IO): a library landing page, a per-exhibit page carrying
// the FULL heads projection's note texts with per-note anchors (`note-<logicalId>` — the DURABLE
// REF; frozen grammar, see static-pages.test.ts), and sitemap.txt. This is an archival/citation
// surface, NOT a second exhibit UI — tiny inline style, links out to the interactive Viewer when
// `viewerBase` is known. An exhibit's page has no script. The front page of a site with its own reader has one, which
// opens the reader (`readerFirst`). Bodies render through the injected `renderBody`
// (Studio passes the SAME snarkdown+DOMPurify pipeline the live Viewer uses — P-1 Q3's no-drift
// invariant); the default renderer ESCAPES everything (the safe floor for non-DOM contexts).

import { TREE_VIEWER_PAGE } from "./tree-viewer-page.js";
import type { Library, Exhibit, MediaType, RightsFields } from "../model/model.js";
import type { AnnotationRecord } from "../wadm/types.js";
import { cslItemFor, citationText, apaText, bibtexText, type CslItem } from "../cite/citation.js";
import { signerOf } from "../spine/log.js";
import { recordToAnnotation } from "../spine/serialize.js";
import { targetSource } from "../spine/serialize.js";
import { isHttpUrl } from "../url/http-url.js";
import { commentOfAnnotation, tagsOfAnnotation } from "../query/published.js";
import { formatClock } from "../av/time.js";
import { mediaFragmentOfAnnotation } from "../geometry/mediafragment.js";
import { resolveTileSource } from "../iiif/resolve.js";
import { thumbnailCandidates } from "../iiif/thumb-fallback.js";
import { fieldName, matchDctermsProperty } from "../model/dcterms.js";
import { metadataRows } from "../model/metadata-display.js";
import { canvasIdFor } from "../iiif/canvasid.js";
import { coverOf } from "../iiif/exhibits.js";
import { sectionName } from "../iiif/manifest.js";
import { licenseLabel } from "../iiif/rights.js";
import { routeToHash } from "../url/route.js";
import { valueParts, valueText } from "../text/given-value.js";
import { escapeHtml as esc } from "../text/escape.js";
import { languageOf } from "../text/language.js";

export interface StaticPageOptions {
  baseUrl: string;
  /** For an exhibit's page: its library, whose language is that of an exhibit that names none. */
  library?: Pick<Library, "metadata">;
  /** The interactive Viewer's base URL (the canonical instance). Absent = no outbound links. */
  viewerBase?: string;
  /** `viewerBase` is the reader that this tree carries, so it surely shows this library. It is then the first and
   *  largest link of each page, and the text pages are the second one. */
  ownReader?: true;
  /** What the reader of this tree needs from a page that opens it. Only the front page takes it: with scripts, that page
   *  is the reader. */
  reader?: ReaderPage;
  /** The picture of each exhibit's card, by slug, as in exhibits.json. */
  covers?: ReadonlyMap<string, string>;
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
  /** ABSOLUTE canonical URL of this page. Omitted when the site's address is not known. */
  canonical?: string;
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

/** og:image for an exhibit: the cover if absolute, else its first image that has an absolute address, else NONE.
 *
 *  There is deliberately no fallback. The old one named `${baseUrl}og-card.png`, which no code path in
 *  this repo has ever written (Archie-5a15) — so every card-less exhibit advertised a 404 to every
 *  crawler and social unfurler that asked. Callers must be handed the PUBLISHED object projection for
 *  this to resolve: a working `/assets/…` path is not absolute and falls through to undefined.
 *
 *  A map, a recording and the description of a IIIF image are no pictures. The first two are passed over, as they are
 *  for a card's cover (`deriveCover` in iiif/exhibits.ts); of the last, the service gives a picture. */
function ogImageForExhibit(exhibit: Exhibit): string | undefined {
  const cover = abs(exhibit.cover);
  if (cover) return cover;
  for (const o of exhibit.objects) {
    if ((o.mediaType ?? "image") !== "image" || o.tileSource?.kind === "xyz") continue;
    if (/\{[zxy]\}/.test(o.source)) continue; // the address of a map's tiles
    const { kind } = resolveTileSource(o.source);
    const picture = abs(kind === "iiif" ? thumbnailCandidates({ source: o.source }, 1200)[0] : o.source);
    if (picture) return picture;
  }
  return undefined;
}

/** og:image for the library landing: the first listed exhibit that offers one. Same no-fallback rule. */
function ogImageForLibrary(library: Library): string | undefined {
  for (const e of library.exhibits) {
    const img = ogImageForExhibit(e);
    if (img) return img;
  }
  return undefined;
}

/** The address of a page, for a field that must hold a whole one. A site that was exported without its address says none:
 *  what is left of it leads nowhere from another page, and a citation is read on another page. */
const at = <K extends string>(baseUrl: string, page: string, field: K): Partial<Record<K, string>> =>
  (isHttpUrl(baseUrl) ? { [field]: `${baseUrl}${page}` } as Record<K, string> : {});

/** Plain text with the line ends that the author gave it. */
const lines = (text: string): string => esc(text).replace(/\r?\n/g, "<br>");
/** A value that came with an item, and can have HTML in it: its words and its links. */
const given = (value: string): string => valueParts(value).map(({ text, href }) => (href ? `<a href="${esc(href)}">${lines(text)}</a>` : lines(text))).join("");

/** The escape-only body renderer: entity-encode, keep paragraph structure. The XSS floor. */
export const escapeBody = (md: string): string =>
  `<p>${esc(md).replace(/\r?\n\r?\n+/g, "</p>\n<p>").replace(/\r?\n/g, "<br>")}</p>`;

/** On each element that holds the words of the library and not of Archie: they have the direction of their first letter.
 *  PRIOR ART: W3C, "Structural markup and right-to-left text in HTML"; the reader has it on the same elements. */
const GIVEN = ` dir="auto"`;
/** The same, with the language that the library gives them, so that a screen reader does not read them as English. */
const inLanguage = (language: string): string => `${GIVEN} lang="${esc(language)}"`;

/** A text, with a direction for each of its blocks. A list has one for all of its items, or its marks would stand on two
 *  sides; `unicode-bidi: plaintext` (STYLE) then sets each item, and each paragraph, for itself. The tags are read whole,
 *  because the words in an attribute can look like one. */
const prose = (html: string, own: string): string => `<div class="text"${own}>${html.replace(/<([a-z][a-z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi, (tag, name: string, rest: string) =>
  /^(?:p|h[1-6]|ul|ol|blockquote|table|dl|pre)$/i.test(name) && !/\sdir=/i.test(rest) ? `<${name}${GIVEN}${rest}>` : tag)}</div>`;

// One shared, deliberately minimal chrome: readable column, no script, the visitor's own font. The colours are those of
// tokens.css. Each one is above 4.5:1 on the ground (#FBFAF6) and on the tint of a note (#F1F2EC), the darker of the two;
// `node scripts/a11y-check.mjs` is the gate.
const STYLE = `body{overflow-wrap:break-word;max-width:42rem;margin:2rem auto;padding:0 1rem;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.55;color:#17261B;background:#FBFAF6}h1,h2{line-height:1.2}article{margin:1.5rem 0;padding:0.75rem 1rem;border-left:3px solid #2D754C;background:#F1F2EC}article:has(>.text:dir(rtl)){border-left:0;border-right:3px solid #2D754C}.text,.text p,li,blockquote,td{unicode-bidi:plaintext}article .reading{font-size:0.875rem;color:#7A5A1E}article .tags,footer,.credit{color:#4B574E;font-size:0.9rem}a{color:#2D754C}dl.meta{margin:0.75rem 0;font-size:0.9rem}dl.meta dt{font-size:0.8125rem;color:#4B574E}dl.meta dd{margin:0 0 0.5rem}.open{font-size:1.5rem;margin:1.25rem 0}.open a{display:inline-block;padding:0.6rem 1.25rem;border-radius:6px;background:#2D754C;color:#FBFAF6;text-decoration:none}details.versions{margin-top:0.5rem;font-size:0.85rem;color:#4B574E}details.versions summary{cursor:pointer}details.versions ol{margin:0.35rem 0 0;padding-inline-start:1.25rem}details.cite{margin:1.5rem 0;font-size:0.9rem}details.cite summary{cursor:pointer}details.cite pre{white-space:pre-wrap;word-break:break-word;margin:0}`;

/** The SEO head tags (Q-8): Open Graph + Twitter card + canonical + JSON-LD. Rendered only when a
 *  page supplies `meta`; the bare shell (no meta) keeps the minimal charset/viewport/title head. */
function metaTags(meta: PageMeta): string {
  const lines = [
    ...(meta.description ? [`<meta name="description" content="${esc(meta.description)}">`] : []),
    ...(meta.canonical ? [`<link rel="canonical" href="${esc(meta.canonical)}">`] : []),
    `<meta property="og:type" content="${meta.ogType}">`,
    `<meta property="og:title" content="${esc(meta.title)}">`,
    ...(meta.description ? [`<meta property="og:description" content="${esc(meta.description)}">`] : []),
    ...(meta.canonical ? [`<meta property="og:url" content="${esc(meta.canonical)}">`] : []),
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
const rightsHtml = (fields: RightsFields | undefined, own: string): string => [creditHtml(fields, own), metadataHtml(fields, own)].filter(Boolean).join("\n");
/** The credit and the licence. */
function creditHtml(fields: RightsFields | undefined, own: string): string {
  const parts: string[] = [];
  const rs = fields?.requiredStatement;
  if (rs) parts.push(`<p class="credit"${own}>${esc(rs.label)}: <bdi>${given(rs.value)}</bdi></p>`);
  // `licenseLabel` returns the URI itself for a URI outside the approved list — forward-compatible, and
  // still better to a reader than nothing. A library can hold any text here, so only a web address is a link.
  const uri = fields?.rights;
  const licence = licenseLabel(uri);
  if (uri && licence) {
    parts.push(`<p class="credit">Licence: ${isHttpUrl(uri) ? `<a rel="license" href="${esc(uri.trim())}">${esc(licence)}</a>` : esc(licence)}</p>`);
  }
  return parts.join("\n");
}
function metadataHtml(fields: RightsFields | undefined, own: string): string {
  // The SAME `metadataRows` projection the Viewer panel and the embed use — excluded properties, blank
  // values, credit echoes and repeat merging all resolve identically, so the three surfaces cannot
  // disagree about what this level says. Repeats join with "; " (MetadataList's delimiter): two values
  // run together read as one.
  const rows = metadataRows(fields);
  if (rows.length === 0) return "";
  return `<dl class="meta">${rows.map((r) => `<dt${matchDctermsProperty(r.label) || r.label === fieldName("dcterms:subject") ? "" : own}>${esc(r.label)}</dt><dd${own}>${r.values.map((v) => (v.given ? given(v.given) : esc(v.text))).join("; ")}</dd>`).join("")}</dl>`;
}

export const PUBLISHED_WITH = "Published with Archie";
const TEXT_PAGE_FOOTER = `${PUBLISHED_WITH} — this page is the exhibit&#8217;s archival text; annotations and deep zoom live in the interactive viewer.`;

function pageShell(title: string, body: string, meta?: PageMeta, footer = TEXT_PAGE_FOOTER, style = "", links = ""): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${meta ? metaTags(meta) + "\n" : ""}${links}<style>${STYLE}${style}</style>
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
export interface ReaderParts { start: string[]; gallery: string[]; exhibit: string[]; item: string[]; story: string[]; notes: string[] }

/** The list that packages/archie-viewer/build.mjs wrote into the entry, from the bundler's own facts. Undefined when it is
 *  not there, is damaged or names a file that this reader does not have: the page then asks for no script early, and works. */
export function readerParts(entry: string, has: (name: string) => boolean): ReaderParts | undefined {
  const list = /^\/\*parts (.*)\*\/$/m.exec(entry.slice(0, 10_000))?.[1];
  if (!list) return undefined;
  try {
    const { start, gallery, exhibit, item, story, notes } = JSON.parse(list) as ReaderParts;
    const good = [start, gallery, exhibit, item, story, notes].every((names) => Array.isArray(names) && names.every((name) => /^[\w.-]+\.js$/.test(name) && has(name)));
    return good ? { start, gallery, exhibit, item, story, notes } : undefined;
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
 * `parts` are the reader's scripts, asked for at once: those of every place in the head, those of the gallery, an exhibit,
 * an item, a story and a notes page only when the visitor goes to one. A name that is gone from the server costs nothing but that request.
 *
 * An exhibit with one picture opens it, and a link to a note opens the note's item or the story. On the first page those
 * large scripts are asked for when the entry has run: the screen is empty until then, and they would take the line from it.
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
export function viewerShellHtml(library: Library, page: ReaderPage = {}): string {
  const { fonts = "", parts, version } = page;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(library.title ?? "Library")}</title>
${dataTags(page)}<style>${fonts}html,body{margin:0;height:100%;background:#FBFAF6}${READER_STYLE}.fallback{max-width:42rem;margin:2rem auto;padding:0 1rem;font-family:${UI_FONT};line-height:1.55;color:#17261B}.fallback a{color:#2D754C}</style>
${scriptTags(parts, version)}
</head>
<body>
${READER_TAG}
<div class="fallback" id="from-disk" hidden><p>This page needs a web server, and it was opened as a file. Every exhibit&#8217;s full text, notes and citations are also here as plain pages: <a href="index.html">browse the library</a>.</p></div>
<div class="fallback" id="not-opened" role="alert" hidden><h1${library.title ? inLanguage(languageOf(library)) : ""}>${esc(library.title ?? "Library")}</h1><p>This library couldn&#8217;t be opened, because a part of the page didn&#8217;t arrive. Reload to try again.</p>
<p><button type="button" onclick="location.reload()">Reload</button></p><p>Every exhibit&#8217;s full text, notes and citations are also here as plain pages: <a href="index.html?text">browse the library</a>.</p></div>
<noscript><style>archie-viewer{display:none}</style><div class="fallback"><p>The interactive viewer needs JavaScript. Every exhibit&#8217;s full text, notes and citations are also published as plain pages: <a href="index.html">browse the library</a>.</p></div></noscript>
<script>
(function () {
  if (location.protocol === "file:") {
    document.querySelector("archie-viewer").remove();
    document.getElementById("from-disk").hidden = false;
    return;
  }
  function failed() { document.getElementById("not-opened").hidden = false; }
${readerScript(library, page)}
})();
</script>
</body>
</html>
`;
}

/** What a page that opens this tree's reader must know of it. See `viewerShellHtml`. */
export interface ReaderPage { version?: string; generation?: string; fonts?: string; parts?: ReaderParts | undefined }

const UI_FONT = `"Archie UI",system-ui,-apple-system,"Segoe UI",sans-serif`;
const READER_STYLE = `archie-viewer{display:block;height:100vh;height:100dvh}button{font:inherit;padding:0.4rem 1rem;border:1px solid #7B847A;border-radius:6px;background:#FFF;color:#17261B;cursor:pointer}.opening{margin:0;padding:2rem 1rem;text-align:center;font-family:${UI_FONT};color:#4B574E}`;
/** What is inside it shows until the reader's code has arrived. Then the reader's own screen takes its place. */
const READER_TAG = `<archie-viewer whole-page><p class="opening">Opening the library…</p></archie-viewer>`;
/** What the reader adds to the address of a data file. */
const ofGeneration = (generation: string | undefined): string => (generation ? `?g=${encodeURIComponent(generation)}` : "");

/** The data and the font that every place needs. */
const dataTags = ({ generation, fonts = "" }: ReaderPage): string => `<link rel="preload" href="archie.json" as="fetch" crossorigin>
<link rel="preload" href="exhibits.json${ofGeneration(generation)}" as="fetch" crossorigin>
${fonts.includes(FIRST_FONT) ? `<link rel="preload" href="./${TREE_VIEWER_DIR}/${FIRST_FONT}" as="font" type="font/woff2" crossorigin>\n` : ""}`;
/** The scripts that every place needs. */
const scriptTags = (parts: ReaderParts | undefined, version: string | undefined): string =>
  `${(parts?.start ?? []).map((name) => `<link rel="modulepreload" href="./${TREE_VIEWER_DIR}/${name}">\n`).join("")}<script type="module" src="./${TREE_VIEWER_DIR}/${TREE_VIEWER_ENTRY}${version ? `?v=${version}` : ""}"></script>`;

/**
 * The script that gives the reader its library and asks early for what a place needs. It stands in a function of the page,
 * after the reader's tag and its scripts, and needs a function `failed` there.
 *
 * `failed` runs when the reader cannot start. The browser reports that on the entry's own tag, also when a script that the
 * entry imports is the one that is gone (HTML, "fetch the descendants of a module script"). A script that arrives broken
 * reports nothing there, so the page also looks if the reader is there after the entry has run. All of this is in the
 * page, because any script file can be the one that did not arrive.
 *
 * Before that, the page loads once more: a browser drops its requests when the network changes, on a good connection too,
 * and the page keeps a script that failed. Once: the mark stays until the reader starts. It has a name of its own, because
 * Studio can be on the same origin. The page is asked for first, because a reload while offline loses it. A browser without
 * storage or `AbortSignal.timeout` gets the message at once.
 *
 * PRIOR ART: apps/studio/public/boot-error.js starts Studio once more in the same way.
 */
function readerScript(library: Library, { generation, parts }: ReaderPage): string {
  const g = ofGeneration(generation); // as the reader asks for them
  // An exhibit with a story opens with it. The reader learns that only from the exhibit's own file.
  // And a recording opens without the scripts of a picture, which are the largest.
  const slugs = (has: (e: Exhibit) => boolean) => JSON.stringify(listedExhibits(library).filter((e) => /^[a-z0-9-]+$/.test(e.slug) && has(e)).map((e) => e.slug));
  const stories = slugs((e) => !!e.sections?.length);
  const recordings = slugs((e) => e.objects.some((o) => (o.mediaType ?? "image") !== "image"));
  const pictures = slugs((e) => e.objects.length === 1 && !e.sections?.length && (e.objects[0]!.mediaType ?? "image") === "image");
  return `  var reader = document.querySelector("archie-viewer");
  var entry = document.querySelector("script[type=module]");
  entry.onload = entry.onerror = function () {
    var up = window.customElements && customElements.get("archie-viewer"), mark = "archie.readerRetried";
    function stop() { reader.remove(); failed(); }
    try {
      if (up) return sessionStorage.removeItem(mark);
      if (sessionStorage.getItem(mark)) return stop();
      sessionStorage.setItem(mark, "1");
      fetch(location.href, { cache: "reload", signal: AbortSignal.timeout(15000) })
        .then(function (page) { if (page.ok) location.reload(); else stop(); })
        .catch(stop);
    } catch (e) { if (!up) stop(); }
  };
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
${parts ? `    if (/^#\\/?(\\?|$)/.test(hash)) ${JSON.stringify(parts.gallery)}.forEach(function (f) { add("./${TREE_VIEWER_DIR}/" + f, "modulepreload"); });
` : ""}    if (!place) return;
    ["manifest.json", "readings.json"].forEach(function (f) { add(place[1] + "/" + f${g ? ` + ${JSON.stringify(g)}` : ""}, "preload"); });${parts ? `
    var page = place[2];
    ${JSON.stringify(parts.exhibit)}.concat(
      page === "o" && place[3] && (first || ${recordings}.indexOf(place[1]) < 0) ? ${JSON.stringify(parts.item)}
      : page === "notes" ? ${JSON.stringify(parts.notes)}
      : /^(s|narrative)?$/.test(page) && ${stories}.indexOf(place[1]) >= 0 ? ${JSON.stringify(parts.story)}
      : []
    ).forEach(function (f) { add("./${TREE_VIEWER_DIR}/" + f, "modulepreload"); });
    var isIn = function (slugs) { return slugs.indexOf(place[1]) >= 0; };
    var late = page === "a" && place[3] ? (isIn(${stories}) ? ${JSON.stringify(parts.story)} : isIn(${recordings}) ? [] : ${JSON.stringify(parts.item)})
      : /^(s|narrative|items)?$/.test(page) && isIn(${pictures}) ? ${JSON.stringify(parts.item)} : [];
    var askLate = function () { late.forEach(function (f) { add("./${TREE_VIEWER_DIR}/" + f, "modulepreload"); }); };
    if (first) entry.addEventListener("load", askLate); else askLate();` : ""}
  }
  function here() { ask(location.hash || "#"); }
  ask(location.hash || "#", true);
  addEventListener("hashchange", here);
  addEventListener("click", here);
  addEventListener("click", function (e) {
    var link = e.composedPath().find(function (n) { return n.localName === "a"; });
    if (link && !link.target && !e.defaultPrevented && !e.button && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) ask(link.getAttribute("href") || "");
  }, true);`;
}

/** The only page of a library that its author saved. People put the wrong folder on a server, and this is all they see. */
const SAVED_MARK = "This is a saved library, not the website.";
export const isOwnSavedPage = (html: string): boolean => html.includes(SAVED_MARK);
export const savedPageHtml = (): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>A saved library, not a website</title><style>body { font: 1.1rem/1.6 system-ui, sans-serif; max-width: 34rem; margin: 15vh auto; padding: 0 1rem; }</style></head>
<body><h1>${SAVED_MARK}</h1>
<p>It can have hidden items and private data. Do not put it online.</p>
<p>To make the website, open the library in Archie and choose Export. To work on it, open it in Archie.</p></body></html>
`;

/** The page a static host serves for an address the site does not have. */
export const NOT_FOUND_PAGE = "404.html";
/** Only a page Archie wrote carries this, so a republish can tell it from one the author made. */
const NOT_FOUND_MARK = `<meta name="generator" content="Archie">`;
export const isOwnNotFoundPage = (html: string): boolean => html.includes(NOT_FOUND_MARK);

/** The host serves this page AT the address that was asked for, at any depth. So a tree-relative link, right
 *  on every other page here, would break: the link is the site's full address. When that is unknown, the page looks for
 *  the nearest directory above that holds a library, and shows the link only when it has found one. */
export function notFoundPageHtml(library: Library, baseUrl: string): string {
  const known = isHttpUrl(baseUrl);
  const link = `<p${known ? "" : ` id="home" hidden`}><a${known ? ` href="${esc(baseUrl)}index.html"` : ""}>Go to ${library.title ? `<bdi>${esc(library.title)}</bdi>` : "the library"}</a></p>`;
  const look = `
<script>
function above(path) { return path.slice(0, path.lastIndexOf("/") + 1); }
(function look(dir) {
  function up() { if (dir !== "/") look(above(dir.slice(0, -1))); }
  fetch(dir + "archie.json").then(function (r) { return r.ok ? r.json() : Promise.reject(); }).then(function () {
    var home = document.getElementById("home");
    home.firstChild.href = dir + "index.html";
    home.hidden = false;
  }).catch(up);
})(above(location.pathname));
</script>`;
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
<p>There is no page at this address. The link may be wrong, or the page may have been removed.</p>
${link}${known ? "" : look}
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

const TEXT_STYLE = `img{max-width:100%}.first{display:block;max-height:20rem;margin:1rem 0;border-radius:4px}nav{margin:1.5rem 0}nav h2{font-size:1rem;margin:0 0 0.35rem}nav ol{margin:0;padding-inline-start:1.5rem;columns:14rem auto;column-gap:2rem;font-size:0.9375rem}nav li{break-inside:avoid;padding:0.15rem 0;overflow-wrap:anywhere}`;
/** With the reader in the tree its fonts are there too, so the text has the same face as the rest of the site. */
const TEXT_FONT_STYLE = `body{font-family:${UI_FONT}}h1{font-family:"Archie Heading",${UI_FONT};font-size:2.25rem;font-weight:400}`;
/** A page with more parts than this starts with a list of them. */
const CONTENTS_FROM = 11;

const FRONT_STYLE = `body{max-width:72rem;font-family:${UI_FONT}}main>h1{font-family:"Archie Heading",${UI_FONT};font-size:2.25rem;font-weight:400;margin:0 0 0.75rem}main>p,dl.meta{max-width:42rem}.cards{list-style:none;margin:2rem 0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(15rem,100%),1fr));gap:2rem 1.5rem}.cards img,.cards .none{display:block;width:100%;aspect-ratio:3/2;object-fit:cover;background:#EFF1E9;border-radius:4px}.cards a{display:block;font-size:1.125rem;font-weight:600;line-height:1.3;color:#17261B;text-decoration:none}.cards a:hover,.cards a:focus-visible{color:#2D754C;text-decoration:underline}.cards a span{display:block;margin-top:0.6rem}.cards p{margin:0.25rem 0 0;font-size:0.9375rem;color:#4B574E}@media(max-width:40rem){.cards{grid-template-columns:repeat(auto-fill,minmax(min(9rem,100%),1fr));gap:1.25rem 1rem}}`;
/** Each part of the page that belongs to one state only. The state is a class of `<html>`; without scripts there is none. */
const STATES_STYLE = `@media print{.to-text{display:none}}.if-disk,.if-text,.if-failed{display:none}.disk .if-disk,.text .if-text,.failed .if-failed{display:block}.reader,.reader body{height:100%;margin:0;padding:0;max-width:none}.reader main,.reader footer{display:none}.to-text{position:fixed;left:0.5rem;top:-6rem;z-index:1;padding:0.5rem 1rem;background:#FBFAF6;border:1px solid #2D754C}.to-text:focus{top:0.5rem}html:not(.reader) .to-text{display:none}`;

/**
 * The start of the front page of a site that has its own reader. With scripts, this page is the reader, at the address
 * that people share. It does not send the visitor to viewer.html: a search engine follows such a jump and then keeps
 * the other page (Google, "Redirects and Google Search"), and the jump costs one more trip.
 *
 * PRIOR ART: Archie's own Viewer does the same (apps/viewer index.astro and ViewerApp.astro: the page's own body, hidden
 * while the app opens, and back when it cannot). Quire has a `no-js` class for it (packages/11ty/_layouts/base.11ty.js).
 *
 * The plain page stays when there are no scripts, on a disk (a browser loads no module from there), at `?text`, and when
 * the reader cannot start. The reader's tags are in a `<template>`, so in those cases the browser asks for none of its
 * files. The script stands before the plain page, so that nobody sees that page for a moment.
 */
const readerFirst = (library: Library, page: ReaderPage): string => `<template id="reader">${dataTags(page)}${scriptTags(page.parts, page.version)}
<a class="to-text" href="index.html?text">Text version</a>
${READER_TAG}</template>
<script>
(function () {
  var html = document.documentElement;
  var state = location.protocol === "file:" ? "disk" : /[?&]text(&|=|$)/.test(location.search) ? "text" : "noModule" in HTMLScriptElement.prototype ? "reader" : "";
  html.className = state;
  if (state !== "reader") return;
  function failed() { html.className = "failed"; }
  document.body.insertBefore(document.getElementById("reader").content, document.currentScript);
${readerScript(library, page)}
})();
</script>
`;

/** The library landing page — the human entry a published data repo never had. */
export function libraryPageHtml(full: Library, opts: StaticPageOptions): string {
  const library: Library = { ...full, exhibits: listedExhibits(full) }; // the cover image too, not only the list
  const own = inLanguage(languageOf(library));
  const parts: string[] = ["<main>"];
  if (opts.reader) parts.push(`<p class="if-failed" role="alert">The search and the large pictures couldn&#8217;t be loaded. <button type="button" onclick="location.reload()">Reload</button></p>`);
  parts.push(`<h1${library.title ? own : ""}>${esc(library.title ?? "Library")}</h1>`);
  if (opts.reader) {
    parts.push(`<p class="if-text">This is the text version. <a href="index.html">Look at the exhibits</a></p>`);
    parts.push(`<p class="if-disk">This page was opened as a file, so it is the text version. On a web server it also has a search, and large pictures with their notes on them.</p>`);
  }
  if (library.summary) parts.push(`<p${own}>${given(library.summary)}</p>`);
  const libRights = rightsHtml(library, own);
  if (libRights) parts.push(libRights);
  if (opts.viewerBase && !opts.ownReader) parts.push(`<p><a href="${esc(opts.viewerBase)}">Open the interactive viewer</a></p>`);
  parts.push(`<ul class="cards">`);
  for (const e of library.exhibits) {
    const its = inLanguage(languageOf(e, library));
    const cover = opts.covers?.get(e.slug);
    const picture = cover ? `<img src="${esc(cover)}" alt="" loading="lazy">` : `<div class="none"></div>`;
    parts.push(`<li><a href="${esc(e.slug)}/index.html">${picture}<span${its}>${esc(e.title)}</span></a>${e.summary ? `<p${its}>${given(e.summary)}</p>` : ""}</li>`);
  }
  parts.push("</ul>", "</main>");

  // schema.org CollectionPage (Q-8): one hasPart CreativeWork per exhibit. Honest — only modelled fields.
  const title = library.title ?? "Library";
  const jsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: title,
    ...at(opts.baseUrl, "index.html", "url"),
    ...(library.summary ? { description: valueText(library.summary) } : {}),
    ...(library.rights ? { license: library.rights } : {}),
    ...(library.requiredStatement ? { creditText: valueText(library.requiredStatement.value) } : {}),
    hasPart: library.exhibits.map((e) => ({
      "@type": "CreativeWork",
      name: e.title,
      ...at(opts.baseUrl, `${e.slug}/index.html`, "url"),
      ...(e.summary ? { description: valueText(e.summary) } : {}),
    })),
  };
  const csl = cslItemFor({ title, ...at(opts.baseUrl, "index.html", "url"), rights: library, id: String(library.id), type: "webpage", ...(opts.publishedYear ? { publishedAt: opts.publishedYear } : {}) });
  const meta: PageMeta = {
    title,
    ...(library.summary ? { description: valueText(library.summary) } : {}),
    ...(ogImageForLibrary(library) ? { ogImage: ogImageForLibrary(library)! } : {}),
    ...at(opts.baseUrl, "index.html", "canonical"),
    ogType: "website",
    jsonLd,
    csl,
  };
  const start = opts.reader ? readerFirst(library, opts.reader) : "";
  return pageShell(title, start + parts.join("\n"), meta, `${PUBLISHED_WITH}.`, `${opts.reader?.fonts ?? ""}${FRONT_STYLE}${opts.reader ? READER_STYLE + STATES_STYLE : ""}`);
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
function citeBlock(item: CslItem, own: string): string {
  return [
    `<details class="cite">`,
    `<summary>Cite this exhibit</summary>`,
    `<dl class="meta">`,
    `<dt>APA</dt><dd${own}>${esc(apaText(item))}</dd>`,
    `<dt>Chicago</dt><dd${own}>${esc(citationText(item))}</dd>`,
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
  const own = inLanguage(languageOf(exhibit, opts.library));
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
      const name = signerOf(r), who = name ? `<bdi class="editor">${esc(name)}</bdi>` : "";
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
      ...(rname !== undefined ? [`<div class="reading"${own}>${esc(rname)}</div>`] : []),
      prose(render(comment), own),
      ...(tags.length > 0 ? [`<div class="tags"${own}>${tags.map((t) => `#${esc(t)}`).join(" ")}</div>`] : []),
      ...(live ? [`<div class="tags"><a href="${esc(live)}">${NOTE_IN[media]}</a></div>`] : []),
      ...(versionsHtml(rec) ? [versionsHtml(rec)] : []),
      `</article>`,
    ].join("\n");
  };

  const parts: string[] = [];
  // On a site with its own reader the front page is the reader, and who reads the text stays with the text.
  const back = `<p><a href="../index.html${opts.ownReader ? "?text" : ""}">← Library</a></p>`;
  if (!opts.ownReader) parts.push(back);
  parts.push(`<h1${own}>${esc(exhibit.title)}</h1>`);
  if (opts.ownReader) {
    parts.push(`<p class="open"><a href="${esc(opts.viewerBase!)}#/${esc(exhibit.slug)}">Open the full exhibit</a></p>`);
    parts.push(`<p>This page has the text of the exhibit.</p>`, back);
  }
  const cover = coverOf(exhibit);
  if (cover) {
    const inTree = isHttpUrl(opts.baseUrl) && cover.startsWith(opts.baseUrl) ? cover.slice(opts.baseUrl.length) : cover;
    parts.push(`<img class="first" src="${esc(isHttpUrl(inTree) ? inTree : `../${inTree}`)}" alt="">`);
  }
  if (exhibit.summary) parts.push(`<p${own}>${given(exhibit.summary)}</p>`);
  // The credit that most items have is printed once, with the words that say for which items it is. An item with another
  // one prints that, and an item without any says so: silence must not claim a licence that nobody gave.
  const credits = exhibit.objects.map((o) => creditHtml(o, own));
  const shared = credits.find((c) => c !== "" && credits.length > 1 && credits.filter((o) => o === c).length * 2 > credits.length) ?? "";
  const everyItem = credits.every((c) => c === shared) ? "Every item here" : "Every item here that says nothing else";
  const exRights = rightsHtml(exhibit, own), sharesWithExhibit = shared !== "" && shared === creditHtml(exhibit, own);
  if (exRights) parts.push(exRights);
  if (sharesWithExhibit) parts.push(`<p class="credit">${everyItem} has this credit and licence too.</p>`);
  else if (shared) parts.push(`<p class="credit">${everyItem} has this credit and licence:</p>`, shared);
  if (opts.viewerBase && !opts.ownReader) parts.push(`<p><a href="${esc(opts.viewerBase)}#/${esc(exhibit.slug)}">Open this exhibit in the interactive viewer</a></p>`);

  // Sections lead, before the per-object notes (V110): in a narrative exhibit the spine IS the reading, and the
  // notes are what it cites. Each carries a deep link on the section rung of the cite ladder (ADR-0021)
  // so a reader can cross from the archive back into the live spine at the right place.
  const sections = exhibit.sections ?? [];
  const entries = [...sections.map((s, i) => [`section-${s.id}`, sectionName(s, i)] as const), ...exhibit.objects.map((o) => [`object-${o.id}`, o.label] as const)];
  if (entries.length >= CONTENTS_FROM) parts.push(`<nav aria-labelledby="contents"><h2 id="contents">On this page</h2><ol${own}>${entries.map(([id, name]) => `<li><a href="#${esc(id)}">${esc(name)}</a></li>`).join("")}</ol></nav>`);
  if (sections.length > 0) {
    parts.push(`<h2>The narrative</h2>`);
    for (const [i, sec] of sections.entries()) {
      const live = opts.viewerBase ? `${opts.viewerBase}${routeToHash({ view: "exhibit", slug: exhibit.slug, sectionId: sec.id })}` : undefined;
      parts.push(
        [
          `<section id="section-${esc(sec.id)}">`,
          `<h3${own}>${esc(sectionName(sec, i))}</h3>`,
          ...(sec.prose ? [prose(render(sec.prose), own)] : []),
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
        `<h3${own}>${esc(r.name)}</h3>`,
        ...(r.description ? [`<p${own}>${lines(r.description)}</p>`] : []),
        ...(r.prose ? [prose(render(r.prose), own)] : []),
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
    const credit = creditHtml(obj, own);
    const objRights = [shared === "" ? credit : credit === shared ? "" : credit || `<p class="credit">No credit or licence is given for this item.</p>`, metadataHtml(obj, own)].filter(Boolean).join("\n");
    // `object-` is the anchor of a link to the item (resolveViewerLink). An item without notes is here too: the page
    // promises the exhibit's full text, and its name is a part of that.
    parts.push(`<h2 id="object-${esc(obj.id)}"${own}>${esc(obj.label)}</h2>`);
    if (obj.summary) parts.push(`<p${own}>${given(obj.summary)}</p>`);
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
    ...at(opts.baseUrl, `${exhibit.slug}/index.html`, "url"),
    rights: exhibit,
    id: exhibit.slug,
    type: "webpage",
    ...(opts.publishedYear ? { publishedAt: opts.publishedYear } : {}),
  });
  parts.push(citeBlock(exhibitCsl, own));

  // schema.org CreativeWork (Q-8): map ONLY what the model carries. NO `author` — the model has no
  // structured author. `image`/`hasPart` carry REAL pixel dims; multi-object → hasPart array.
  const images = exhibit.objects.map(imageObjectFor);
  const jsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "CreativeWork",
    name: exhibit.title,
    ...at(opts.baseUrl, `${exhibit.slug}/index.html`, "url"),
    ...(exhibit.summary ? { description: valueText(exhibit.summary) } : {}),
    ...(exhibit.rights ? { license: exhibit.rights } : {}),
    ...(exhibit.requiredStatement ? { creditText: valueText(exhibit.requiredStatement.value) } : {}),
    ...(opts.publishedYear ? { datePublished: opts.publishedYear, dateModified: opts.publishedYear } : {}),
    ...(images.length === 1 ? { image: images[0] } : images.length > 1 ? { hasPart: images } : {}),
  };
  const meta: PageMeta = {
    title: exhibit.title,
    ...(exhibit.summary ? { description: valueText(exhibit.summary) } : {}),
    ...(ogImageForExhibit(exhibit) ? { ogImage: ogImageForExhibit(exhibit)! } : {}),
    ...at(opts.baseUrl, `${exhibit.slug}/index.html`, "canonical"),
    ogType: "article",
    jsonLd,
    csl: exhibitCsl,
  };
  return pageShell(`${exhibit.title} — archival text`, parts.join("\n"), meta, undefined, TEXT_STYLE + (opts.ownReader ? TEXT_FONT_STYLE : ""), opts.ownReader ? `<link rel="stylesheet" href="../${TREE_VIEWER_DIR}/fonts.css">\n` : "");
}
