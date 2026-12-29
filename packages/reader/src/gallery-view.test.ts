import { describe, it, expect, vi, afterEach } from "vitest";
import { hasLibraryPage, hasWall, mergeImageIndex, listedExhibits, onlyExhibit, unlistedSlugSet, searchActive, coverFallbacks, hallOrder } from "./gallery-view.js";
import { createOpenLibrary } from "./published.js";
import type { ExhibitsJson, ImageIndex } from "@render/core";

const { loadImageIndex } = createOpenLibrary({ tree: "/published", base: "https://archie.example/published/", readLiveTree: async () => null });

const idx: ImageIndex = {
  images: [
    { objectId: "o1", exhibitSlug: "a", title: "Coastal One" },
    { objectId: "o2", exhibitSlug: "b", title: "Archive Café" },
  ],
} as ImageIndex;

describe("gallery-view — hasWall (ADR-0023 degradation)", () => {
  it("offers the wall only for a non-empty index", () => {
    expect(hasWall(null)).toBe(false);
    expect(hasWall(undefined)).toBe(false);
    expect(hasWall({ images: [] } as ImageIndex)).toBe(false);
    expect(hasWall(idx)).toBe(true);
  });
});

describe("gallery-view — the UNLISTED lever (Archie-77b2): default LISTED, hall drops unlisted", () => {
  const cards = [
    { slug: "a", title: "Shown A" },
    { slug: "b", title: "Hidden B", unlisted: true },
    { slug: "c", title: "Shown C", unlisted: false },
  ];
  it("listedExhibits keeps cards without the flag; a card without `unlisted` is listed", () => {
    expect(listedExhibits(cards).map((c) => c.slug)).toEqual(["a", "c"]);
    const noFlag: { slug: string; title: string }[] = [{ slug: "x", title: "X" }];
    expect(listedExhibits(noFlag).map((c) => c.slug)).toEqual(["x"]); // default LISTED
  });
  it("unlistedSlugSet collects exactly the hidden slugs (for dropping wall tiles too)", () => {
    const hidden = unlistedSlugSet(cards);
    expect(hidden.has("b")).toBe(true);
    expect(hidden.has("a")).toBe(false);
    expect(hidden.size).toBe(1);
  });
});

describe("a library with one exhibit", () => {
  const card = (slug: string, unlisted?: boolean) => ({ slug, title: slug, order: 0, ...(unlisted ? { unlisted } : {}) });
  const library = (exhibits: ReturnType<typeof card>[], words = {}): ExhibitsJson => ({ library: { id: "l", title: "Archie Library", ...words }, exhibits, presentation: {} });
  it("opens on that exhibit: one that is not listed does not count, and is not shown to who has no link to it", () => {
    expect(onlyExhibit(library([card("a")]))).toBe("a");
    expect(onlyExhibit(library([card("a"), card("b")]))).toBeUndefined();
    expect(onlyExhibit(library([card("a"), card("b", true)]))).toBe("a");
    expect(onlyExhibit(library([card("a"), card("b", true)]), true)).toBeUndefined();
    expect(onlyExhibit(library([card("b", true)]))).toBeUndefined();
    expect(onlyExhibit(library([]))).toBeUndefined();
  });
  it("has a page of its own only for what it says of itself, and Archie's name for it is not that", () => {
    expect(hasLibraryPage(library([card("a")]))).toBe(false);
    expect(hasLibraryPage(library([card("a")], { title: "a" }))).toBe(false); // a copy of one exhibit
    expect(hasLibraryPage(library([card("a")], { title: "The parish" }))).toBe(true);
    expect(hasLibraryPage(library([card("a")], { summary: "Letters." }))).toBe(true);
    expect(hasLibraryPage(library([card("a")], { requiredStatement: { label: "Credit", value: "The parish" } }))).toBe(true);
    expect(hasLibraryPage(library([card("a"), card("b")]))).toBe(true);
    expect(hasLibraryPage(library([]))).toBe(true);
  });
});

describe("loadImageIndex — one fetch, degrade to null on any failure", () => {
  afterEach(() => vi.unstubAllGlobals());
  // Hosted reads go through core's httpJsonSource → HttpFilesystem, which consumes the body via
  // arrayBuffer (not json) — the mock serves bytes; the corrupt-body case overrides them.
  const fakeRes = (over: Partial<Response> & { arrayBuffer?: () => Promise<ArrayBuffer> }) =>
    // headers.get is read by core's HttpFilesystem for the declared content-length pre-check
    ({ ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(idx)).buffer, ...over }) as unknown as Response;

  it("returns the parsed index on a 200", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(fakeRes({})));
    expect(await loadImageIndex()).toEqual(idx);
  });
  it("returns null on a 404 SILENTLY — the expected ADR degradation must not error-log", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(fakeRes({ ok: false, status: 404 })));
    expect(await loadImageIndex()).toBeNull();
    expect(errSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });
  it("returns null on a 200 with an unparsable body (corrupt deploy)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(fakeRes({ arrayBuffer: async () => new TextEncoder().encode("<html>not json</html>").buffer })));
    expect(await loadImageIndex()).toBeNull();
  });
  it("returns null when fetch itself rejects (offline)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    expect(await loadImageIndex()).toBeNull();
  });
});

