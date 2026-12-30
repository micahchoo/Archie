// Phase 3.2 — Library-Gallery data shaping (flatten / cover / filter). matchesTitle itself is render-core's
// (already tested); here we pin the shaping + that filtering routes through it (case/diacritic-insensitive).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { excerpt, flattenLibraryImages, countByExhibit, filterExhibits, filterImages, itemsToChoose, searchLibrary, whyFound, whyItemFound } from "./gallery-data.js";
import { commitMintedThumb, coverOf } from "./cover.js";
import { createSearchDebouncer } from "./search-debouncer.js";
import { matchesTitle } from "@render/core";
import { DEFAULT_EXHIBITS } from "./example-exhibits.js";
import type { ExhibitMeta, ObjectMeta } from "./store.js";

const lib = (): ExhibitMeta[] => [
  { id: "e1", slug: "coast", title: "Coastal Survey", objects: [
    { id: "o1", source: "/assets/o1-cliff.png", label: "Cliff", width: 4000, height: 3000 },
    { id: "o2", source: "https://iiif/dune", label: "Düne", mediaType: "image" },
  ] },
  { id: "e2", slug: "sound", title: "Field Recordings", objects: [
    { id: "o1", source: "/assets/o1-wave.mp3", label: "Wave", mediaType: "sound" },
  ] },
  { id: "e3", slug: "empty", title: "Empty", objects: [] },
];

// A map's `source` is its tile template, which is not an image; only the descriptor can name a real tile.
const map: ExhibitMeta["objects"][number] = {
  id: "m", source: "https://t/{z}/{x}/{y}.png", label: "Map",
  tileSource: { kind: "xyz", template: "https://t/{z}/{x}/{y}.png", maxZoom: 4 },
};
// A sliced image: its `source` is a usable cover, while its descriptor names only a ~1 px top tile.
const sliced: ExhibitMeta["objects"][number] = {
  id: "d", source: "/assets/d-big.jpg", label: "Sliced", width: 9000, height: 7000,
  tileSource: { kind: "dzi", width: 9000, height: 7000, tileSize: 254, overlap: 1, format: "image/jpeg", filesPath: "assets/d-big_files" },
};
const only = (o: ExhibitMeta["objects"][number]): ExhibitMeta => ({ id: "e9", slug: "one", title: "One", objects: [o] });

describe("flattenLibraryImages", () => {
  it("lists every object across exhibits in library → reading order, carrying dims/mediaType", () => {
    const imgs = flattenLibraryImages(lib());
    expect(imgs.map((i) => `${i.exhibitSlug}/${i.objectId}`)).toEqual(["coast/o1", "coast/o2", "sound/o1"]);
    expect(imgs[0]).toMatchObject({ objectId: "o1", exhibitSlug: "coast", exhibitTitle: "Coastal Survey", title: "Cliff", source: "/assets/o1-cliff.png", width: 4000, height: 3000 });
    expect(imgs[2]).toMatchObject({ title: "Wave", mediaType: "sound" });
    expect("width" in imgs[1]!).toBe(false); // o2 had no dims → omitted (mirrors images.json's optional dims)
  });
  it("keeps a map's tile descriptor", () => {
    expect(flattenLibraryImages([only(map)])[0]!.tileSource).toEqual(map.tileSource);
  });

  it("says which items the author hid from visitors, and only these", () => {
    const [hidden] = flattenLibraryImages([only({ ...map, hidden: true })]);
    expect(hidden!.hidden).toBe(true);
    expect(flattenLibraryImages([only(map)])[0]).not.toHaveProperty("hidden");
  });
  it("carries an item's own license, and not the one of its exhibit", () => {
    const [own, none] = flattenLibraryImages([{ ...only(map), rights: "https://x/by", objects: [{ ...map, rights: "https://x/by" }, { ...map, id: "n" }] }]);
    expect(own!.rights).toBe("https://x/by");
    expect(none).not.toHaveProperty("rights");
  });
  it("omits a sliced image's descriptor, so its tile keeps the full-size source", () => {
    const [img] = flattenLibraryImages([only(sliced)]);
    expect(img!.source).toBe("/assets/d-big.jpg");
    expect(img).not.toHaveProperty("tileSource");
  });
});

