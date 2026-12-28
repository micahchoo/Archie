import { describe, it, expect } from "vitest";
import { publishLibrary } from "../publish/site.js";
import { collectFiles } from "../publish/snapshot.js";
import { buildImageIndex } from "./image-index.js";
import { MemoryFilesystem } from "../fs/memory.js";
import { asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import type { Library } from "../model/model.js";
import type { AnnotationLog } from "../wadm/types.js";

// Library-level image index (ADR-0023 / spike-0004): images.json is a flat projection of every Object,
// built by reading the PUBLISHED manifests after the write loop — correct on full AND incremental publishes.

const BASE = "https://u/lib/";
const noLog = (): AnnotationLog => [];
// a: two imported-asset objects with baked thumbnails + dims. b: one remote-image object (derived thumb).
const a1 = { id: asObjectId("a1"), source: "/assets/p1.jpg", label: "Alpha One", width: 4000, height: 3000, thumbnail: "/assets-thumb/p1.jpg" };
const a2 = { id: asObjectId("a2"), source: "/assets/p2.jpg", label: "Alpha Two", width: 1000, height: 1000, thumbnail: "/assets-thumb/p2.jpg" };
// A IIIF-SERVICE source — toCanvas derives its thumbnail via the Image API.
const b1 = { id: asObjectId("b1"), source: "https://iiif.example/img/info.json", label: "Beta One", width: 800, height: 600 };
const exA = { id: asExhibitId("exA"), slug: "a", title: "A", objects: [a1, a2] };
const exB = { id: asExhibitId("exB"), slug: "b", title: "B", objects: [b1] };
const lib: Library = { id: asLibraryId("lib"), title: "Lib", exhibits: [exA, exB] };
const opts = () => ({ baseUrl: BASE, getAsset: async () => new Uint8Array([1, 2, 3]).buffer, getThumbnail: async () => new Uint8Array([9]).buffer });
const readIndex = async (fs: MemoryFilesystem) => JSON.parse(((await collectFiles(await fs.root()))["images.json"] as { text: string }).text);

describe("buildImageIndex — library-level image index (ADR-0023, spike-0004)", () => {
  it("flattens in library order then per-exhibit reading order, with title / thumbnail / dims", async () => {
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, lib, noLog, opts());
    const idx = await buildImageIndex(fs, lib);
    expect(idx.images.map((e) => `${e.exhibitSlug}/${e.objectId}`)).toEqual(["a/a1", "a/a2", "b/b1"]);
    expect(idx.images[0]).toEqual({ objectId: "a1", exhibitSlug: "a", title: "Alpha One", thumbnail: "a/assets-thumb/p1.jpg", width: 4000, height: 3000 });
    // IIIF-service object gets a DERIVED thumbnail (Image API 3.0 sized JPEG), read straight off the canvas.
    expect(idx.images.find((e) => e.objectId === "b1")!.thumbnail).toBe("https://iiif.example/img/full/240,/0/default.jpg");
  });

  it("publishLibrary emits images.json at root, stamp()-versioned, equal to buildImageIndex", async () => {
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, lib, noLog, opts());
    const emitted = await readIndex(fs);
    expect(emitted.schemaVersion).toBe(1);
    expect(emitted.images).toEqual((await buildImageIndex(fs, lib)).images);
  });

  it("thumbnail refs for baked assets resolve to a real file in the published tree", async () => {
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, lib, noLog, opts());
    const tree = await collectFiles(await fs.root());
    const idx = await buildImageIndex(fs, lib);
    const a1e = idx.images.find((e) => e.objectId === "a1")!;
    expect(tree[a1e.thumbnail!]).toBeDefined(); // "a/assets-thumb/p1.jpg" exists on disk
  });

  it("SURVIVES a byte-pass-skipped incremental publish — the skipped exhibit's entries keep their refs", async () => {
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, lib, noLog, opts()); // full baseline
    // Incremental: scope to exhibit a, NO reassets → b is skipped entirely; a's byte passes are skipped
    // (recover-from-manifest). images.json is still rebuilt from every manifest.
    await publishLibrary(fs, lib, noLog, { ...opts(), incremental: { exhibits: new Set(["a"]), reassets: new Set() } });
    const idx = await readIndex(fs);
    expect(idx.images.map((e: { objectId: string }) => e.objectId)).toEqual(["a1", "a2", "b1"]);
    // b1 (never re-touched) keeps its EXACT derived thumbnail; a1 (recovered, no byte pass) keeps its BAKED ref.
    expect(idx.images.find((e: { objectId: string }) => e.objectId === "b1").thumbnail).toBe("https://iiif.example/img/full/240,/0/default.jpg");
    expect(idx.images.find((e: { objectId: string }) => e.objectId === "a1").thumbnail).toBe("a/assets-thumb/p1.jpg");
  });

  it("empty Library → a valid empty index", async () => {
    const fs = new MemoryFilesystem();
    const empty: Library = { id: asLibraryId("lib"), exhibits: [] };
    await publishLibrary(fs, empty, noLog, { baseUrl: BASE });
    expect((await buildImageIndex(fs, empty)).images).toEqual([]);
    expect(await readIndex(fs)).toEqual({ images: [], schemaVersion: 1 });
  });

  it("has a picture for every image, and the type of an object without one", async () => {
    const fs = new MemoryFilesystem();
    const map = { kind: "xyz" as const, template: "https://tile.example/{z}/{x}/{y}.png", maxZoom: 6 };
    const mixed: Library = { id: asLibraryId("lib"), exhibits: [{ id: asExhibitId("assets"), slug: "assets", title: "S", objects: [
      { id: asObjectId("small"), source: "/assets/small.jpg", label: "Small photo" }, // too small to have a thumbnail baked
      { id: asObjectId("far"), source: "https://example.org/far.jpg", label: "Photo elsewhere" },
      { id: asObjectId("s1"), source: "https://media.example/track.mp3", label: "A Recording", mediaType: "sound" },
      { id: asObjectId("v1"), source: "/assets/film.mp4", label: "A Film", mediaType: "video", thumbnail: "/assets-thumb/film.mp4" },
      { id: asObjectId("m1"), source: map.template, label: "A Map", tileSource: map },
    ] }] };
    await publishLibrary(fs, mixed, noLog, opts());
    expect((await buildImageIndex(fs, mixed)).images.map(({ objectId, exhibitSlug: _, title: __, ...rest }) => [objectId, rest])).toEqual([
      ["small", { thumbnail: "assets/assets/small.jpg" }],
      ["far", { thumbnail: "https://example.org/far.jpg" }],
      ["s1", { mediaType: "sound" }],
      ["v1", { mediaType: "video", thumbnail: "assets/assets-thumb/film.mp4.jpg" }],
      ["m1", { tileSource: map }],
    ]);
  });
});