describe("mergeImageIndex (live over hosted, drop live-fronted slugs) — STALENESS st3", () => {
  const img = (objectId: string, exhibitSlug: string) => ({ objectId, exhibitSlug, title: `${exhibitSlug}/${objectId}` });
  const live: ImageIndex = { images: [img("L1", "mine"), img("liveO", "shared")] };
  const hosted: ImageIndex = { images: [img("hostO", "shared"), img("H1", "other")] };
  const liveSlugs = new Set(["mine", "shared"]);

  it("live images front; hosted entries for a live-fronted slug are dropped (no collision dead-link)", () => {
    const merged = mergeImageIndex(live, hosted, liveSlugs)!;
    expect(merged.images.map((e) => `${e.exhibitSlug}/${e.objectId}`)).toEqual([
      "mine/L1", "shared/liveO", "other/H1", // hosted "shared/hostO" dropped (live fronts "shared")
    ]);
  });
  it("null only when NEITHER source exists", () => {
    expect(mergeImageIndex(null, null, new Set())).toBeNull();
    expect(mergeImageIndex(null, hosted, new Set())).toEqual(hosted);
    expect(mergeImageIndex(live, null, liveSlugs)).toEqual(live);
  });
});

// The read-side twin of Studio's W7 (audit V6): the lens browses, the search finds everything. The rule
// lives here so "is a search live" has ONE definition, and so the component can't drift back to a
// lens-scoped search by accident.
describe("searchActive — the lens/search mode switch (V6)", () => {
  it("is false for an empty or whitespace-only query", () => {
    expect(searchActive("")).toBe(false);
    expect(searchActive("   ")).toBe(false);
    expect(searchActive("\t\n")).toBe(false);
  });
  it("is true as soon as the reader has typed something", () => {
    expect(searchActive("a")).toBe(true);
    expect(searchActive("  folio  ")).toBe(true);
  });
});

// V7: an exhibit with no explicit cover borrowed nothing and rendered as its title on a blank wash —
// in the seeded library that was the FIRST card. Studio has always fallen back to the first object's
// thumbnail (gallery-data.ts coverOf); this is the viewer's equivalent, off the baked index.
describe("coverFallbacks — borrow the first object's thumbnail (V7)", () => {
  const withThumbs = {
    images: [
      { objectId: "o1", exhibitSlug: "a", title: "First of A", thumbnail: "a1.jpg" },
      { objectId: "o2", exhibitSlug: "a", title: "Second of A", thumbnail: "a2.jpg" },
      { objectId: "o3", exhibitSlug: "b", title: "First of B", thumbnail: "b1.jpg" },
    ],
  } as ImageIndex;

  it("takes the FIRST entry per slug — the index is in library→reading order", () => {
    const m = coverFallbacks(withThumbs);
    expect(m.get("a")).toBe("a1.jpg");
    expect(m.get("b")).toBe("b1.jpg");
  });

  it("skips entries with no thumbnail rather than caching an empty cover", () => {
    const m = coverFallbacks({
      images: [
        { objectId: "o1", exhibitSlug: "a", title: "No thumb" },
        { objectId: "o2", exhibitSlug: "a", title: "Has one", thumbnail: "a2.jpg" },
      ],
    } as ImageIndex);
    expect(m.get("a")).toBe("a2.jpg");
  });

  it("degrades to an empty map with no index — without images.json there is nothing to borrow", () => {
    expect(coverFallbacks(null).size).toBe(0);
    expect(coverFallbacks(undefined).size).toBe(0);
    expect(coverFallbacks({ images: [] } as ImageIndex).size).toBe(0);
  });
});

describe("the order of the hall", () => {
  // Two libraries, each with an order of its own: the visitor's own (saved in this browser) and the site's.
  const ex = (slug: string, order: number) => ({ slug, order });
  it("has a person's own exhibits together, before those of the site, each in its own order", () => {
    const cards = [ex("mine-2", 1), ex("mine-1", 0), ex("site-1", 0), ex("site-2", 1)];
    expect(hallOrder(cards, (slug) => slug.startsWith("mine")).map((c) => c.slug)).toEqual(["mine-1", "mine-2", "site-1", "site-2"]);
    expect(cards[0]!.slug).toBe("mine-2"); // the list itself is as it was
  });
});
