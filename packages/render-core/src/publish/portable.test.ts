// Portable read seam (ADR-0010). Proves, at the data layer: (1) a published zip round-trips into the
// published.ts data shape; (2) an embedded `{slug}/assets/{name}` image resolves to a usable blob: URL on object.source; (3) note-body
// `/assets/` media is rewritten too; (4) revoke() frees them; (5) the gallery index reads. Node v24 supplies Blob/createObjectURL and
// node:buffer.resolveObjectURL reads bytes back — the <img>/<video> PAINT is BROWSER-VERIFY-OWED.

import { describe, it, expect } from "vitest";
import { resolveObjectURL } from "node:buffer";
import { ZipFilesystem } from "../fs/zip.js";
import { publishLibrary } from "./site.js";
import { appendNew } from "../spine/log.js";
import { asClientId, asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import { splitNoteMedia } from "../note/media.js";
import { bodyList } from "../query/body.js";
import type { Library } from "../model/model.js";
import type { AnnotationLog } from "../wadm/types.js";
import { loadPortableExhibit, loadPortableGallery } from "./portable.js";
import { readExhibitTree, fsJsonSource } from "./read.js";

// --- fixture: build a published `.archie.zip`'s bytes WITH an embedded asset image -------------
const BASE = "https://u.gh.io/lib/";
const SLUG = "voynich";
const ASSET_NAME = "plate.png";
const author = asClientId("curator");
// PNG magic plus arbitrary bytes: only the round-trip matters.
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255]);
const canvasId = `${BASE}${SLUG}/canvas/o1`;

function buildLog(): AnnotationLog {
  let log: AnnotationLog = [];
  ({ log } = appendNew(log, { target: canvasId, body: { type: "TextualBody", value: "a head note" }, lastEditor: author, modifiedAt: "t", now: 1 }));
  ({ log } = appendNew(log, { target: canvasId, body: { type: "TextualBody", value: `Look ![](/assets/${ASSET_NAME}) here`, format: "text/markdown" }, lastEditor: author, modifiedAt: "t", now: 2 }));
  return log;
}

const library: Library = {
  id: asLibraryId("L"),
  title: "Lib",
  exhibits: [{ id: asExhibitId("e1"), slug: SLUG, title: "Voynich", objects: [{ id: asObjectId("o1"), source: `/assets/${ASSET_NAME}`, label: "folio 1" }] }],
};

async function buildArchiveBytes(): Promise<Uint8Array> {
  const fs = new ZipFilesystem();
  const logs: Record<string, AnnotationLog> = { e1: buildLog() };
  await publishLibrary(fs, library, (id) => logs[id] ?? [], {
    baseUrl: BASE,
    getAsset: async (slug, name) => (slug === SLUG && name === ASSET_NAME ? PNG_BYTES.slice().buffer : null),
  });
  return fs.toZip();
}
const openArchive = (bytes: Uint8Array) => ZipFilesystem.fromZip(bytes);

// Regression fixture (separate, per the test-fixtures rule): an exhibit slug that is itself "assets" →
// the published source is `${baseUrl}assets/assets/${name}`, TWO `/assets/` segments. The blob rewrite
// must key on the LAST one (the asset dir), not the first (the slug).
async function buildAssetsSlugArchive(): Promise<Uint8Array> {
  const fs = new ZipFilesystem();
  const lib: Library = {
    id: asLibraryId("L"), title: "Lib",
    exhibits: [{ id: asExhibitId("e1"), slug: "assets", title: "Assets", objects: [{ id: asObjectId("o1"), source: `/assets/${ASSET_NAME}`, label: "shot" }] }],
  };
  await publishLibrary(fs, lib, () => [], {
    baseUrl: BASE,
    getAsset: async (slug, name) => (slug === "assets" && name === ASSET_NAME ? PNG_BYTES.slice().buffer : null),
  });
  return fs.toZip();
}
// ------------------------------------------------------------------------------------------------