describe("coverOf (thumbnail-mitigations gap 5 — first IMAGE object, else first object)", () => {
  it("picks the first object when it is an image", () => {
    expect(coverOf(lib()[0]!)).toEqual({ slug: "coast", objectId: "o1", source: "/assets/o1-cliff.png" });
  });
  it("skips leading AV / xyz-map objects to reach the first image (the AV-first exhibit gets a picture card)", () => {
    const ex: ExhibitMeta = { id: "e4", slug: "mix", title: "Mixed", objects: [
      { id: "a", source: "/assets/a-intro.mp3", label: "Intro", mediaType: "sound" },
      { id: "m", source: "https://t/{z}/{x}/{y}.png", label: "Map", tileSource: { kind: "xyz", template: "https://t/{z}/{x}/{y}.png", maxZoom: 4 } },
      { id: "p", source: "/assets/p-photo.png", label: "Photo" },
    ] };
    expect(coverOf(ex)).toEqual({ slug: "mix", objectId: "p", source: "/assets/p-photo.png" });
  });
  it("falls back to the first object when no image exists (all-AV keeps its honest motif cover)", () => {
    expect(coverOf(lib()[1]!)).toEqual({ slug: "sound", objectId: "o1", source: "/assets/o1-wave.mp3", mediaType: "sound" });
  });
  it("keeps a map's tile descriptor when the exhibit has only a map", () => {
    expect(coverOf(only(map))).toEqual({ slug: "one", objectId: "m", source: map.source, tileSource: map.tileSource });
  });
  it("omits a sliced image's descriptor, so its cover keeps the full-size source", () => {
    expect(coverOf(only(sliced))).toEqual({ slug: "one", objectId: "d", source: "/assets/d-big.jpg" });
  });
  it("gives each example a cover of its own", () => {
    const covers = DEFAULT_EXHIBITS.map((e) => coverOf(e)!.source);
    expect(new Set(covers).size).toBe(covers.length);
  });
  it("returns null for an empty exhibit", () => {
    expect(coverOf(lib()[2]!)).toBeNull();
  });
  it("the item that the author chose, and the first one that visitors see when that one is hidden or gone", () => {
    const [a, b, c] = ["a", "b", "c"].map((id) => ({ id, label: id, source: `/assets/${id}.jpg` })) as [ObjectMeta, ObjectMeta, ObjectMeta];
    const cover = (coverItem: string, ...objects: ObjectMeta[]) => coverOf({ id: "e", slug: "e", title: "E", objects, coverItem } as ExhibitMeta)!.objectId;
    expect(cover("c", a, b, c)).toBe("c");
    expect(cover("c", a, b)).toBe("a");
    expect(cover("c", { ...a, hidden: true }, b, { ...c, hidden: true })).toBe("b");
    expect(cover("c", { ...a, hidden: true }, { ...c, hidden: true })).toBe("a");
  });
});

describe("filterExhibits / filterImages — via matchesTitle (case + diacritic folded, substring)", () => {
  it("empty query returns the input identity (no needless re-render)", () => {
    const ex = lib();
    expect(filterExhibits(ex, "")).toBe(ex);
    expect(filterExhibits(ex, "   ")).toBe(ex);
    const imgs = flattenLibraryImages(ex);
    expect(filterImages(imgs, "")).toBe(imgs);
  });
  it("filters exhibits by title, case-insensitive substring", () => {
    expect(filterExhibits(lib(), "field").map((e) => e.slug)).toEqual(["sound"]);
    expect(filterExhibits(lib(), "SURVEY").map((e) => e.slug)).toEqual(["coast"]);
  });
  it("filters wall tiles by object title, diacritic-insensitive (Düne matches 'dune')", () => {
    const imgs = flattenLibraryImages(lib());
    expect(filterImages(imgs, "dune").map((i) => i.title)).toEqual(["Düne"]);
    expect(filterImages(imgs, "wave").map((i) => i.objectId)).toEqual(["o1"]);
  });
});

