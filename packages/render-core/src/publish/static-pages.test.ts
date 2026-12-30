import { describe, it, expect } from "vitest";
import { publishLibrary } from "./site.js";
import { exhibitPageHtml, libraryPageHtml, readerParts, viewerShellHtml, treeViewerBase, type ReaderParts } from "./static-pages.js";
import { collectFiles } from "./snapshot.js";
import { MemoryFilesystem } from "../fs/memory.js";
import { readText } from "../fs/test-read.js";
import { seedWritableFs } from "../fs/conformance.js";
import { appendNew, appendEdit, appendDelete } from "../spine/log.js";
import { asClientId, asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import type { Library } from "../model/model.js";
import type { AnnotationLog } from "../wadm/types.js";

// THE FROZEN CONTRACT (ADR-0014 / archie-linkability Q-2, written RED before the emitter exists):
// publishLibrary makes the published artifact SELF-DESCRIBING — static HTML with per-note anchors
// (the durable ref `{slug}/index.html#note-<logicalId>`). The anchor grammar freezes the day a
// citation circulates; this corpus is the contract, the implementation follows it.

const BASE = "https://u.gh.io/lib/";
const alice = asClientId("alice");

/** Without what each element with words of the library has for its direction and its language. */
const bare = (html: string) => html.replace(/ (?:dir="auto"|lang="[^"]*")|<\/?bdi>/g, "");

// Targets matching publish's canvas IRI grammar + one exhibit-level (non-canvas) note.
const canvas = (slug: string, objId: string) => ({ type: "SpecificResource" as const, source: `${BASE}${slug}/canvas/${objId}` });

function fixture() {
  let log: AnnotationLog = [];
  let r = appendNew(log, { target: canvas("a", "o1"), body: { type: "TextualBody", value: "First note **bold** words" }, lastEditor: alice, modifiedAt: "t1", now: 1 });
  log = r.log;
  const l1 = r.record.logicalId;
  r = appendNew(log, { target: canvas("a", "o1"), body: { type: "TextualBody", value: "<script>alert(1)</script> hostile <img src=x onerror=alert(2)>" }, lastEditor: alice, modifiedAt: "t2", now: 2, reading: "cipher" });
  log = r.log;
  const l2 = r.record.logicalId;
  r = appendNew(log, { target: `${BASE}a/manifest.json`, body: { type: "TextualBody", value: "Curatorial exhibit-level prose" }, lastEditor: alice, modifiedAt: "t3", now: 3 });
  log = r.log;
  const l3 = r.record.logicalId;
  // A deleted note: must NOT appear on the page (heads projection excludes tombstones).
  r = appendNew(log, { target: canvas("a", "o1"), body: { type: "TextualBody", value: "DELETED-WORDS-MUST-NOT-APPEAR" }, lastEditor: alice, modifiedAt: "t4", now: 4 });
  log = appendDelete(r.log, r.record.logicalId, { lastEditor: alice, modifiedAt: "t5", now: 5 }).log;

  const library: Library = {
    id: asLibraryId("lib"),
    title: "The Library",
    summary: "A library summary",
    requiredStatement: { label: "Attribution", value: "Library credit line — Beinecke" },
    exhibits: [
      {
        id: asExhibitId("exA"), slug: "a", title: "Exhibit Alpha", summary: "Alpha summary",
        rights: "https://creativecommons.org/licenses/by/4.0/",
        requiredStatement: { label: "Attribution", value: "Alpha exhibit credit" },
        objects: [{ id: asObjectId("o1"), source: "https://img/a.jpg", label: "Folio 1", width: 10, height: 10 }],
        readings: [{ id: "cipher", name: "Cipher", colour: "#aa3333" }],
      },
      { id: asExhibitId("exB"), slug: "b", title: "Exhibit Beta", objects: [] },
    ],
  };
  const logs: Record<string, AnnotationLog> = { exA: log, exB: [] };
  return { library, getLog: (id: string) => logs[id] ?? [], l1, l2, l3 };
}

async function publishToMem(opts: Record<string, unknown> = {}) {
  const { library, getLog, l1, l2, l3 } = fixture();
  const fs = new MemoryFilesystem();
  await publishLibrary(fs, library, getLog, { baseUrl: BASE, ...opts });
  return { fs, l1, l2, l3 };
}

describe("static pages — the self-describing artifact (ADR-0014, frozen contract)", () => {
  it("emits index.html and {slug}/index.html for every exhibit", async () => {
    const { fs } = await publishToMem();
    expect(await readText(fs, ["index.html"])).toContain("The Library");
    expect(await readText(fs, ["a", "index.html"])).toContain("Exhibit Alpha");
    expect(await readText(fs, ["b", "index.html"])).toContain("Exhibit Beta");
  });

  it("anchors EVERY head note — base, reading-scoped, and non-canvas targets — as note-<logicalId>", async () => {
    const { fs, l1, l2, l3 } = await publishToMem();
    const html = await readText(fs, ["a", "index.html"]);
    expect(html).toContain(`id="note-${l1}"`);
    expect(html).toContain(`id="note-${l2}"`); // reading-scoped: FULL heads projection, not base-only
    expect(html).toContain(`id="note-${l3}"`); // exhibit-level prose: anchored too
    expect(html).toContain("First note");
    expect(html).toContain("Curatorial exhibit-level prose");
  });

  it("logicalIds are anchor-safe (the ULID charset assertion the grammar relies on)", async () => {
    const { l1, l2, l3 } = await publishToMem();
    for (const id of [l1, l2, l3]) expect(id).toMatch(/^[0-9A-Za-z_-]+$/);
  });

  it("a hostile body arrives ENTITY-ESCAPED under the default renderer (the XSS boundary)", async () => {
    const { fs } = await publishToMem();
    const html = await readText(fs, ["a", "index.html"]);
    // No EXECUTABLE script from a body (the JSON-LD `application/ld+json` block is inert data, not JS).
    expect(html).not.toMatch(/<script(?![^>]*type="application\/ld\+json")/);
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<img src=x");
  });

  it("a tombstoned note's words do NOT appear (heads projection, not the raw log)", async () => {
    const { fs } = await publishToMem();
    expect(await readText(fs, ["a", "index.html"])).not.toContain("DELETED-WORDS-MUST-NOT-APPEAR");
  });

  it("renders the MUST-display credit (requiredStatement) at each level", async () => {
    const { fs } = await publishToMem();
    expect(await readText(fs, ["index.html"])).toContain("Library credit line — Beinecke");
    expect(await readText(fs, ["a", "index.html"])).toContain("Alpha exhibit credit");
  });

  it("names the note's Reading beside it (interpretation context survives archiving)", async () => {
    const { fs } = await publishToMem();
    expect(await readText(fs, ["a", "index.html"])).toContain("Cipher");
  });

  it("sitemap.txt lists exactly the emitted pages, library first then exhibits in order", async () => {
    const { fs } = await publishToMem();
    expect(await readText(fs, ["sitemap.txt"])).toBe(`${BASE}index.html\n${BASE}a/index.html\n${BASE}b/index.html\n`);
  });

  it("is idempotent — republishing the SAME library/log produces byte-identical pages", async () => {
    const { library, getLog } = fixture();
    const fs1 = new MemoryFilesystem();
    const fs2 = new MemoryFilesystem();
    await publishLibrary(fs1, library, getLog, { baseUrl: BASE });
    await publishLibrary(fs2, library, getLog, { baseUrl: BASE });
    expect(await readText(fs1, ["a", "index.html"])).toBe(await readText(fs2, ["a", "index.html"]));
    expect(await readText(fs1, ["index.html"])).toBe(await readText(fs2, ["index.html"]));
  });

  it("links out to the interactive Viewer when viewerBase is supplied (and omits it otherwise)", async () => {
    const { fs, l1 } = await publishToMem({ viewerBase: "https://host/viewer/" });
    const html = await readText(fs, ["a", "index.html"]);
    expect(html).toContain(`https://host/viewer/#/a/a/${l1}`); // per-note interactive ref
    expect(html).toContain('href="https://host/viewer/#/a"'); // exhibit-level link
    const bare = await readText((await publishToMem()).fs, ["a", "index.html"]);
    expect(bare).not.toContain("https://host/viewer/");
  });

  it("an injected renderBody is used for note bodies (the A3 pipeline seam) — chrome stays escaped", async () => {
    const { fs, l1 } = await publishToMem({ renderBody: (md: string) => `<em data-injected>${md.length}</em>` });
    const html = await readText(fs, ["a", "index.html"]);
    expect(html).toContain("<em data-injected>"); // bodies went through the injected renderer
    expect(html).toContain(`id="note-${l1}"`); // grammar unchanged by the renderer choice
    expect(bare(html)).toContain("<h1>Exhibit Alpha</h1>"); // chrome (titles/credits) never passes through renderBody
  });

  it("the landing page links every exhibit page (the human entry the data repo never had)", async () => {
    const { fs } = await publishToMem();
    const html = await readText(fs, ["index.html"]);
    expect(html).toContain('href="a/index.html"');
    expect(html).toContain('href="b/index.html"');
    expect(html).toContain("A library summary");
  });
});

// SEO surface (Task 2 / decision Q-8): every published page is self-describing to a crawler/social
// unfurl — Open Graph + Twitter card + a canonical link + schema.org JSON-LD. The JSON-LD is HONEST:
// it maps ONLY fields the model actually carries (no fabricated author), and image dimensions are the
// REAL numeric pixels. All emitted URLs are ABSOLUTE (canonical origin + path = the publish baseUrl).
describe("SEO meta — og/twitter/canonical + schema.org JSON-LD (Q-8)", () => {
  const jsonLd = (html: string): unknown => {
    const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    if (!m) throw new Error("no JSON-LD script found");
    return JSON.parse(m[1]!);
  };

  it("the exhibit page carries og:title, og:type, an ABSOLUTE og:image, twitter:card and a canonical link", async () => {
    const { fs } = await publishToMem();
    const html = await readText(fs, ["a", "index.html"]);
    expect(html).toContain('property="og:title"');
    expect(html).toContain('property="og:type"');
    expect(html).toMatch(/property="og:image" content="https?:\/\/[^"]+"/);
    expect(html).toContain('name="twitter:card"');
    expect(html).toMatch(new RegExp(`<link rel="canonical" href="${BASE}a/index.html"`));
  });

  it("the exhibit page emits a CreativeWork with license, creditText, datePublished and a numeric-dim ImageObject — and NO author", async () => {
    const { fs } = await publishToMem({ publishedAt: "2026-06-20T00:00:00.000Z" });
    const ld = jsonLd(await readText(fs, ["a", "index.html"])) as Record<string, unknown>;
    expect(ld["@type"]).toBe("CreativeWork");
    expect(ld["name"]).toBe("Exhibit Alpha");
    expect(ld["license"]).toBe("https://creativecommons.org/licenses/by/4.0/");
    expect(ld["creditText"]).toBe("Alpha exhibit credit");
    expect(ld["datePublished"]).toBe("2026");
    expect(ld).not.toHaveProperty("author");
    const img = (ld["image"] ?? (ld["hasPart"] as unknown[])?.[0]) as Record<string, unknown>;
    expect(img["@type"]).toBe("ImageObject");
    expect(img["width"]).toBe(10);
    expect(img["height"]).toBe(10);
    expect(img["contentUrl"]).toBe("https://img/a.jpg");
  });

  it("the citation has the year of the website, and none when that is not known", async () => {
    const cited = async (fs: MemoryFilesystem, at: string[]) => (await readText(fs, at)).match(/<meta name="(?:citation_|DC\.)[^>]*>|<details class="cite">[^]*?<\/details>/g)!.join("\n");
    const dated = (await publishToMem({ publishedAt: "2026-06-20T00:00:00.000Z" })).fs, undated = (await publishToMem()).fs;
    for (const at of [["index.html"], ["a", "index.html"]]) {
      expect(await cited(dated, at)).toContain("2026");
      expect(await cited(undated, at)).not.toMatch(/\b20\d\d\b/);
    }
    expect(JSON.parse(await readText(dated, ["archie.json"])).publishedAt).toBe("2026-06-20T00:00:00.000Z");
    expect(JSON.parse(await readText(undated, ["archie.json"]))).not.toHaveProperty("publishedAt");
  });

  it("a second publish in the same year changes only the date in archie.json", async () => {
    const { library, getLog } = fixture();
    const tree = async (publishedAt: string) => {
      const fs = new MemoryFilesystem();
      await publishLibrary(fs, library, getLog, { baseUrl: BASE, publishedAt });
      return collectFiles(await fs.root());
    };
    const first = await tree("2026-01-02T10:00:00.000Z"), second = await tree("2026-12-28T10:00:00.000Z"), next = await tree("2027-01-01T00:00:00.000Z");
    const differ = (a: typeof first, b: typeof first) => Object.keys(a).filter((path) => JSON.stringify(a[path]) !== JSON.stringify(b[path]));
    expect(differ(first, second)).toEqual(["archie.json"]);
    expect(differ(first, next)).toEqual(expect.arrayContaining(["index.html", "a/index.html"]));
  });

  // Archie-5a15 defect 1. The page and the manifest are two projections of ONE exhibit, and they were
  // built from different objects: site.ts handed the static page the pre-rewrite working model while
  // the manifest was built from the published projection. So the shipped page advertised a
  // `/assets/…` contentUrl — a path that exists only inside the author's OPFS — to every crawler.
  // The ImageObject test above covers an EXTERNAL source, which publish never rewrites, so it cannot see this.
  it("an IMPORTED object's contentUrl is the PUBLISHED url, and agrees with the manifest byte for byte", async () => {
    const fs = new MemoryFilesystem();
    const exC = {
      id: asExhibitId("exC"), slug: "c", title: "C",
      objects: [{ id: asObjectId("o1"), source: "/assets/photo.jpg", label: "Imported", width: 4, height: 4 }],
    };
    await publishLibrary(fs, { id: asLibraryId("lib"), title: "L", exhibits: [exC] }, () => [], {
      baseUrl: BASE, getAsset: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    });
    const html = await readText(fs, ["c", "index.html"]);
    const ld = jsonLd(html) as Record<string, unknown>;
    const img = (ld["image"] ?? (ld["hasPart"] as unknown[])?.[0]) as Record<string, unknown>;

    expect(img["contentUrl"]).toBe(`${BASE}c/assets/photo.jpg`);
    // The working path must be GONE from the whole page, not merely absent from this one field.
    expect(html).not.toContain('"/assets/photo.jpg"');

    // …and it must equal what the manifest says. Two projections of one exhibit that disagree is the
    // shape of this bug; pinning them together is what stops it recurring in a different field.
    const manifest = JSON.parse(await readText(fs, ["c", "manifest.json"]));
    expect(JSON.stringify(manifest)).toContain(img["contentUrl"] as string);
  });

  // Archie-5a15 defect 2. Both static pages advertised `${baseUrl}og-card.png`; nothing in this repo
  // has ever written that file, and it 404'd on the live site. The tag is now emitted only when there
  // is a real image, and the twitter card type degrades with it — `summary_large_image` over a
  // missing image renders nothing at all.
  it("omits og:image entirely (and downgrades the twitter card) when the tree carries no image", async () => {
    const fs = new MemoryFilesystem();
    const exN = { id: asExhibitId("exN"), slug: "n", title: "No pictures", objects: [] };
    await publishLibrary(fs, { id: asLibraryId("lib"), title: "L", exhibits: [exN] }, () => [], { baseUrl: BASE });

    for (const page of [["n", "index.html"], ["index.html"]]) {
      const html = await readText(fs, page);
      expect(html, `${page.join("/")} still advertises an og:image`).not.toContain('property="og:image"');
      expect(html, `${page.join("/")} still advertises a twitter:image`).not.toContain('name="twitter:image"');
      expect(html).toContain('name="twitter:card" content="summary"');
      // The phantom file, by name — the regression this ticket is actually about.
      expect(html).not.toContain("og-card.png");
    }
  });

  it("the library page emits a CollectionPage with one hasPart entry per exhibit", async () => {
    const { fs } = await publishToMem();
    const ld = jsonLd(await readText(fs, ["index.html"])) as Record<string, unknown>;
    expect(ld["@type"]).toBe("CollectionPage");
    expect(Array.isArray(ld["hasPart"])).toBe(true);
    expect((ld["hasPart"] as unknown[]).length).toBe(2);
  });

  it("emits sitemap.xml — well-formed, one <loc> per page (library root + each exhibit), ABSOLUTE, with <lastmod>", async () => {
    const { fs } = await publishToMem({ publishedAt: "2026-06-20T00:00:00.000Z" });
    const xml = await readText(fs, ["sitemap.xml"]);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
    expect(locs).toEqual([`${BASE}index.html`, `${BASE}a/index.html`, `${BASE}b/index.html`]);
    expect(xml).toContain("<lastmod>2026</lastmod>");
  });
});

// V110: the archival page (ADR-0014) had no concept of a section, so a narrative exhibit's authored
// prose — the argument the notes are evidence FOR — never reached the durable artifact.
describe("exhibitPageHtml — the narrative reaches the archival page (V110)", () => {
  const withSections = {
    id: "ex-1", slug: "walk", title: "A walk", objects: [],
    sections: [
      { id: "s1", title: "First part", objectId: "o1", prose: "herbal: a plant to a page" },
      { id: "s2", title: "Second part", objectId: "o1" },
    ],
  } as unknown as Parameters<typeof exhibitPageHtml>[0];

  it("renders each section's title and prose", () => {
    const html = exhibitPageHtml(withSections, [], { baseUrl: "https://x/", viewerBase: "https://v/" });
    expect(html).toContain("First part");
    expect(html).toContain("herbal: a plant to a page");
    expect(html).toContain("Second part");
  });

  it("deep-links each section on the cite ladder's section rung", () => {
    const html = exhibitPageHtml(withSections, [], { baseUrl: "https://x/", viewerBase: "https://v/" });
    expect(html).toContain("https://v/#/walk/s/s1");
  });

  it("says nothing about a narrative when the exhibit has no sections", () => {
    const plain = { id: "ex-2", slug: "grid", title: "Grid", objects: [] } as unknown as Parameters<typeof exhibitPageHtml>[0];
    expect(exhibitPageHtml(plain, [], { baseUrl: "https://x/" })).not.toContain("The narrative");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// V103 / V104 (Archie-a5b1) — the rights ladder and the Dublin Core rows reach the archival page.
//
// Its OWN fixture, deliberately: the file's shared `fixture()` is consumed by twenty assertions
// including a byte-identical-idempotency one, so it is not reshaped for one test. These call the
// builders directly, as the V110 block above does.
// ─────────────────────────────────────────────────────────────────────────────
describe("the rights ladder reaches the archival page (V103/V104)", () => {
  const exhibit = {
    id: "ex-r", slug: "r", title: "Rights Exhibit", summary: "sum",
    rights: "http://creativecommons.org/licenses/by/4.0/",
    requiredStatement: { label: "Source", value: "EXHIBIT-CREDIT-LINE" },
    metadata: [
      { property: "dcterms:subject", value: "EXHIBIT-SUBJECT" },
      { property: "dcterms:creator", value: "Ada" },
      { property: "dcterms:creator", value: "Grace" },
      { property: "dcterms:title", value: "EXCLUDED-COLLIDES-WITH-NATIVE-TITLE" },
      { property: "dcterms:date", value: "   " },
    ],
    objects: [
      {
        id: "o1", source: "https://img/1.jpg", label: "Folio One",
        rights: "http://creativecommons.org/publicdomain/mark/1.0/",
        requiredStatement: { label: "Held by", value: "OBJECT-CREDIT-LINE" },
        metadata: [{ property: "dcterms:provenance", value: "OBJECT-PROVENANCE" }],
      },
      { id: "o2", source: "https://img/2.jpg", label: "BARE-OBJECT-NO-RIGHTS" },
    ],
  } as unknown as Parameters<typeof exhibitPageHtml>[0];

  const html = () => exhibitPageHtml(exhibit, [], { baseUrl: "https://x/" });

  it("prints the exhibit's Dublin Core rows as a finding-aid <dl>", () => {
    const h = html();
    expect(h).toContain("<dl class=\"meta\">");
    expect(bare(h)).toContain("<dt>Tags</dt><dd>EXHIBIT-SUBJECT</dd>");
  });

  it("prints the OBJECT's own rows under the object's heading — the level where the licence actually lives", () => {
    const h = html();
    // Ordering is the assertion, not mere presence: a hoisted block at the top of the page would
    // contain the same string and could not say WHICH item the statement is about.
    const heading = h.indexOf(">Folio One</h2>");
    expect(heading, "the object heading must render even though it carries no notes").toBeGreaterThan(-1);
    const provenance = h.indexOf("OBJECT-PROVENANCE");
    expect(provenance).toBeGreaterThan(heading);
    expect(h.indexOf("OBJECT-CREDIT-LINE")).toBeGreaterThan(heading);
  });

  it("renders the licence as VISIBLE linked text at both levels, not only as JSON-LD `license`", () => {
    const h = html();
    // `rel="license"` cannot appear inside the JSON-LD object, so this fails against the old code
    // (which emitted the URI only into `jsonLd.license`) and against any regression back to it.
    expect(h).toContain('<a rel="license" href="http://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>');
    expect(h).toContain('<a rel="license" href="http://creativecommons.org/publicdomain/mark/1.0/">Public Domain Mark 1.0</a>');
  });

  it("prints the words and the links of a value with HTML, and no HTML of the museum", () => {
    const link = (to: string, words: string) => `<p>See <a onclick="bad()" href="${to}">${words}</a> &amp; ask</p>`;
    const h = exhibitPageHtml({ ...exhibit, summary: link("https://a.example/s", "the summary"), requiredStatement: { label: "Source", value: link("https://a.example/c", "the credit") },
      metadata: [{ label: "Homepage", value: link("https://a.example/m", "the record") }, { label: "Note", value: link("javascript:bad()", "no link") }] }, [], { baseUrl: "https://x/" });
    expect(bare(h)).toContain('<p>See <a href="https://a.example/s">the summary</a> &amp; ask</p>');
    expect(bare(h)).toContain('<p class="credit">Source: See <a href="https://a.example/c">the credit</a> &amp; ask</p>');
    expect(bare(h)).toContain('<dt>Homepage</dt><dd>See <a href="https://a.example/m">the record</a> &amp; ask</dd>');
    expect(bare(h)).toContain("<dt>Note</dt><dd>See no link &amp; ask</dd>");
    expect(h).toContain('<meta name="description" content="See the summary &amp; ask">');
    expect(h).toContain('"creditText":"See the credit & ask"');
    expect(h).not.toMatch(/bad\(|&lt;p/);
  });

  it("links a licence OUTSIDE the approved vocabulary as its own URI rather than dropping it", () => {
    // `licenseLabel` falls back to the URI itself for a licence it does not know. A reader still gets
    // a resolvable link; what they must never get is silence.
    const own = {
      ...(exhibit as unknown as Record<string, unknown>),
      rights: "https://example.org/our-terms/",
      metadata: [],
    } as unknown as Parameters<typeof exhibitPageHtml>[0];
    const h = exhibitPageHtml(own, [], { baseUrl: "https://x/" });
    expect(h).toContain('<a rel="license" href="https://example.org/our-terms/">https://example.org/our-terms/</a>');
  });

  it("prints a licence that is no web address as text: a library can come from a stranger", () => {
    const own = { ...(exhibit as unknown as Record<string, unknown>), rights: "javascript:alert(1)", objects: [] } as unknown as Parameters<typeof exhibitPageHtml>[0];
    const h = exhibitPageHtml(own, [], { baseUrl: "https://x/" });
    expect(h).toContain('<p class="credit">Licence: javascript:alert(1)</p>');
    expect(h).not.toContain('href="javascript:');
  });

  it("goes through the metadataRows projection — repeats merge, excluded and blank entries drop", () => {
    const h = html();
    // Merged repeat, delimited (two stacked values read as one without it).
    expect(bare(h)).toContain("<dt>Creator</dt><dd>Ada; Grace</dd>");
    // `dcterms:title` collides with the native title already on the page; `dcterms:date` is blank.
    expect(h).not.toContain("EXCLUDED-COLLIDES-WITH-NATIVE-TITLE");
    expect(h).not.toContain("<dt>Date</dt>");
  });

  it("names an object with neither notes nor rights: the page promises the full text", () => {
    expect(bare(html())).toContain('<h2 id="object-o2">BARE-OBJECT-NO-RIGHTS</h2>');
  });

  it("entity-escapes a hostile metadata value (the same XSS floor as note bodies)", () => {
    const hostile = {
      ...(exhibit as unknown as Record<string, unknown>),
      metadata: [{ property: "dcterms:provenance", value: "<script>alert(1)</script>" }],
    } as unknown as Parameters<typeof exhibitPageHtml>[0];
    const h = exhibitPageHtml(hostile, [], { baseUrl: "https://x/" });
    expect(h).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(h).not.toContain("<script>alert(1)</script>");
  });

  it("the library page carries the library's own credit, licence and rows", () => {
    const library = {
      id: "lib", title: "L", summary: "s",
      rights: "http://rightsstatements.org/vocab/InC/1.0/",
      requiredStatement: { label: "Attribution", value: "LIBRARY-CREDIT-LINE" },
      metadata: [{ property: "dcterms:publisher", value: "LIBRARY-PUBLISHER" }],
      exhibits: [],
    } as unknown as Library;
    const h = libraryPageHtml(library, { baseUrl: "https://x/" });
    expect(h).toContain("LIBRARY-CREDIT-LINE");
    expect(h).toContain('<a rel="license" href="http://rightsstatements.org/vocab/InC/1.0/">In Copyright</a>');
    expect(bare(h)).toContain("<dt>Publisher</dt><dd>LIBRARY-PUBLISHER</dd>");
  });
});

// Archie-a1d4 — the note's BIOGRAPHY on the archival page. Version-anchored citation needs prior
// versions to be addressable in the artifact itself, not only in the JSON sidecar beside it.
describe("version block — the note's biography (Archie-a1d4)", () => {
  /** A library whose single note has been edited twice: v1 → v2 → v3 (the head). */
  async function publishEditedNote(who = alice): Promise<{ fs: MemoryFilesystem; lid: string }> {
    let log: AnnotationLog = [];
    const a = appendNew(log, { target: canvas("a", "o1"), body: { type: "TextualBody", value: "draft" }, lastEditor: who, modifiedAt: "2026-01-01T00:00:00.000Z", now: 1 });
    log = a.log;
    const lid = a.record.logicalId;
    log = appendEdit(log, lid, { body: { type: "TextualBody", value: "second" }, lastEditor: who, modifiedAt: "2026-02-02T00:00:00.000Z", now: 2 }).log;
    log = appendEdit(log, lid, { body: { type: "TextualBody", value: "final reading" }, lastEditor: who, modifiedAt: "2026-03-03T00:00:00.000Z", now: 3 }).log;

    const library: Library = {
      id: asLibraryId("lib"), title: "L",
      exhibits: [{ id: asExhibitId("exA"), slug: "a", title: "A", objects: [{ id: asObjectId("o1"), source: "https://img/a.jpg", label: "F1", width: 4, height: 4 }] }],
    };
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, library, () => log, { baseUrl: BASE });
    return { fs, lid };
  }

  it("lists every PRIOR version under a durable anchor, and not the head", async () => {
    const { fs, lid } = await publishEditedNote();
    const html = await readText(fs, ["a", "index.html"]);
    expect(html).toContain(`<li id="note-${lid}@v1"`);
    expect(html).toContain(`<li id="note-${lid}@v2"`);
    expect(html).not.toContain(`<li id="note-${lid}@v3"`); // the head is the article itself
    expect(html).toContain("2 earlier versions");
  });

  it("names nobody for a version whose author gave no name", async () => {
    const named = await publishEditedNote(), html = await readText(named.fs, ["a", "index.html"]);
    expect(html).toContain('<bdi class="editor">alice</bdi>');
    const none = await publishEditedNote(asClientId("anonymous")), other = await readText(none.fs, ["a", "index.html"]);
    expect(other).toContain("2 earlier versions");
    expect(other).not.toContain("anonymous");
  });

  it("carries each version's date, and NOT its superseded body", async () => {
    const { fs } = await publishEditedNote();
    const html = await readText(fs, ["a", "index.html"]);
    expect(html).toContain('<time datetime="2026-01-01T00:00:00.000Z">');
    expect(html).toContain('<time datetime="2026-02-02T00:00:00.000Z">');
    // The current reading is on the page; the superseded ones are one dereference away, in the
    // history sidecar. Reprinting them would bury the note under its own history.
    expect(html).toContain("final reading");
    expect(html).not.toContain("second");
    expect(html).not.toContain(">draft<");
  });

  it("is ADDITIVE: the frozen #note-<logicalId> anchor still resolves to the article", async () => {
    const { fs, lid } = await publishEditedNote();
    const html = await readText(fs, ["a", "index.html"]);
    // decision P-1: the anchor grammar is frozen. The block appends INSIDE the article, so the
    // article keeps its id and every existing citation still lands on the same element.
    expect(html).toContain(`<article id="note-${lid}">`);
    const article = html.slice(html.indexOf(`<article id="note-${lid}">`));
    const end = article.indexOf("</article>");
    expect(article.slice(0, end)).toContain('<details class="versions">');
  });

  it("ZERO JS: the disclosure is a native <details>, so it opens with scripting off", async () => {
    const { fs } = await publishEditedNote();
    const html = await readText(fs, ["a", "index.html"]);
    expect(html).toContain("<summary>2 earlier versions</summary>");
    expect(html).not.toMatch(/<script(?![^>]*type="application\/ld\+json")/); // the only script tag is the inert JSON-LD one
  });

  it("a NEVER-EDITED note gets no block at all (v1 has no biography to tell)", async () => {
    const { fs } = await publishToMem();
    const html = await readText(fs, ["a", "index.html"]);
    expect(html).not.toContain('<details class="versions">');
  });
});

// Archie-321c — machine-citable. `citation_*` (Google Scholar's names) and `DC.*` are what a
// reference manager's page translator actually reads; neither OpenGraph nor schema.org JSON-LD gives
// Zotero an item type + author + date. The governing rule everywhere here is VALIDATE-AND-OMIT.
describe("machine-citable head + cite block + CITATION.cff (Archie-321c)", () => {
  const withCreator = (creator: string): Library => ({
    id: asLibraryId("lib"), title: "The Library",
    requiredStatement: { label: "Attribution", value: "Beinecke" },
    rights: "https://creativecommons.org/licenses/by/4.0/",
    metadata: [
      { property: "dcterms:creator", value: creator },
      { property: "dcterms:date", value: "ca. 1404-1438" },
      { property: "dcterms:publisher", value: "Yale University" },
    ],
    exhibits: [{ id: asExhibitId("exA"), slug: "a", title: "Exhibit Alpha", objects: [],
      metadata: [{ property: "dcterms:creator", value: creator }] }],
  });

  async function pub(library: Library): Promise<MemoryFilesystem> {
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, library, () => [], { baseUrl: BASE });
    return fs;
  }

  it("emits citation_* and DC.* tags on the exhibit page", async () => {
    const html = await readText(await pub(withCreator("Lovelace, Ada")), ["a", "index.html"]);
    expect(html).toContain('<meta name="citation_title" content="Exhibit Alpha">');
    expect(html).toContain('<meta name="citation_author" content="Lovelace, Ada">');
    expect(html).toContain('<meta name="DC.creator" content="Lovelace, Ada">');
    expect(html).toContain('<meta name="citation_public_url" content="https://u.gh.io/lib/a/index.html">');
  });

  it("an UNKNOWN author is OMITTED, never 'Anonymous' — a fabricated attribution is the worse error", async () => {
    const { fs } = await publishToMem(); // the base fixture records no dcterms:creator
    const html = await readText(fs, ["a", "index.html"]);
    expect(html).toContain('<meta name="citation_title"'); // the citable head is still there
    expect(html).not.toContain('name="citation_author"');
    expect(html).not.toContain("Anonymous");
  });

  it("the cite block renders APA, Chicago and BibTeX from ONE csl item, with zero JS", async () => {
    const html = await readText(await pub(withCreator("Ada Lovelace")), ["a", "index.html"]);
    expect(html).toContain('<details class="cite">');
    expect(html).toContain("<summary>Cite this exhibit</summary>");
    expect(html).toContain("<dt>APA</dt>");
    expect(html).toContain("<dt>BibTeX</dt>");
    expect(html).toContain("@misc{"); // a real BibTeX entry, not a label
    expect(html).toContain("url = {https://u.gh.io/lib/a/index.html}");
    // All three name the same author — they are projections of one item, so they cannot disagree.
    const start = html.indexOf('<details class="cite">');
    const cite = html.slice(start, html.indexOf("</details>", start));
    expect(cite).toContain("<dt>Chicago</dt>");
    expect(cite.match(/Lovelace/g)).toHaveLength(3);
  });

  it("writes a CITATION.cff when the library records a creator", async () => {
    const cff = await readText(await pub(withCreator("Lovelace, Ada")), ["CITATION.cff"]);
    expect(cff).toContain("cff-version: 1.2.0");
    expect(cff).toContain('family-names: "Lovelace"');
    expect(cff).toContain('given-names: "Ada"');
    expect(cff).toContain('license-url: "https://creativecommons.org/licenses/by/4.0/"');
    // A year alone cannot make a CFF date — inventing Jan 1 is the half-record this refuses.
    expect(cff).not.toContain("date-released");
  });

  it("an INSTITUTIONAL creator becomes a CFF entity (name:), not a person", async () => {
    const cff = await readText(await pub(withCreator("Beinecke Rare Book Library")), ["CITATION.cff"]);
    expect(cff).toContain('- name: "Beinecke Rare Book Library"');
    expect(cff).not.toContain("family-names");
  });

  it("writes NO CITATION.cff at all when there is no creator — an invalid one is worse than none", async () => {
    const { fs } = await publishToMem();
    await expect(readText(fs, ["CITATION.cff"])).rejects.toThrow();
  });
});

describe("the tree's own viewer shell (Archie-e09d)", () => {
  const shellLib: Library = { id: asLibraryId("lib"), title: 'A "quoted" <library>', exhibits: [] };

  it("addresses the viewer from the page's own depth", () => {
    expect(treeViewerBase(0)).toBe("viewer.html"); // the library landing, at the tree root
    expect(treeViewerBase(1)).toBe("../viewer.html"); // an exhibit page, one directory down
  });

  it("resolves BOTH its library base and its route at runtime, so the tree stays portable", () => {
    const html = viewerShellHtml(shellLib);
    // The base is the directory this document was actually served from — never a baked origin, which
    // is the whole point: move the tree and it still opens its own library.
    expect(html).toContain('setAttribute("src", new URL(".", location.href).href)');
    expect(html).not.toContain("https://");
    // `viewer.html#/{slug}` deep-links, and the browser's Back works: the page's address is the reader's.
    expect(html).toContain("<archie-viewer whole-page>");
    // The bundle is loaded relative to the shell, so `_viewer/`'s sibling chunks resolve beside it.
    expect(html).toContain('src="./_viewer/archie-viewer.js"');
  });

  it("also tells the place to an old reader script, which does not know `whole-page`", () => {
    const targetFor = (hash: string) => {
      const set: Record<string, string> = {};
      const document = { querySelector: () => ({ setAttribute: (name: string, value: string) => { set[name] = value; } }), createElement: () => ({}), head: { appendChild() {} } };
      const script = /<script>\n([\s\S]*?)<\/script>/.exec(viewerShellHtml(shellLib))![1]!;
      new Function("document", "location", "addEventListener", script)(document, { href: `https://example.org/lib/viewer.html${hash}`, protocol: "https:", hash }, () => {});
      return set["target"];
    };
    expect(targetFor("#/voynich/o/x")).toBe("#/voynich/o/x");
    expect(targetFor("")).toBeUndefined();
  });

  it("asks for the library's two files before the viewer's code has arrived", () => {
    const html = viewerShellHtml(shellLib);
    const head = html.slice(0, html.indexOf("</head>"));
    // `crossorigin` makes the preload match the viewer's own fetch. Without it the file loads twice.
    for (const file of ["archie.json", "exhibits.json"]) expect(head).toContain(`<link rel="preload" href="${file}" as="fetch" crossorigin>`);
  });

  /** Run the page's own script for an address. `added` are the links it has added until now. */
  const openPage = (hash: string, parts?: ReaderParts, library = shellLib) => {
    const script = /<script>\n([\s\S]*?)<\/script>/.exec(viewerShellHtml(library, { parts }))![1]!;
    const added: Record<string, string>[] = [];
    const location = { href: `https://example.org/lib/viewer.html${hash}`, protocol: "https:", hash };
    let entryHasRun = () => {};
    const document = {
      querySelector: (what: string) => (what === "script[type=module]" ? { addEventListener: (type: string, run: () => void) => { if (type === "load") entryHasRun = run; } } : { setAttribute() {} }),
      createElement: () => ({}),
      head: { appendChild: (l: Record<string, string>) => added.push(l) },
    };
    const listeners: { type: string; run: (e: unknown) => void; capture: boolean }[] = [];
    new Function("document", "location", "addEventListener", script)(document, location, (type: string, run: (e: unknown) => void, capture = false) => listeners.push({ type, run, capture }));
    const fire = (type: string, e: object) => { for (const phase of [true, false]) for (const l of listeners) if (l.type === type && l.capture === phase) l.run(e); };
    return {
      added,
      /** The reader's first script has arrived and has run. */
      load() { entryHasRun(); },
      /** The visitor clicks on what stands in a link. The reader's own script does not run here, so the address stays. */
      click(href: string, how: object = {}, link: object = {}) {
        const a = { localName: "a", target: "", getAttribute: () => href, ...link };
        fire("click", { button: 0, composedPath: () => [{ localName: "img" }, a, { localName: "archie-viewer" }, {}], ...how });
      },
      /** The visitor presses a button, and the reader has written the address of what it opened. */
      press(opened: string) { location.hash = opened; fire("click", { button: 0, composedPath: () => [{ localName: "button" }, {}] }); },
      /** Back, Forward, or an address that the visitor typed. */
      move(to: string) { location.hash = to; fire("hashchange", {}); },
    };
  };
  const linksFor = (hash: string, parts?: ReaderParts, library?: Library) => openPage(hash, parts, library).added;
  /** The preloads of a page that has no list of scripts: data only. */
  const preloadsFor = (hash: string): string[] => {
    const added = linksFor(hash);
    for (const l of added) expect(l).toMatchObject({ rel: "preload", as: "fetch", crossOrigin: "" });
    return added.map((l) => l.href!);
  };

  it.each(["#/voynich", "#voynich", "#/voynich/o/x", "#/voynich?src=y"])("asks for the data of the exhibit that %s names", (hash) => {
    expect(preloadsFor(hash)).toEqual(["voynich/manifest.json", "voynich/readings.json"]);
  });

  it.each(["", "#", "#/", "#/..%2fx", "#/../x", "#//evil.example/x", "#/https://evil.example", "#/javascript:alert(1)", "#/caf%C3%A9", "#/Voynich", '#/"><img src=x>'])(
    "asks for nothing more when the address is %j", (hash) => { expect(preloadsFor(hash)).toEqual([]); },
  );

  const parts: ReaderParts = { start: ["chunk-S.js"], gallery: ["Gallery-G.js", "chunk-E.js"], exhibit: ["ExhibitView-E.js", "chunk-E.js"], item: ["Reader-R.js", "chunk-O.js"], story: ["NarrativeReader-N.js", "chunk-O.js"], notes: ["NotesPage-P.js"] };
  const scriptsIn = (links: Record<string, string>[]) => links.filter((l) => l.rel === "modulepreload").map((l) => l.href);
  const scriptsFor = (hash: string, library?: Library) => scriptsIn(linksFor(hash, parts, library));
  const [gallery, exhibit, item, story, notes] = [parts.gallery, parts.exhibit, parts.item, parts.story, parts.notes].map((names) => names.map((name) => `./_viewer/${name}`)) as [string[], string[], string[], string[], string[]];
  const data = (slug: string) => [`${slug}/manifest.json`, `${slug}/readings.json`];
  const told = (slug: string, more: object = {}) => ({ id: asExhibitId(slug), slug, title: slug, objects: [], sections: [{ id: "x", title: "X", objectId: "o" }], ...more });
  const withStories: Library = { ...shellLib, exhibits: [told("told"), told("grid", { sections: [] }), told("secret", { unlisted: true }), told("</script>Odd")] };

  it("names the reader's scripts in the head, before the one that asks for them", () => {
    const html = viewerShellHtml(shellLib, { parts });
    const link = '<link rel="modulepreload" href="./_viewer/chunk-S.js">';
    expect(html.indexOf(link)).toBeGreaterThan(0);
    expect(html.indexOf(link)).toBeLessThan(html.indexOf('<script type="module"'));
    expect(html.match(/<link rel="modulepreload"/g)).toHaveLength(1); // the others depend on the address
    expect(viewerShellHtml(shellLib)).not.toContain("modulepreload"); // no list, no guess
  });

  /** The visitor is at the gallery, which has its scripts. `added` are the links since. */
  const atGallery = (library: Library) => {
    const page = openPage("", parts, library);
    page.load();
    expect(page.added.splice(0).map((l) => l.href)).toEqual(gallery);
    return page;
  };

  it.each(["", "#", "#/", "#/?src=y"])("asks for the gallery's scripts, and no other, when the address is %j", (hash) => { expect(scriptsFor(hash)).toEqual(gallery); });
  it.each(["#", "#/", "#/?src=y"])("asks for the gallery's scripts at a click on a link to %j, and not before", (href) => {
    const page = openPage("#/grid", parts, withStories), before = page.added.length;
    expect(scriptsIn(page.added)).toEqual(exhibit);
    page.click(href);
    expect(page.added.slice(before).map((l) => l.href)).toEqual([gallery[0]]); // the other one came with the exhibit
  });
  it.each(["#/../x", "#//evil.example/o/x", "#/Voynich/o/x"])("asks for no script of an exhibit when the address is %j", (hash) => { expect(scriptsFor(hash)).toEqual([]); });
  it.each(["#/voynich", "#/voynich/items", "#/voynich/s/o", "#/voynich/a/", "#/voynich/o/", "#/voynich?src=/o/x"])("asks for an exhibit's scripts and not an item's for %s", (hash) => { expect(scriptsFor(hash)).toEqual(exhibit); });
  it.each(["#/voynich/o/x", "#voynich/o/x", "#/voynich/o/x?src=y"])("asks also for an item's scripts for %s", (hash) => { expect(scriptsFor(hash)).toEqual([...exhibit, ...item]); });

  it.each(["#/told", "#told", "#/told/", "#/told/s/x", "#/told/narrative", "#/told?src=y"])("asks also for a story's scripts for %s, where the exhibit has a story", (hash) => {
    expect(scriptsFor(hash, withStories)).toEqual([...exhibit, ...story]);
    expect(scriptsFor(hash.replace("told", "grid"), withStories)).toEqual(exhibit);
  });
  it.each([["#/told/notes", "notes"], ["#/told/items", "nothing more"], ["#/told/about", "nothing more"], ["#/told/a/", "nothing more"], ["#/told/o/x", "item"]])("asks not for the story's scripts for %s, but for: %s", (hash, more) => {
    expect(scriptsFor(hash, withStories)).toEqual([...exhibit, ...(more === "notes" ? notes : more === "item" ? item : [])]);
  });

  // These scripts are large. Before the reader's first script has run, the screen is empty, and they would hold it back.
  const o = (id: string, mediaType?: "sound") => ({ id: asObjectId(id), source: `${id}.x`, label: id, ...(mediaType ? { mediaType } : {}) });
  const many: Library = { ...shellLib, exhibits: [
    told("one", { sections: [], objects: [o("p")] }), told("told", { objects: [o("p")] }), told("grid", { sections: [], objects: [o("p"), o("q")] }),
    told("voices", { sections: [], objects: [o("p"), o("r", "sound")] }), told("voice", { sections: [], objects: [o("r", "sound")] }), told("secret", { sections: [], objects: [o("p")], unlisted: true }),
  ] };
  it.each([
    ["#/one", item], ["#one", item], ["#/one/", item], ["#/one?src=y", item], ["#/one/items", item], ["#/one/a/n1", item], ["#/grid/a/n1", item], ["#/grid/a/n1?xywh=1,2,3,4", item], ["#/told/a/n1", story],
    ["#/one/notes", []], ["#/one/about", []], ["#/grid", []], ["#/grid/items", []], ["#/grid/a/", []], ["#/told", []], ["#/told/items", []],
    ["#/voices/a/n1", []], ["#/voice", []], ["#/voice/a/n1", []], ["#/secret", []],
  ])("on the first page %s asks for the large scripts only when the reader's first script has run, and once: %j", (hash, later) => {
    const page = openPage(hash, parts, many), atOnce = [...exhibit, ...(hash.endsWith("/notes") ? notes : hash === "#/told" ? story : [])];
    expect(scriptsIn(page.added)).toEqual(atOnce);
    page.load();
    page.load();
    page.move(hash);
    expect(scriptsIn(page.added)).toEqual([...atOnce, ...later]);
  });
  it.each([["#/one", item], ["#/grid/a/n1", item], ["#/told/a/n1", story], ["#/voices/a/n1", []], ["#/voice", []], ["#/grid", []]])("a click on %s asks for them at once", (href, more) => {
    const page = atGallery(many);
    page.click(href);
    expect(scriptsIn(page.added)).toEqual([exhibit[0], ...more]);
  });

  it("does not name a hidden exhibit, and no address that can end the script", () => {
    const html = viewerShellHtml(withStories, { parts });
    expect(html).toContain('"told"');
    expect(html).not.toMatch(/secret|Odd/);
    expect(viewerShellHtml(many, { parts })).not.toContain("secret"); // it has one picture
  });

  it("asks at a click for all that the place needs, each file once, and for nothing before", () => {
    const page = atGallery(withStories);
    page.click("#/told");
    expect(page.added.map((l) => l.href)).toEqual([...data("told"), exhibit[0], ...story]); // the gallery had the other one
    page.click("#/told");
    page.click("#/told/s/x");
    expect(page.added).toHaveLength(data("told").length + 1 + story.length);
    page.click("#/grid/o/x"); // only what is new: another exhibit's data, and the item's script that the story did not have
    expect(page.added.slice(-3).map((l) => l.href)).toEqual([...data("grid"), item[0]]);
  });

  it.each([
    ["Ctrl", { ctrlKey: true }, {}], ["Shift", { shiftKey: true }, {}], ["Alt", { altKey: true }, {}], ["Meta", { metaKey: true }, {}], ["the middle button", { button: 1 }, {}],
    ["another tab as its target", {}, { target: "_blank" }], ["a script that has stopped it", { defaultPrevented: true }, {}],
  ])("asks for nothing at a click with %s: the place does not open here", (_name, how, link) => {
    const page = atGallery(withStories);
    page.click("#/told", how, link);
    expect(page.added).toEqual([]);
  });

  it.each(["", "https://evil.example/#/told", "//evil.example", "javascript:alert(1)", "#//evil.example/x", "#/..%2ftold", "#/%74old", "index.html"])("asks for nothing at a click on a link to %j", (href) => {
    const page = atGallery(withStories);
    page.click(href);
    expect(page.added).toEqual([]);
  });

  it("asks for an item's scripts when a button opened it, and for the exhibit that Back returns to", () => {
    const page = openPage("#/grid", parts, withStories);
    const before = page.added.length;
    page.press("#/grid/o/x");
    expect(page.added.slice(before).map((l) => l.href)).toEqual(item);
    page.move("#/told/notes");
    expect(page.added.slice(before + item.length).map((l) => l.href)).toEqual([...data("told"), ...notes]);
  });

  it("asks at a click for no item's scripts where the exhibit has a recording: a recording opens without them", () => {
    const voices: Library = { ...shellLib, exhibits: [told("voices", { sections: [], objects: [o("p"), o("r", "sound")] })] };
    const page = atGallery(voices);
    page.click("#/voices/o/r");
    expect(scriptsIn(page.added)).toEqual([exhibit[0]]);
    expect(scriptsFor("#/voices/o/p", voices)).toEqual([...exhibit, ...item]); // the first page: the reader itself asks for them there
  });

  it("asks at a click for the data only, when the reader has no list of its scripts", () => {
    const page = openPage("", undefined, withStories);
    page.click("#/told");
    expect(page.added.map((l) => l.href)).toEqual(data("told"));
  });

  it("reads the list of scripts from the reader's entry, and takes no list that is damaged", () => {
    const has = (name: string) => ["chunk-S.js", "ExhibitView-E.js", "chunk-E.js", "Reader-R.js", "chunk-O.js", "NarrativeReader-N.js", "NotesPage-P.js", "Gallery-G.js"].includes(name);
    const read = (list: string) => readerParts(`/*! Archie reader */\n/*parts ${list}*/\nimport"./chunk-S.js";`, has);
    expect(read(JSON.stringify(parts))).toEqual(parts);
    expect(readerParts('/*! Archie reader */\nimport"./chunk-S.js";', has)).toBeUndefined();
    for (const bad of [
      JSON.stringify(parts).slice(0, -3), "null", "[]", "{}", JSON.stringify({ ...parts, gallery: undefined }), JSON.stringify({ ...parts, item: undefined }), JSON.stringify({ ...parts, story: undefined }), JSON.stringify({ ...parts, notes: undefined }), JSON.stringify({ ...parts, item: "Reader-R.js" }), JSON.stringify({ ...parts, item: [1] }),
      JSON.stringify({ ...parts, item: ["Reader-GONE.js"] }), // a name that this reader does not have
    ]) expect(read(bad), bad).toBeUndefined();
    expect(readerParts(`/*parts ${JSON.stringify({ ...parts, start: ['"><script>.js'] })}*/`, () => true)).toBeUndefined();
  });

  it("escapes the library title into the document title", () => {
    expect(viewerShellHtml(shellLib)).toContain("<title>A &quot;quoted&quot; &lt;library&gt;</title>");
  });

  it("names the archival pages for a reader with no JavaScript", () => {
    // Zero-JS is a first-class audience here (ADR-0014); a blank page would strand them on the one
    // surface of this tree that needs a script.
    expect(viewerShellHtml(shellLib)).toContain("<noscript>");
    expect(viewerShellHtml(shellLib)).toContain('href="index.html"');
  });
});

// Exhibit.unlisted hides an exhibit from what the site advertises. It is curation, not privacy: the page
// and the data files stay, so a direct link works.
describe("a hidden exhibit", () => {
  const publishHidden = async () => {
    const { library, getLog } = fixture();
    const fs = new MemoryFilesystem();
    const hidden = { id: asExhibitId("exH"), slug: "hidden-one", title: "Hidden Title", summary: "Hidden summary", cover: "https://img/hidden-cover.jpg", unlisted: true, objects: [] };
    await publishLibrary(fs, { ...library, exhibits: [hidden, ...library.exhibits] }, getLog, { baseUrl: BASE });
    return fs;
  };

  it("is not named in index.html or either sitemap; the others still are", async () => {
    const fs = await publishHidden();
    for (const file of ["index.html", "sitemap.txt", "sitemap.xml"]) {
      const text = await readText(fs, file);
      expect(text, file).not.toMatch(/hidden/i);
      expect(text, file).toContain("a/index.html");
      expect(text, file).toContain("b/index.html");
    }
  });

  it("keeps its page, its manifest and its entry in the data of the reader, and is not in the public collection", async () => {
    const fs = await publishHidden();
    expect(await readText(fs, "hidden-one/index.html")).toContain("Hidden Title");
    expect(await readText(fs, "hidden-one/manifest.json")).toContain("Hidden Title");
    expect(await readText(fs, "exhibits.json")).toContain("hidden-one"); // its own address opens through this
    expect(await readText(fs, "collection.json")).not.toMatch(/hidden/i); // a list for others to browse
  });
});

// A static host serves 404.html at whatever address was asked for, so the page cannot use a relative link.
describe("the page-not-found page", () => {
  const notFound = async (opts: Record<string, unknown>) => readText((await publishToMem({ notFoundPage: true, ...opts })).fs, "404.html");
  const targets = (html: string) => [...html.matchAll(/(?:href|src)="([^"]*)"/g)].map((m) => m[1]!);

  it("links to the library from any depth, on a site under a sub-path", async () => {
    const links = targets(await notFound({}));
    expect(links).toEqual([`${BASE}index.html`]);
    for (const asked of ["x", "a/x", "a/b/c/x/"]) expect(new URL(links[0]!, `${BASE}${asked}`).href).toBe(`${BASE}index.html`);
  });

  it("has no link in its text when the site's address is not known: a relative one would break below the root", async () => {
    const html = await notFound({ baseUrl: "" });
    expect(html).toContain("Page not found");
    expect(targets(html)).toEqual([]);
  });

  it("then finds the library above the address that was asked for, and shows no link when there is none", async () => {
    const script = /<script>\n([\s\S]*?)<\/script>/.exec(await notFound({ baseUrl: "" }))![1]!;
    const open = async (pathname: string, files: Record<string, string>) => {
      const home = { hidden: true, firstChild: { href: "" } };
      const fetch = async (path: string) => new Response(files[path] ?? "<h1>Not here</h1>", { status: files[path] === undefined ? 404 : 200 });
      new Function("location", "document", "fetch", script)({ pathname }, { getElementById: () => home }, fetch);
      await new Promise((r) => setTimeout(r, 20));
      return home.hidden ? null : home.firstChild.href;
    };
    for (const asked of ["/county/x", "/county/flood/a/b/", "/county/flood/x.html"]) expect(await open(asked, { "/county/archie.json": "{}" })).toBe("/county/index.html");
    expect(await open("/x", { "/archie.json": "{}" })).toBe("/index.html");
    expect(await open("/a/b", {})).toBeNull();
    expect(await open("/a/b", { "/a/archie.json": "<h1>every address gives this page</h1>" })).toBeNull();
  });

  it("is written only when asked for", async () => {
    const { fs } = await publishToMem();
    await expect(readText(fs, "404.html")).rejects.toThrow(/no such file/);
  });

  it("replaces Archie's own page, and never one that the author made", async () => {
    const { library, getLog } = fixture();
    const fs = new MemoryFilesystem();
    const publish = (baseUrl: string) => publishLibrary(fs, library, getLog, { baseUrl, notFoundPage: true });
    await publish("");
    await publish(BASE);
    expect(await readText(fs, "404.html")).toContain(BASE);
    await seedWritableFs(fs, { "404.html": "<h1>My own page</h1>" });
    await publish(BASE);
    expect(await readText(fs, "404.html")).toBe("<h1>My own page</h1>");
  });
});

describe("a site that carries its own reader", () => {
  const exhibit = { id: asExhibitId("e"), slug: "tea", title: "Tea & cups", objects: [] };
  const linksOf = (html: string) => [...html.slice(html.indexOf("<body>")).matchAll(/href="([^"]*)"/g)].map((m) => m[1]);

  it("is the reader on its front page, and the text pages lead to each other and to it", () => {
    const front = libraryPageHtml({ id: asLibraryId("l"), title: "L", exhibits: [exhibit] }, { baseUrl: "", viewerBase: "viewer.html", ownReader: true, reader: {} });
    expect(linksOf(front.slice(front.indexOf("<main>")).replace(/^/, "<body>"))).toEqual(["index.html", "tea/index.html"]);
    expect(front).not.toContain("archival text");
    expect(linksOf(exhibitPageHtml(exhibit, [], { baseUrl: "", viewerBase: "../viewer.html", ownReader: true }))).toEqual(["../viewer.html#/tea", "../index.html?text"]);
  });

  it("without one, an exhibit's name leads to its text page: another reader may not have this library", () => {
    const front = libraryPageHtml({ id: asLibraryId("l"), title: "L", exhibits: [exhibit] }, { baseUrl: "", viewerBase: "https://v/" });
    expect(linksOf(front)).toEqual(["https://v/", "tea/index.html"]);
  });
});

describe("the words of the library have their own direction", () => {
  const arabic = {
    id: asExhibitId("e"), slug: "bab", title: "الباب الأول!", summary: "وصف.", requiredStatement: { label: "Attribution", value: "المكتبة." },
    metadata: [{ property: "dcterms:creator", value: "الجزري." }], objects: [{ id: asObjectId("o"), source: "https://x/a.jpg", label: "ورقة ١.", summary: "صفحة." }],
    sections: [{ id: "s", title: "المقدمة.", prose: "نص" }], readings: [{ id: "r", name: "النص.", description: "شرح." }],
  } as unknown as Library["exhibits"][number];
  const page = (renderBody: (md: string) => string) => exhibitPageHtml(arabic, [], { baseUrl: "", renderBody });

  it("each name, paragraph and value, and the credit inside its line", () => {
    const html = page(() => "x");
    for (const [tag, words] of [["h1", "الباب الأول!"], ["p", "وصف."], ["dd", "الجزري."], ["h2", "ورقة ١."], ["p", "صفحة."], ["h3", "المقدمة."], ["h3", "النص."], ["p", "شرح."]])
      expect(html).toMatch(new RegExp(`<${tag}[^>]* dir="auto"[^>]*>${words}</${tag}>`));
    expect(html).toContain("Attribution: <bdi>المكتبة.</bdi>");
    expect(libraryPageHtml({ id: asLibraryId("l"), title: "مكتبة.", summary: "كل شيء.", exhibits: [arabic] }, { baseUrl: "" })).toMatch(/<h1 dir="auto"[^>]*>مكتبة\.<[^]*<p dir="auto"[^>]*>كل شيء\.<[^]*<span dir="auto"[^>]*>الباب الأول!</);
  });
  it("their own language, or none that nobody gave; Archie's words stay English", () => {
    const says = (value: string) => ({ metadata: [{ property: "dcterms:language", value }, { property: "dcterms:creator", value: "الجزري." }, { label: "الناسخ", value: "س" }] });
    const read = (e: object, library?: object) => exhibitPageHtml({ ...arabic, ...e } as never, [], { baseUrl: "", ...(library ? { library } : {}) });
    const own = read(says("Arabic"));
    for (const at of ["h1", "h3", "dd", 'div class="text"']) expect(own).toContain(`<${at} dir="auto" lang="ar">`);
    expect(own).toContain("<h2>The narrative</h2>");
    expect(own).toContain('<html lang="en">');
    expect(own).toContain('<dt>Creator</dt>');
    expect(own).toContain('<dt dir="auto" lang="ar">الناسخ</dt>');
    expect(read({ metadata: [] }, says("fa"))).toContain('<h1 dir="auto" lang="fa">');
    expect(read({ metadata: [] })).toContain('<h1 dir="auto" lang="">');
    const front = libraryPageHtml({ id: asLibraryId("l"), title: "Bibliothek", ...says("de"), exhibits: [{ ...arabic, ...says("ar") }, { ...arabic, metadata: [] }] } as never, { baseUrl: "" });
    expect(front).toContain('<h1 dir="auto" lang="de">');
    expect([...front.matchAll(/<span dir="auto" lang="(.*?)">/g)].map((m) => m[1])).toEqual(["ar", "de"]);
  });
  it("each block of a text; an item of a list has that of the list, so that all marks are on one side", () => {
    const html = page(() => '<h3>عنوان</h3><p>نص</p><ul><li>أول</li></ul><blockquote>قول</blockquote>');
    expect(html).toContain('<h3 dir="auto">عنوان</h3><p dir="auto">نص</p><ul dir="auto"><li>أول</li></ul><blockquote dir="auto">قول</blockquote>');
  });
  it("words in an attribute that look like a tag stay words, and a direction that the author gave stays", () => {
    const body = '<img src="a.jpg" alt="<p onerror=bad() x"><p dir="rtl">a</p>';
    expect(page(() => body)).toContain(`>${body}</div>`);
  });
});

describe("the text page of an exhibit has all of its public text", () => {
  const exhibit: Library["exhibits"][number] = {
    id: asExhibitId("e"), slug: "voices", title: "Voices",
    objects: [
      { id: asObjectId("rec"), source: "https://x/a.mp3", label: "The recording", mediaType: "sound", summary: "Said in\none breath." },
      { id: asObjectId("film"), source: "https://x/a.mp4", label: "The film", mediaType: "video" },
      { id: asObjectId("pic"), source: "https://x/a.jpg", label: "No notes on this one", summary: "A <b>zephyranthes</b>." },
    ],
    readings: [
      { id: "r1", name: "The engineer", description: "What broke.", prose: "He came in [May](archie:voices/#/o/pic)." },
      { id: "r2", name: "Only a name" },
    ],
  };
  const page = async () => {
    let log: AnnotationLog = [];
    const add = (id: string, value: string, selector: string) => {
      log = appendNew(log, { target: { type: "SpecificResource", source: `${BASE}voices/canvas/${id}`, selector: { type: "FragmentSelector", value: selector } } as never, body: { type: "TextualBody", value }, lastEditor: alice, modifiedAt: "t", now: log.length + 1 }).log;
    };
    add("rec", "the bell", "t=24,31.5"); add("film", "a boat", "t=65"); add("pic", "a leaf", "xywh=1,1,2,2");
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, { id: asLibraryId("l"), title: "L", exhibits: [exhibit] }, () => log, { baseUrl: BASE, viewerBase: "https://v/" });
    return readText(fs, "voices/index.html");
  };

  it("has the descriptions of items and the introductions of readings", async () => {
    const html = await page();
    expect(bare(html)).toContain("<p>Said in<br>one breath.</p>");
    expect(html).toContain("A &lt;b&gt;zephyranthes&lt;/b&gt;.");
    expect(bare(html)).toContain('<h2 id="object-pic">No notes on this one</h2>');
    expect(bare(html)).toContain("<h3>The engineer</h3>\n<p>What broke.</p>");
    expect(html).toContain("He came in [May](../voices/index.html#object-pic).");
    expect(html).not.toContain("Only a name");
  });

  it("gives the time of a note in a recording or a film, and calls each by its name", async () => {
    const html = await page();
    const note = (words: string) => html.split("<article").find((part) => part.includes(words))!;
    expect(note("the bell")).toContain("0:24–0:31");
    expect(note("the bell")).toContain("Listen to it in the recording");
    expect(note("a boat")).toContain("1:05");
    expect(note("a boat")).toContain("Watch it in the film");
    expect(note("a leaf")).toContain("View on the image");
  });
});

describe("what a page says of itself is true", () => {
  const html = (objects: object[], baseUrl = BASE) => exhibitPageHtml({ id: asExhibitId("e"), slug: "flood", title: "The flood", objects } as never, [], { baseUrl });
  const pictureOf = (objects: object[]) => /property="og:image" content="([^"]*)"/.exec(html(objects))?.[1];

  it("a site without a known address gives none, in the citation or anywhere", () => {
    const own = html([], "") + libraryPageHtml({ id: asLibraryId("l"), title: "L", exhibits: [] }, { baseUrl: "" });
    expect(own).not.toMatch(/(?:rel="canonical"|og:url|citation_public_url|DC\.identifier|url = \{|"url":)/);
    expect(bare(own)).toContain("<dt>APA</dt><dd>The flood.</dd>");
  });

  it("the picture for a shared link is a picture: no map, no recording, no description of an image", () => {
    const map = { id: "m", label: "M", source: "https://t/{z}/{x}/{y}.png" }, sound = { id: "s", label: "S", source: "https://x/a.mp3", mediaType: "sound" };
    expect(pictureOf([map, { ...map, source: "https://t/", tileSource: { kind: "xyz", url: "https://t/{z}/{x}/{y}.png" } }, sound])).toBeUndefined();
    expect(pictureOf([map, sound, { id: "p", label: "P", source: "https://x/p.jpg" }])).toBe("https://x/p.jpg");
    expect(pictureOf([{ id: "i", label: "I", source: "https://iiif.x/one/info.json" }])).toBe("https://iiif.x/one/full/1200,/0/default.jpg");
  });
});

describe("a long text page is easy to use", () => {
  const credit = { rights: "http://creativecommons.org/licenses/by/4.0/", requiredStatement: { label: "Credit", value: "Harbour Archive" } };
  const items = (n: number, more: (i: number) => object = () => ({})) => Array.from({ length: n }, (_, i) => ({ id: asObjectId(`o${i}`), source: `https://img/${i}.jpg`, thumbnail: `https://x/flood/assets-thumb/${i}.jpg`, label: `Plate <${i}>`, width: 9, height: 9, ...more(i) }));
  const page = (objects: object[], more: object = {}, opts: object = {}) => exhibitPageHtml({ id: asExhibitId("e"), slug: "flood", title: "Flood", objects, ...more } as never, [], { baseUrl: "https://x/", ...opts });
  const times = (html: string, what: string) => html.split(what).length - 1;

  it("has a list of contents when it has more than ten parts", () => {
    const sections = [{ id: "s1", title: "The first night", objectId: "o0" }];
    expect(page(items(10))).not.toContain("<nav");
    const html = page(items(10), { sections }), nav = html.slice(html.indexOf("<nav"), html.indexOf("</nav>"));
    expect(nav).toContain('<a href="#section-s1">The first night</a>');
    expect(nav).toContain('<a href="#object-o9">Plate &lt;9&gt;</a>');
    for (const [, id] of nav.matchAll(/href="#([^"]+)"/g)) expect(html).toContain(`id="${id}"`);
  });

  it("starts with the exhibit's picture, found from this page, and has none when there is none", () => {
    expect(page(items(2))).toContain('<img class="first" src="../flood/assets-thumb/0.jpg" alt="">');
    expect(page(items(1, () => ({ thumbnail: "flood/assets-thumb/0.jpg" })), {}, { baseUrl: "" })).toContain('src="../flood/assets-thumb/0.jpg"');
    expect(page(items(2), { cover: "https://elsewhere/c.jpg" })).toContain('src="https://elsewhere/c.jpg"');
    expect(page(items(1, () => ({ mediaType: "sound" })))).not.toContain("<img");
  });

  it("has the reader's fonts when they are there", () => {
    expect(page([], {}, { viewerBase: "../viewer.html", ownReader: true })).toContain('<link rel="stylesheet" href="../_viewer/fonts.css">');
    expect(page([], {}, { viewerBase: "https://v/" })).not.toContain("fonts.css");
  });

  it("says once the credit that most items have, and for which items it is", () => {
    const read = (...p: Parameters<typeof page>) => bare(page(...p));
    const same = read(items(12, () => credit));
    expect(times(same, "Credit: Harbour Archive")).toBe(1);
    expect(times(same, 'rel="license"')).toBe(1);
    expect(same).toContain("Every item here has this credit and licence:");
    const all = read(items(12, () => credit), credit);
    expect(times(all, "Credit: Harbour Archive")).toBe(1);
    expect(all).toContain("Every item here has this credit and licence too.");
    // An item with another one says so, and an item without any too: silence must not claim a licence that nobody gave.
    const mixed = read(items(12, (i) => (i === 5 ? {} : i === 6 ? { requiredStatement: { label: "Credit", value: "A. Reader" } } : credit)));
    expect(times(mixed, "Credit: Harbour Archive")).toBe(1);
    expect(mixed).toContain("Every item here that says nothing else has this credit and licence:");
    const part = (i: number) => mixed.slice(mixed.indexOf(`id="object-o${i}"`), mixed.indexOf(`id="object-o${i + 1}"`));
    expect(part(5)).toContain("No credit or licence is given for this item.");
    expect(part(6)).toContain("Credit: A. Reader");
    expect(part(7)).not.toContain('class="credit"');
    // No credit is that of most items: each says its own.
    expect(times(read(items(2, (i) => (i ? credit : {}))), "Credit: Harbour Archive")).toBe(1);
    expect(read(items(2, (i) => (i ? credit : {})))).not.toContain("Every item here");
    // What an item says of itself stays with it.
    const own = read(items(2, (i) => ({ ...credit, metadata: [{ property: "dcterms:date", value: `190${i}` }] })));
    expect(times(own, "Credit: Harbour Archive")).toBe(1);
    expect(own.indexOf("1901")).toBeGreaterThan(own.indexOf("Plate &lt;1&gt;</h2>"));
  });
});