describe("portable read seam (ADR-0010) over a ZipFilesystem", () => {
  it("round-trips the published tree into the PublishedExhibitData shape + readings (data parity)", async () => {
    const { exhibit, revoke } = await loadPortableExhibit(openArchive(await buildArchiveBytes()), SLUG);
    expect(exhibit.title).toBe("Voynich");
    expect(exhibit.objects.map((o) => o.id)).toEqual(["o1"]);
    expect(exhibit.canvasIdByObject.o1).toBe(`${BASE}${SLUG}/canvas/o1`);
    expect(exhibit.annotationsByObject.o1?.length).toBe(2);
    // The readings registry is present (empty here).
    expect(Array.isArray(exhibit.readings)).toBe(true);
    expect(exhibit.readingAnnotationsByObject).toBeDefined();
    revoke();
  });

  it("resolves an assets/-embedded image to a usable blob: URL on object.source (the media crux)", async () => {
    const { exhibit, blobUrls, revoke } = await loadPortableExhibit(openArchive(await buildArchiveBytes()), SLUG);
    const src = exhibit.objects[0]!.source;
    expect(src.startsWith("blob:")).toBe(true);
    expect(blobUrls).toContain(src);
    const blob = resolveObjectURL(src);
    expect(blob).toBeDefined();
    expect(blob!.type).toBe("image/png");
    expect([...new Uint8Array(await blob!.arrayBuffer())]).toEqual([...PNG_BYTES]);
    revoke();
  });

  it.each([
    ["scan.avif", "image/avif"],
    ["talk.m4a", "audio/mp4"],
    ["talk.opus", "audio/ogg"],
    ["reel.mov", "video/quicktime"],
    ["data.xyz", "application/octet-stream"], // unknown → the generic type
  ])("types the blob: of an embedded %s as %s, so <img>/<audio>/<video> accept it", async (name, mime) => {
    const fs = new ZipFilesystem();
    const lib: Library = {
      id: asLibraryId("L"), title: "Lib",
      exhibits: [{ id: asExhibitId("e1"), slug: SLUG, title: "V", objects: [{ id: asObjectId("o1"), source: `/assets/${name}`, label: "m" }] }],
    };
    await publishLibrary(fs, lib, () => [], { baseUrl: BASE, getAsset: async () => PNG_BYTES.slice().buffer });
    const { exhibit, revoke } = await loadPortableExhibit(openArchive(await fs.toZip()), SLUG);
    expect(resolveObjectURL(exhibit.objects[0]!.source)?.type).toBe(mime);
    revoke();
  });

  it("resolves the embedded image when the exhibit slug is itself \"assets\" (slug ↔ /assets/ collision)", async () => {
    const { exhibit, blobUrls, revoke } = await loadPortableExhibit(openArchive(await buildAssetsSlugArchive()), "assets");
    const src = exhibit.objects[0]!.source;
    expect(src.startsWith("blob:"), `expected a blob: URL for an "assets"-named exhibit, got ${src}`).toBe(true);
    expect(blobUrls).toContain(src);
    revoke();
  });

  // Zips saved before the writer stopped cutting tiles still hold them. A tile is asked for by address, and
  // nothing answers at a zip's address, so only the photo's own file can show.
  const tiledZip = async (baseUrl: string, withPhoto = true) => {
    const fs = new ZipFilesystem();
    const lib: Library = {
      id: asLibraryId("L"), title: "Lib",
      exhibits: [{ id: asExhibitId("e1"), slug: SLUG, title: "V", objects: [{ id: asObjectId("o1"), source: "/assets/big.jpg", label: "Big", width: 5000, height: 4000 }] }],
    };
    await publishLibrary(fs, lib, () => [], {
      baseUrl,
      getAsset: async () => PNG_BYTES.slice().buffer,
      tileObject: async () => ({
        descriptor: { kind: "dzi", width: 5000, height: 4000, tileSize: 254, overlap: 1, format: "image/jpeg", filesPath: "x" },
        tiles: new Map([["0/0_0.jpg", new Blob(["t"])]]),
      }),
    });
    if (!withPhoto) await (await (await (await fs.root()).getDirectory(SLUG)).getDirectory("assets")).remove("big.jpg");
    return openArchive(fs.toZip());
  };
  it.each(["", BASE])("shows a tiled photo from its own file (base %j)", async (baseUrl) => {
    const { exhibit, revoke } = await loadPortableExhibit(await tiledZip(baseUrl), SLUG);
    expect(exhibit.objects[0]!.source).toMatch(/^blob:/);
    expect(exhibit.objects[0]!.tileSource).toBeUndefined();
    revoke();
  });

  it("keeps the tiles of a photo whose own file is not in the zip, because they may still load from the site", async () => {
    const { exhibit, revoke } = await loadPortableExhibit(await tiledZip(BASE, false), SLUG);
    expect(exhibit.objects[0]!.tileSource).toMatchObject({ kind: "dzi", filesPath: `${BASE}${SLUG}/big.jpg_files` });
    revoke();
  });

  it("keeps the network tiles of a map that also has its own picture", async () => {
    const tileSource = { kind: "xyz" as const, template: "https://tiles.example/{z}/{x}/{y}.png", maxZoom: 4 };
    const fs = new ZipFilesystem();
    const lib: Library = {
      id: asLibraryId("L"), title: "Lib",
      exhibits: [{ id: asExhibitId("e1"), slug: SLUG, title: "V", objects: [{ id: asObjectId("o1"), source: `/assets/${ASSET_NAME}`, label: "map", tileSource }] }],
    };
    await publishLibrary(fs, lib, () => [], { baseUrl: BASE, getAsset: async () => PNG_BYTES.slice().buffer });
    const { exhibit, revoke } = await loadPortableExhibit(openArchive(fs.toZip()), SLUG);
    expect(exhibit.objects[0]!.source).toMatch(/^blob:/);
    expect(exhibit.objects[0]!.tileSource).toMatchObject({ kind: "xyz" });
    revoke();
  });

  it("rewrites note-body /assets/ media to a blob: URL (the NoteMedia/NoteLightbox m.url sink)", async () => {
    const { exhibit, revoke } = await loadPortableExhibit(openArchive(await buildArchiveBytes()), SLUG);
    const notes = exhibit.annotationsByObject.o1!;
    const mediaNote = notes.find((n) => {
      const v = bodyList(n)[0] as { value?: string } | undefined;
      return typeof v?.value === "string" && v.value.includes("blob:");
    });
    expect(mediaNote, "the note carrying /assets/ media must have a rewritten body").toBeDefined();
    const value = (bodyList(mediaNote!)[0] as { value: string }).value;
    expect(value.includes("/assets/")).toBe(false);
    expect(value.includes("blob:")).toBe(true);
    const parts = splitNoteMedia(value);
    expect(parts.media[0]?.kind).toBe("image");
    const url = parts.media[0]!.url;
    expect(url.startsWith("blob:")).toBe(true);
    const blob = resolveObjectURL(url);
    expect([...new Uint8Array(await blob!.arrayBuffer())]).toEqual([...PNG_BYTES]);
    revoke();
  });

  it("revoke() frees every minted blob URL", async () => {
    const { blobUrls, revoke } = await loadPortableExhibit(openArchive(await buildArchiveBytes()), SLUG);
    expect(blobUrls.length).toBeGreaterThan(0);
    const urls = [...blobUrls];
    revoke();
    expect(blobUrls.length).toBe(0);
    for (const u of urls) expect(resolveObjectURL(u)).toBeUndefined();
  });

  it("loadPortableGallery reads the exhibits.json index from the archive", async () => {
    const gallery = await loadPortableGallery(openArchive(await buildArchiveBytes()));
    expect(gallery.exhibits.map((e) => e.slug)).toContain(SLUG);
  });
});