describe("filterExhibits — matches DESCRIPTION as well as title (provenance trails searchable, §8)", () => {
  // A dedicated fixture (not `lib()`) so adding descriptions can't perturb the title/flatten tests above.
  // Mirrors an imported library: each exhibit's summary carries the "From: {root} › {sub}" trail §8 stamps.
  const trailed = (): ExhibitMeta[] => [
    { id: "e1", slug: "kells", title: "Book of Kells", summary: "From: BHC Archive › Manuscripts", objects: [] },
    { id: "e2", slug: "charter", title: "Founding Charter", summary: "From: BHC Archive › Documents", objects: [] },
    { id: "e3", slug: "bare", title: "Untrailed Item", objects: [] }, // no summary field at all
  ];
  it("finds an exhibit by a term only in its description (the trail, not the title)", () => {
    expect(filterExhibits(trailed(), "Documents").map((e) => e.slug)).toEqual(["charter"]);
  });
  it("still finds an exhibit by title", () => {
    expect(filterExhibits(trailed(), "kells").map((e) => e.slug)).toEqual(["kells"]);
  });
  it("matches title OR description with the SAME fold (case/diacritic-insensitive substring)", () => {
    // "archive" appears in both trails → both trailed exhibits; case-folded from "ARCHIVE".
    expect(filterExhibits(trailed(), "ARCHIVE").map((e) => e.slug)).toEqual(["kells", "charter"]);
  });
  it("an exhibit with no description is safe (never throws; simply can't match on description)", () => {
    expect(filterExhibits(trailed(), "Untrailed").map((e) => e.slug)).toEqual(["bare"]); // title match still works
    expect(filterExhibits(trailed(), "Documents").some((e) => e.slug === "bare")).toBe(false);
  });
  it("a query matching neither title nor description excludes the exhibit", () => {
    expect(filterExhibits(trailed(), "no-such-term").map((e) => e.slug)).toEqual([]);
  });
});

describe("a search finds an exhibit by its details and by its media", () => {
  const shelf = (): ExhibitMeta[] => [
    ...lib(),
    { id: "e4", slug: "cliffs", title: "Cliff Paths", objects: [] },
    { id: "e5", slug: "letters", title: "Letters", metadata: [{ property: "dcterms:creator", value: "Ada Clifford" }], objects: [] },
  ];
  const search = (q: string) => {
    const hits = countByExhibit(filterImages(flattenLibraryImages(shelf()), q));
    return filterExhibits(shelf(), q, hits).map((e) => [e.slug, whyFound(e, q, hits)]);
  };
  it("its own words come first, then the exhibits that only hold a match, and each says why it is there", () => {
    expect(search("cliff")).toEqual([["cliffs", null], ["letters", "found in its details"], ["coast", "1 item found"]]);
  });
  it("without a query nothing is explained", () => {
    expect(search("").every(([, why]) => why === null)).toBe(true);
  });
});

describe("a search finds an item by all of its words", () => {
  const shelf: ExhibitMeta[] = [{ id: "e1", slug: "letters", title: "Letters", objects: [
    { id: "dated", source: "/a", label: "scan_0042", metadata: [{ property: "dcterms:date", value: "3 May 1887" }] },
    { id: "told", source: "/b", label: "scan_0043", summary: "Sent from Hull to a cousin in Riga after the long and very hard winter of 1887, when the river froze." },
    { id: "named", source: "/c", label: "Hull, 1887" },
    { id: "other", source: "/d", label: "scan_0044" },
  ] }];
  const find = (q: string) => {
    const images = flattenLibraryImages(shelf), search = searchLibrary(shelf, images, q);
    return filterImages(images, q, search).map((im) => [im.objectId, whyItemFound(im, q, search)]);
  };
  it("by its date and its description, after the items that have it in the title, and says where it was found", () => {
    expect(find("1887")).toEqual([
      ["named", null],
      ["dated", "Date: 3 May 1887"],
      ["told", "Description: … hard winter of 1887, when the river froze."],
    ]);
  });
  it("by words that are in different places", () => {
    expect(find("0042 may")).toEqual([["dated", "Date: 3 May 1887"]]);
  });
  it("by a word with a slip in it", () => {
    expect(find("wintre")).toEqual([["told", "Description: Sent from Hull to a cousin in Riga after the long and very hard winter of 1887, when the river froze."]]);
  });
});