// Merge-preserving bake — Issue 20 / docs/state/BAKE-INDEX.md R1. gen-published bakes a SOURCE library
// into a tree that already holds CARRIED exhibits (published by a prior run, preserved on disk). The
// wall's images.json is a UNION projection, so the bake MUST build it over owned ∪ carried. Because
// buildImageIndex covers exactly the exhibits in its `library` argument, building over the source-only
// library silently drops every carried exhibit's images — congruence with exhibits.json is lost.
describe("buildImageIndex — the library argument sets the scope (Issue 20)", () => {
  const owned: Library = { id: asLibraryId("lib"), exhibits: [exA] };
  // A prior bake left exhibit `b`'s manifest on the tree (carried, not owned by this source).
  const seedCarried = async (fs: MemoryFilesystem) => {
    await publishLibrary(fs, owned, noLog, opts());
    await publishLibrary(fs, { id: asLibraryId("lib"), exhibits: [exB] }, noLog, opts()); // writes b/manifest.json
  };

  it("source-only library omits a carried exhibit whose manifest is present in the tree (the defect)", async () => {
    const fs = new MemoryFilesystem();
    await seedCarried(fs);
    const sourceOnly = await buildImageIndex(fs, owned); // OLD gen: images.json from the source-only projection
    expect(sourceOnly.images.map((e) => e.exhibitSlug)).toEqual(["a", "a"]); // carried `b` is MISSING
  });
});