// --- baked-thumbnail fixture (separate, per the test-fixtures rule) -----------------------------
// An imported-asset object carrying a baked thumbnail: publishLibrary copies BOTH the master (getAsset)
// AND the thumbnail (getThumbnail) and rewrites object.thumbnail to its published assets-thumb/ URL. The
// thumbnail bytes are DISTINCT from the master so a test can prove the right derivative is served.
const THUMB_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66]);
const thumbLib: Library = {
  id: asLibraryId("L"), title: "Lib",
  exhibits: [{ id: asExhibitId("e1"), slug: SLUG, title: "Voynich",
    objects: [{ id: asObjectId("o1"), source: `/assets/${ASSET_NAME}`, label: "folio 1", thumbnail: `/assets-thumb/${ASSET_NAME}` }] }],
};
async function buildThumbArchive(): Promise<Uint8Array> {
  const fs = new ZipFilesystem();
  await publishLibrary(fs, thumbLib, () => [], {
    baseUrl: BASE,
    getAsset: async (s, n) => (s === SLUG && n === ASSET_NAME ? PNG_BYTES.slice().buffer : null),
    getThumbnail: async (s, n) => (s === SLUG && n === ASSET_NAME ? THUMB_BYTES.slice().buffer : null),
  });
  return fs.toZip();
}