describe("a search finds a date in any way of writing it", () => {
  const dated = (id: string, value: string) => ({ id, source: `/assets/${id}.jpg`, label: `Picture ${id}`, metadata: [{ property: "dcterms:date", value }] });
  const shelf: ExhibitMeta[] = [{ id: "e1", slug: "one", title: "One", objects: [dated("a", "1961-04-14"), dated("b", "14.4.1961"), dated("c", "c. April 1961"), dated("d", "1961-05-02"), dated("e", "3/4/1961"), dated("f", "1961")] }];
  const images = flattenLibraryImages(shelf);
  const finds = (q: string) => filterImages(images, q, searchLibrary(shelf, images, q)).map((im) => im.objectId).join("");
  it.each([
    ["April 1961", "abc"], ["1961-04", "abc"], ["4/1961", "abce"], ["14.4.1961", "ab"], ["14 Apr 1961", "ab"], ["April 14, 1961", "ab"],
    ["picture april 1961", "abc"], ["May 1961", "d"], ["1961", "abcdef"],
    ["3/4/1961", "e"], // March or April: only what is written so
  ])("%s", (q, ids) => expect(finds(q)).toBe(ids));
  it("says which detail has it", () => {
    const q = "April 1961";
    expect(whyItemFound(images[1]!, q, searchLibrary(shelf, images, q))).toBe("Date: 14.4.1961");
  });
});

it("choosing items finds those of an exhibit by its name, after those with the word", () => {
  const shelf = lib();
  shelf[1]!.objects[0]!.label = "Coastal wave";
  const images = flattenLibraryImages(shelf), find = (q: string) => { const search = searchLibrary(shelf, images, q); return itemsToChoose(images, q, search).map((im) => [im.exhibitSlug, im.objectId, whyItemFound(im, q, search)]); };
  expect(find("coastal")).toEqual([["sound", "o1", null], ["coast", "o1", null], ["coast", "o2", null]]);
  expect(find("wave")).toEqual([["sound", "o1", null]]);
  expect(itemsToChoose(images, "", searchLibrary(shelf, images, ""))).toHaveLength(3);
});

describe("flattenLibraryImages — precomputed searchKey (PERF, scale/library-search)", () => {
  // Every scenario the shared matchesTitle primitive is documented to handle (match.test.ts's own table) —
  // pins that the ONE-TIME fold at flatten time never drifts from what matchesTitle itself would compute
  // per-keystroke, so precomputing it is never a silent behavior change.
  const withTitles = (titles: string[]): ExhibitMeta[] => [
    { id: "e1", slug: "s", title: "S", objects: titles.map((t, i) => ({ id: `o${i}`, source: `/x${i}`, label: t })) },
  ];

  it("carries a searchKey per image (NFKD-folded once) alongside the untouched display title", () => {
    const imgs = flattenLibraryImages(withTitles(["Müller", "café society", "naïve", "Coastal Survey"]));
    expect(imgs.map((i) => i.title)).toEqual(["Müller", "café society", "naïve", "Coastal Survey"]); // display unchanged
    expect(imgs.map((i) => i.searchKey)).toEqual(["muller", "cafe society", "naive", "coastal survey"]);
  });

  it.each([
    ["Müller", "muller"],
    ["café society", "cafe"],
    ["naïve", "naive"],
    ["Field Notes", "eld"],
    ["Field Notes", "NOTES"],
  ] as const)("filterImages(%j, %j) matches — same verdict as matchesTitle", (title, query) => {
    const [img] = flattenLibraryImages(withTitles([title]));
    expect(filterImages([img!], query)).toHaveLength(1);
    expect(matchesTitle(title, query)).toBe(true); // the precomputed path and the shared primitive agree
  });

  it.each([
    ["Field Notes", "xyz"],
    ["Coastal Survey", "archive"],
  ] as const)("filterImages(%j, %j) excludes — same verdict as matchesTitle", (title, query) => {
    const [img] = flattenLibraryImages(withTitles([title]));
    expect(filterImages([img!], query)).toHaveLength(0);
    expect(matchesTitle(title, query)).toBe(false);
  });
});

describe("createSearchDebouncer — coalesces a keystroke burst into ONE filter recompute (PERF)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("commits only the LATEST query, after 130ms of silence following a burst", () => {
    const commits: string[] = [];
    const d = createSearchDebouncer((q) => commits.push(q));
    d.schedule("d");
    d.schedule("du");
    d.schedule("dun");
    d.schedule("dune");
    expect(commits).toEqual([]); // nothing committed mid-burst
    vi.advanceTimersByTime(129);
    expect(commits).toEqual([]); // still inside the window
    vi.advanceTimersByTime(1);
    expect(commits).toEqual(["dune"]); // ONE commit — the final value, not one per keystroke
  });

  it("a query that clears to empty commits IMMEDIATELY — no debounce wait to show everything again", () => {
    const commits: string[] = [];
    const d = createSearchDebouncer((q) => commits.push(q));
    d.schedule("dune");
    vi.advanceTimersByTime(130);
    expect(commits).toEqual(["dune"]);
    d.schedule("");
    expect(commits).toEqual(["dune", ""]); // no setTimeout round-trip for the clear
  });

  it("a whitespace-only query also clears immediately (trimmed, not raw emptiness)", () => {
    const commits: string[] = [];
    const d = createSearchDebouncer((q) => commits.push(q));
    d.schedule("   ");
    expect(commits).toEqual(["   "]);
  });

  it("cancel() drops a pending commit (component teardown mid-debounce)", () => {
    const commits: string[] = [];
    const d = createSearchDebouncer((q) => commits.push(q));
    d.schedule("dune");
    d.cancel();
    vi.advanceTimersByTime(500);
    expect(commits).toEqual([]);
  });
});

describe("commitMintedThumb — destroy-during-mint never leaks the blob", () => {
  it("a tile destroyed while its mint was in flight REVOKES the late URL and installs nothing", () => {
    const revoked: string[] = [];
    const kept = commitMintedThumb("blob:late", true, (u) => revoked.push(u));
    expect(kept).toBeNull(); // nothing to install on a dead component
    expect(revoked).toEqual(["blob:late"]); // the orphan blob was freed
  });

  it("a live tile keeps its minted URL and revokes nothing", () => {
    const revoked: string[] = [];
    const kept = commitMintedThumb("blob:x", false, (u) => revoked.push(u));
    expect(kept).toBe("blob:x");
    expect(revoked).toEqual([]);
  });

  it("a null read (no baked thumb) is a no-op either way — nothing to revoke", () => {
    const revoked: string[] = [];
    expect(commitMintedThumb(null, true, (u) => revoked.push(u))).toBeNull();
    expect(commitMintedThumb(null, false, (u) => revoked.push(u))).toBeNull();
    expect(revoked).toEqual([]);
  });
});

describe("the words around what was found", () => {
  const text = "Line one of the photographer. The umbrella belongs to Canon Walsh.";
  it("start close before it, so that two short lines have room for the word itself", () => {
    expect(excerpt(text, "umbrella", 16)).toBe("… The umbrella belongs to Canon Walsh.");
    expect(excerpt(text, "umbrella")).toBe("Line one of the photographer. The umbrella belongs to Canon Walsh.");
  });
  it("are the whole text when it stands near the start, or is not found", () => {
    expect(excerpt(text, "one", 16)).toBe(text);
    expect(excerpt(text, "castle", 16)).toBe(text);
  });
});