describe("baked thumbnail (grid-overview load perf) round-trip", () => {
  it("publishLibrary copies the thumbnail + readExhibitTree recovers its published URL (hosted path)", async () => {
    const ex = await readExhibitTree(fsJsonSource(openArchive(await buildThumbArchive())), SLUG);
    expect(ex.objects[0]!.thumbnail).toBe(`${BASE}${SLUG}/assets-thumb/${ASSET_NAME}`);
  });

  it("loadPortableExhibit mints a blob: URL for the thumbnail carrying the THUMBNAIL bytes (not the master)", async () => {
    const { exhibit, blobUrls, revoke } = await loadPortableExhibit(openArchive(await buildThumbArchive()), SLUG);
    const thumb = exhibit.objects[0]!.thumbnail!;
    expect(thumb.startsWith("blob:")).toBe(true);
    expect(blobUrls).toContain(thumb);
    const blob = resolveObjectURL(thumb);
    expect([...new Uint8Array(await blob!.arrayBuffer())]).toEqual([...THUMB_BYTES]); // the small derivative, distinct from the master
    // The master source is its OWN, distinct blob (the grid uses thumbnail; the Reader uses source).
    expect(exhibit.objects[0]!.source.startsWith("blob:")).toBe(true);
    expect(exhibit.objects[0]!.source).not.toBe(thumb);
    revoke();
  });

  // Gap-7 fixture (docs/thumbnail-mitigations.md §7-A; separate builder per the test-fixtures rule):
  // a manifest that REFERENCES an assets-thumb file the archive doesn't carry — publish the thumb
  // archive, then strip `assets-thumb/` (and optionally `assets/`) from the opened zip. This is the
  // torn-bundle shape gap 7 describes: the published absolute thumb URL can't resolve offline.
  async function buildTornThumbArchive(alsoRemoveAssets = false) {
    const fs = ZipFilesystem.fromZip(await buildThumbArchive());
    const slugDir = await (await fs.root()).getDirectory(SLUG);
    await slugDir.remove("assets-thumb");
    if (alsoRemoveAssets) await slugDir.remove("assets");
    return fs;
  }

  it("falls back to the MASTER asset's blob when the referenced thumb is absent from the archive (gap 7)", async () => {
    const { exhibit, blobUrls, revoke } = await loadPortableExhibit(await buildTornThumbArchive(), SLUG);
    const o = exhibit.objects[0]!;
    expect(o.source.startsWith("blob:")).toBe(true);
    expect(o.thumbnail).toBe(o.source); // degraded to the master's blob, NOT the dead absolute URL
    expect(blobUrls).toContain(o.thumbnail);
    const blob = resolveObjectURL(o.thumbnail!);
    expect([...new Uint8Array(await blob!.arrayBuffer())]).toEqual([...PNG_BYTES]); // master bytes, not THUMB_BYTES
    revoke();
  });

  it("leaves the thumbnail URL as-is when BOTH thumb and master are absent (existing behavior)", async () => {
    const { exhibit, revoke } = await loadPortableExhibit(await buildTornThumbArchive(true), SLUG);
    const o = exhibit.objects[0]!;
    expect(o.source).toBe(`${BASE}${SLUG}/assets/${ASSET_NAME}`); // master didn't mint either
    expect(o.thumbnail).toBe(`${BASE}${SLUG}/assets-thumb/${ASSET_NAME}`); // unchanged — no blob to degrade to
    revoke();
  });

  it("drops the thumbnail when getThumbnail is absent — no manifest ref to an unpublished file", async () => {
    const fs = new ZipFilesystem();
    await publishLibrary(fs, thumbLib, () => [], {
      baseUrl: BASE,
      getAsset: async (s, n) => (s === SLUG && n === ASSET_NAME ? PNG_BYTES.slice().buffer : null),
      // no getThumbnail wired → the working `/assets-thumb/` ref must be stripped at publish
    });
    const ex = await readExhibitTree(fsJsonSource(ZipFilesystem.fromZip(fs.toZip())), SLUG);
    expect(ex.objects[0]!.thumbnail).toBeUndefined();
  });
});
