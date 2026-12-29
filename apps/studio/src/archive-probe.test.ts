import { describe, it, expect } from "vitest";
import { MAX_MASTER_DIM, ZIP_FORMAT_LIMITS } from "@render/core";
import { WEB_TIER_H264, WEB_TIER_VP9 } from "./video-profiles.js";
import {
  probeArchive, probedKind, cappedPixels, tileFileCount, humanBytes,
  WEB_TIER, ARCHIVAL_WEBP_BYTES_PER_PIXEL, WEB_TIER_OPUS_KBPS, AUDIO_SOURCE_KBPS,
  GITHUB_PAGES_LIMITS, OBJECT_STORAGE_PRICING, TILE_MIN_EDGE, ARCHIVAL_FILE_RATIO_CEILING,
  PUBLISH_FIXED_FILES, PUBLISH_FILES_PER_EXHIBIT, PUBLISH_FILES_PER_OBJECT,
  type ProbedFile, type DestinationId, type QualityTier,
} from "./archive-probe.js";

// --- fixture builders -------------------------------------------------------------------------
// Synthetic INVENTORIES, not synthetic images: the probe never reads bytes, so a fixture only has to
// carry the four facts a folder pick hands over (name, path, type, size) plus optional samples.

const MB = 1024 * 1024;
const GB = 1024 * MB;

function img(i: number, opts: { bytes: number; width?: number; height?: number; ext?: string; type?: string } = { bytes: 5 * MB }): ProbedFile {
  const ext = opts.ext ?? "jpg";
  return {
    name: `scan-${i}.${ext}`,
    relativePath: `Archive/scan-${i}.${ext}`,
    type: opts.type ?? (ext === "tif" || ext === "tiff" ? "" : `image/${ext === "jpg" ? "jpeg" : ext}`),
    bytes: opts.bytes,
    ...(opts.width !== undefined ? { width: opts.width } : {}),
    ...(opts.height !== undefined ? { height: opts.height } : {}),
  };
}

function audio(i: number, opts: { bytes: number; ext?: string; durationSec?: number }): ProbedFile {
  const ext = opts.ext ?? "wav";
  return {
    name: `interview-${i}.${ext}`,
    relativePath: `Archive/audio/interview-${i}.${ext}`,
    type: "",
    bytes: opts.bytes,
    ...(opts.durationSec !== undefined ? { durationSec: opts.durationSec } : {}),
  };
}

function video(i: number, opts: { bytes: number; durationSec?: number }): ProbedFile {
  return {
    name: `reel-${i}.mp4`,
    relativePath: `Archive/video/reel-${i}.mp4`,
    type: "video/mp4",
    bytes: opts.bytes,
    ...(opts.durationSec !== undefined ? { durationSec: opts.durationSec } : {}),
  };
}

const verdict = (p: ReturnType<typeof probeArchive>, d: DestinationId, t: QualityTier) => {
  const v = p.destinations.find((x) => x.destination === d && x.tier === t);
  if (!v) throw new Error(`no verdict for ${d}/${t}`);
  return v;
};

// --- the three inventories the ticket names ---------------------------------------------------

/** A 300-file photo folder: a local-history society's scanned prints, every image sampled.
 *  2.5 MB per 12 Mpx file is 0.21 bytes/px — the source bpp actually MEASURED on the corpus in
 *  `scripts/perf/webptierbench.ts` (0.206-0.217 on the three photographic/manuscript masters), not a
 *  round number picked to make the test come out. */
const PHOTO_FOLDER: ProbedFile[] = Array.from({ length: 300 }, (_, i) =>
  img(i, { bytes: 2.5 * MB, width: 4000, height: 3000 }),
);

/** A 10,000-file, 20 GB digitization archive of 6000x4500 TIFF masters — the map's target scale. */
const BIG_TIFF_ARCHIVE: ProbedFile[] = Array.from({ length: 10_000 }, (_, i) =>
  img(i, { bytes: 2 * MB + 96 * 1024, ext: "tif", width: 6000, height: 4500 }),
);

/** An oral-history collection: 200 hours of WAV plus a handful of reference photos. */
const WAV_BYTES_PER_HOUR = 44_100 * 2 * 2 * 3600;
const AV_FOLDER: ProbedFile[] = [
  // One hour of 44.1 kHz / 16-bit / stereo PCM is EXACTLY 44100*2*2*3600 = 635,040,000 bytes.
  ...Array.from({ length: 200 }, (_, i) => audio(i, { bytes: WAV_BYTES_PER_HOUR, durationSec: 3600 })),
  ...Array.from({ length: 20 }, (_, i) => img(i, { bytes: 4 * MB, width: 3000, height: 2000 })),
];

// ===============================================================================================
describe("probedKind — classification delegates to folder-import, so probe and import agree", () => {
  it("classifies the three media kinds", () => {
    expect(probedKind(img(1, { bytes: 1 }))).toBe("image");
    expect(probedKind(audio(1, { bytes: 1 }))).toBe("audio");
    expect(probedKind(video(1, { bytes: 1 }))).toBe("video");
  });
  it("types a .tif from the extension, exactly as folder import does", () => {
    expect(probedKind(img(1, { bytes: 1, ext: "tif" }))).toBe("image");
  });
  it("skips hidden paths and non-media", () => {
    expect(probedKind({ name: "notes.txt", relativePath: "Archive/notes.txt", type: "text/plain", bytes: 10 })).toBeNull();
    expect(probedKind({ name: "a.jpg", relativePath: "Archive/.thumbnails/a.jpg", type: "image/jpeg", bytes: 10 })).toBeNull();
    expect(probedKind({ name: "Thumbs.db", relativePath: "Archive/Thumbs.db", type: "", bytes: 10 })).toBeNull();
  });
});

it("small pictures do not get larger at Web quality, by the numbers of the window either", () => {
  const files = Array.from({ length: 1200 }, (_, i) => ({ name: `${i}.jpg`, relativePath: `${i}.jpg`, type: "image/jpeg", bytes: 85_000, width: 1600, height: 1200, isStored: true }));
  const { archival, web } = probeArchive(files).tiers;
  expect(web.publishedBytes).toBe(archival.publishedBytes);
});

describe("cappedPixels — the cap is on the LONGER EDGE, applied to a pixel count", () => {
  it("leaves an image already inside the cap untouched", () => {
    expect(cappedPixels(1000 * 800, 1.25, 2400)).toBe(1000 * 800);
  });
  it("caps a 4:3 image to exactly the fitWithin result", () => {
    // 6000x4500 capped at 2400 -> 2400x1800.
    expect(cappedPixels(6000 * 4500, 6000 / 4500, 2400)).toBeCloseTo(2400 * 1800, 0);
  });
  it("caps a square image correctly (aspect 1 is not a special case)", () => {
    expect(cappedPixels(5000 * 5000, 1, 2500)).toBeCloseTo(2500 * 2500, 0);
  });
  it("caps an extreme panorama by its long edge, not its area", () => {
    // 8000x1000 at 2400 -> 2400x300 = 720,000 px, NOT sqrt-of-area scaling.
    expect(cappedPixels(8000 * 1000, 8, 2400)).toBeCloseTo(2400 * 300, 0);
  });
  it("returns zero for a zero-pixel image rather than NaN", () => {
    expect(cappedPixels(0, 1.33, 2400)).toBe(0);
  });
});

describe("tileFileCount — delegates to render-core's dziPyramid", () => {
  it("matches the count PROBE-tiling-threshold measured against the real slicer", () => {
    // That ledger's table: 6000x4500 -> 592 tiles/object, measured AND analytic.
    expect(tileFileCount(6000, 4500)).toBe(592);
    expect(tileFileCount(4096, 3072)).toBe(320);
    expect(tileFileCount(2400, 1800)).toBe(117);
  });
  it("is zero for a degenerate size instead of throwing", () => {
    expect(tileFileCount(0, 100)).toBe(0);
  });
});

// ===============================================================================================
describe("the file-count model reconciles with a measured published tree", () => {
  it("reproduces PROBE-tiling-threshold's measured 31-file untiled baseline", () => {
    // That bench published 2 exhibits x 3 objects with tiling off and walked the tree: 31 files.
    const files = Array.from({ length: 6 }, (_, i) => img(i, { bytes: 1 * MB, width: 800, height: 600 }));
    const p = probeArchive(files, { exhibitCount: 2, tileThresholdPx: Infinity });
    expect(p.tiers.archival.publishedFiles).toBe(31 + 2);
    // And the constants add up the way the comment in the module claims.
    expect(PUBLISH_FIXED_FILES + 2 * PUBLISH_FILES_PER_EXHIBIT + 6 * PUBLISH_FILES_PER_OBJECT).toBe(31 + 2); // archie-files.json and search.json came after that count
  });
});

// ===============================================================================================
describe("inventory 1 — a 300-file photo folder", () => {
  const p = probeArchive(PHOTO_FOLDER, { exhibitCount: 1 });

  it("reports the shape the create-dialog panel needs", () => {
    expect(p.folder.mediaFiles).toBe(300);
    expect(p.folder.images).toBe(300);
    expect(p.folder.audio).toBe(0);
    expect(p.folder.mediaBytes).toBe(300 * 2.5 * MB);
    expect(p.confidence.imagesSampledFraction).toBe(1);
  });

  it("estimates the archival tier as the source bytes, because ingest stores a within-cap JPEG untouched", () => {
    // downscaleIfNeeded only re-encodes above MAX_MASTER_DIM. 4000px < 6000px.
    expect(p.tiers.archival.publishedBytes).toBe(300 * 2.5 * MB);
  });

  it("estimates the web tier from the pinned WebP bpp at the pinned cap", () => {
    // 4000x3000 -> 2400x1800 = 4,320,000 px x 0.1476 bpp.
    const perImage = 2400 * 1800 * WEB_TIER.bytesPerPixel;
    expect(p.tiers.web.publishedBytes).toBeCloseTo(300 * perImage, -3);
    expect(p.tiers.web.publishedBytes / p.tiers.archival.publishedBytes).toBeLessThan(0.65);
  });

  it("recommends GitHub Pages at ARCHIVAL quality — losing fidelity buys nothing when it already fits free", () => {
    expect(p.recommendation).toEqual({
      destination: "github-pages",
      tier: "archival",
      why: expect.stringContaining("full quality"),
    });
    expect(verdict(p, "github-pages", "archival").fits).toBe(true);
  });

  it("fits the zip too, and says the zip is the one that carries originals", () => {
    const z = verdict(p, "zip", "web");
    expect(z.fits).toBe(true);
    expect(z.carriesOriginals).toBe(true);
    // published tree + one original per object.
    expect(z.estimatedFiles).toBe(p.tiers.web.publishedFiles + 300);
    expect(z.estimatedBytes).toBeGreaterThan(300 * 2.5 * MB);
  });

  it("prices object storage as free at this size — under R2's 10 GB tier", () => {
    const os = verdict(p, "object-storage", "archival");
    expect(os.estimatedMonthlyCostUsd).toBe(0);
    expect(os.reason).toContain("free — under the 10 GB free tier");
  });
});

// ===============================================================================================
describe("inventory 2 — a 10,000-file, 20 GB TIFF archive", () => {
  const p = probeArchive(BIG_TIFF_ARCHIVE, { exhibitCount: 12 });

  it("sees 10,000 images and ~20 GB", () => {
    expect(p.folder.images).toBe(10_000);
    expect(p.folder.mediaBytes / GB).toBeCloseTo(20, 0);
  });

  it("models the archival master as a WebP re-encode, because a TIFF has no browser decoder", () => {
    // Every TIFF goes through transcodeTiff regardless of size, so archival is bpp-modelled, not
    // pass-through: 6000x4500 x 0.2971.
    const perMaster = 6000 * 4500 * ARCHIVAL_WEBP_BYTES_PER_PIXEL;
    // ...plus DZI tiles, since 6000px is over today's 4096px TILE_MIN_EDGE.
    expect(p.tiers.archival.publishedBytes).toBeGreaterThan(10_000 * perMaster);
    expect(p.tiers.archival.tileFiles).toBe(10_000 * tileFileCount(6000, 4500));
  });

  it("blows every free destination at archival quality — the map's central claim", () => {
    const gh = verdict(p, "github-pages", "archival");
    expect(gh.fits).toBe(false);
    const zip = verdict(p, "zip", "archival");
    expect(zip.fits).toBe(false);
    // A zip has no tiles, so what stops it is the size of the scans, not the number of files.
    expect(zip.reason).toContain("too big");
    expect(zip.estimatedFiles).toBeLessThan(ZIP_FORMAT_LIMITS.maxEntries);
  });

  it("the web tier never tiles — the cap sits below every threshold under consideration", () => {
    expect(p.tiers.web.tileFiles).toBe(0);
    expect(WEB_TIER.maxDim).toBeLessThan(TILE_MIN_EDGE);
    expect(WEB_TIER.maxDim).toBeLessThan(MAX_MASTER_DIM);
  });

  it("recommends object storage at WEB quality — archival fits there but costs ~198x the files", () => {
    // 5.9 GB at web quality is already over the 1 GB Pages ceiling, so object storage is the next
    // route. Archival FITS it (object storage has no cap) and is still the wrong answer: DZI slicing
    // takes it from ~30k files to ~5.96M, which is a different publishing problem, not a better
    // version of the same one. ARCHIVAL_FILE_RATIO_CEILING is what encodes that.
    expect(verdict(p, "github-pages", "web").fits).toBe(false);
    expect(verdict(p, "object-storage", "archival").fits).toBe(true);
    expect(p.tiers.archival.publishedFiles / p.tiers.web.publishedFiles).toBeGreaterThan(ARCHIVAL_FILE_RATIO_CEILING);
    expect(p.recommendation?.destination).toBe("object-storage");
    expect(p.recommendation?.tier).toBe("web");
    expect(p.recommendation?.why).toContain("deep-zoom tiles");
  });

  it("prefers ARCHIVAL again once Archie-53e3 removes the tile tax — the ceiling is not a permanent veto", () => {
    // Priced so BOTH tiers are free, isolating the file-ratio rule from the free-vs-paid one. Under
    // real R2 pricing archival still loses here, on cost — pinned separately in the next test.
    const freeHost = { label: "a host of your own", usdPerGbMonth: 0, freeGbMonth: 0 };
    const before = probeArchive(BIG_TIFF_ARCHIVE, { exhibitCount: 12, storagePricing: freeHost });
    expect(before.recommendation?.tier).toBe("web");

    const after = probeArchive(BIG_TIFF_ARCHIVE, { exhibitCount: 12, tileThresholdPx: MAX_MASTER_DIM, storagePricing: freeHost });
    expect(after.tiers.archival.publishedFiles / after.tiers.web.publishedFiles).toBeLessThan(ARCHIVAL_FILE_RATIO_CEILING);
    expect(after.recommendation?.tier).toBe("archival");
  });

  it("prefers WEB on cost alone when archival would turn a free route into a paid one", () => {
    // Tile tax removed, so the file-ratio rule cannot be what decides here: ~100 GB archival at
    // $0.015/GB is real money where 5.9 GB at web quality sits inside R2's free tier.
    const noTiles = probeArchive(BIG_TIFF_ARCHIVE, { exhibitCount: 12, tileThresholdPx: MAX_MASTER_DIM });
    expect(noTiles.tiers.archival.publishedFiles / noTiles.tiers.web.publishedFiles).toBeLessThan(ARCHIVAL_FILE_RATIO_CEILING);
    expect(noTiles.recommendation?.tier).toBe("web");
    expect(noTiles.recommendation?.why).toContain("/month to host");
    expect(noTiles.recommendation?.why).toContain("is free");
  });

  it("falls through to object storage when the platform has no folder sink (Firefox/Safari)", () => {
    const ff = probeArchive(BIG_TIFF_ARCHIVE, { exhibitCount: 12, capabilities: { folderSink: false } });
    expect(verdict(ff, "folder", "web").fits).toBe(false);
    expect(verdict(ff, "folder", "web").reason).toContain("desktop app or Chrome");
    expect(verdict(ff, "object-storage", "web").fits).toBe(false);
    // Nothing is left: GitHub Pages is over, folder and object storage are unreachable, the zip is
    // over its size cap. That is the honest dead end the ticket asks for.
    expect(ff.recommendation).toBeNull();
    expect(ff.blockers.length).toBeGreaterThan(0);
    expect(ff.blockers.join(" ")).toContain("desktop app");
  });

  it("Archie-53e3's proposed threshold removes the tile tax without touching anything else", () => {
    const after = probeArchive(BIG_TIFF_ARCHIVE, { exhibitCount: 12, tileThresholdPx: MAX_MASTER_DIM });
    expect(after.tiers.archival.tileFiles).toBe(0);
    expect(after.tiers.archival.publishedFiles).toBeLessThan(p.tiers.archival.publishedFiles / 100);
    // The tiling threshold is a PARAMETER precisely so this comparison is one call, not a code edit.
    expect(after.tiers.archival.publishedBytes).toBeLessThan(p.tiers.archival.publishedBytes);
  });
});

// ===============================================================================================
describe("inventory 3 — an AV-heavy folder (Opus is the difference between borderline and dead)", () => {
  const p = probeArchive(AV_FOLDER, { exhibitCount: 3 });

  it("counts 200 hours of audio", () => {
    expect(p.folder.audio).toBe(200);
    expect(p.sample.audioSeconds).toBe(200 * 3600);
  });

  it("shrinks WAV to Opus by about 40x — the factor Archie-4b0a's audio decision was made on", () => {
    const wavBytes = 200 * WAV_BYTES_PER_HOUR;
    const opusBytes = p.tiers.web.bytesByMedia.audio;
    expect(p.tiers.archival.bytesByMedia.audio).toBe(wavBytes);
    // The factor is 1411 kbps / 32 kbps = 44.1x by construction, and the map's "~40x" (Archie-34a2
    // MEASURED FACTS: 100 hrs = 60 GB WAV -> ~1.4 GB Opus) is that rounded. The band is wide enough
    // to hold both and narrow enough that changing WEB_TIER_OPUS_KBPS breaks it.
    expect(wavBytes / opusBytes).toBeGreaterThan(40);
    expect(wavBytes / opusBytes).toBeLessThan(48);
    expect(wavBytes / opusBytes).toBeCloseTo(1411.2 / WEB_TIER_OPUS_KBPS, 1);
    // Absolute: 200 hrs of Opus at the pinned bitrate. Computed from the constant, never remembered.
    expect(opusBytes).toBeCloseTo((200 * 3600 * WEB_TIER_OPUS_KBPS * 1000) / 8, 5);
    expect(opusBytes / GB).toBeCloseTo(2.7, 1);
  });

  it("infers duration from the source bitrate when the caller could not sample it", () => {
    const unsampled = probeArchive([audio(0, { bytes: WAV_BYTES_PER_HOUR })], { exhibitCount: 1 });
    // WAV at the table's 1411 kbps recovers the hour to within 0.1% — uncompressed audio's bitrate
    // is a fact about the format, so this branch is exact for exactly the format that matters most.
    expect(unsampled.sample.audioSeconds).toBeCloseTo(WAV_BYTES_PER_HOUR / ((AUDIO_SOURCE_KBPS["audio/wav"]! * 1000) / 8), 0);
    expect(Math.abs(unsampled.sample.audioSeconds - 3600) / 3600).toBeLessThan(0.02);
  });

  it("never makes a file bigger by transcoding it", () => {
    // A 64 kbps opus file re-encoded at a 32 kbps target would shrink; a 16 kbps one must not grow.
    const tiny = probeArchive([{ name: "a.ogg", relativePath: "A/a.ogg", type: "audio/ogg", bytes: 1000, durationSec: 3600 }], {});
    expect(tiny.tiers.web.bytesByMedia.audio).toBe(1000);
  });

  it("recommends object storage at web quality, and names audio as the driver", () => {
    expect(p.tiers.web.driver).toBe("audio");
    // 2.7 GB of Opus is past the 1 GB Pages ceiling, so object storage is next — and there the
    // 118 GB of WAV would cost real money while 2.7 GB of Opus is free, which is the
    // "free and good, or paid and archival?" question answered in the user's favour.
    expect(verdict(p, "github-pages", "web").fits).toBe(false);
    expect(p.recommendation?.destination).toBe("object-storage");
    expect(p.recommendation?.tier).toBe("web");
    expect(p.recommendation?.why).toContain("is free");
  });
});

// ===============================================================================================
describe("video is told, never transcoded (Archie-4b0a graduated it out to Archie-7e6f)", () => {
  // This suite pins the NO-TARGET case — a probe that has not resolved a transcode must not claim a
  // shrink it has not verified. The target-aware case (the Archie-7e6f follow-up, now landed) is the
  // describe below it.
  const withVideo: ProbedFile[] = [
    ...Array.from({ length: 50 }, (_, i) => img(i, { bytes: 5 * MB, width: 3000, height: 2000 })),
    ...Array.from({ length: 12 }, (_, i) => video(i, { bytes: 8 * GB, durationSec: 3600 })),
  ];
  const p = probeArchive(withVideo, { exhibitCount: 2 });

  it("costs video identically at both tiers — the quality toggle must not imply otherwise", () => {
    expect(p.tiers.web.bytesByMedia.video).toBe(12 * 8 * GB);
    expect(p.tiers.archival.bytesByMedia.video).toBe(p.tiers.web.bytesByMedia.video);
  });

  it("names video as the driver and says so in the recommendation", () => {
    expect(p.tiers.web.driver).toBe("video");
    expect(p.recommendation?.why).toContain("video file");
    expect(p.recommendation?.why).toContain("both qualities");
  });

  it("forces a paid or local destination — 96 GB has no free home", () => {
    expect(verdict(p, "github-pages", "web").fits).toBe(false);
    expect(verdict(p, "zip", "web").fits).toBe(false); // past the 4 GiB classic-zip cap
    const os = verdict(p, "object-storage", "web");
    expect(os.fits).toBe(true);
    expect(os.estimatedMonthlyCostUsd).toBeGreaterThan(1);
  });
});

// ===============================================================================================
describe("video IS modelled when a transcode is reachable (Archie-7e6f's named follow-up, now landed)", () => {
  // `ProbeOptions.videoTarget` is the profile THIS machine resolved. With it, the web tier quotes
  // the honest `target bitrate × sampled duration` figure instead of the full-size over-estimate;
  // without it (the suite above) nothing changes. The archival tier is untouched in both cases.
  const withVideo: ProbedFile[] = [
    ...Array.from({ length: 50 }, (_, i) => img(i, { bytes: 5 * MB, width: 3000, height: 2000 })),
    ...Array.from({ length: 12 }, (_, i) => video(i, { bytes: 8 * GB, durationSec: 3600 })),
  ];

  it("counts the H.264 web tier at WEB_TIER_VIDEO_KBPS × duration, not full size", () => {
    const p = probeArchive(withVideo, { exhibitCount: 2, videoTarget: WEB_TIER_H264 });
    // 12 videos × 1 h at (2000 + 128) kbit/s — the same stated-bitrate model `estimateWebTierVideoBytes`
    // uses, so the probe and the tell can never disagree about the default profile.
    const perVideo = Math.round(((WEB_TIER_H264.webBitrateKbps + WEB_TIER_H264.audioKbps) * 1000 * 3600) / 8);
    expect(p.tiers.web.bytesByMedia.video).toBe(12 * perVideo);
    expect(p.tiers.web.bytesByMedia.video).toBeLessThan(12 * 8 * GB);
    // The archival tier keeps counting the originals — a web-tier shrink never touches it.
    expect(p.tiers.archival.bytesByMedia.video).toBe(12 * 8 * GB);
  });

  it("does not claim video publishes unchanged when the web tier shrinks it", () => {
    const p = probeArchive(withVideo, { exhibitCount: 2, videoTarget: WEB_TIER_H264 });
    expect(p.tiers.web.driver).toBe("video"); // still the driver, so the claim is reachable
    expect(p.recommendation).not.toBeNull();
    expect(p.recommendation!.why).not.toContain("both qualities");
  });

  it("follows the RESOLVED profile's own bitrate — VP9's lower figure, not H.264's", () => {
    const p = probeArchive(withVideo, { exhibitCount: 2, videoTarget: WEB_TIER_VP9 });
    const perVideo = Math.round(((WEB_TIER_VP9.webBitrateKbps + WEB_TIER_VP9.audioKbps) * 1000 * 3600) / 8);
    expect(p.tiers.web.bytesByMedia.video).toBe(12 * perVideo);
    expect(p.tiers.web.bytesByMedia.video).toBeLessThan(12 * 8 * GB);
  });

  it("keeps the full-size count for a video whose duration was never sampled — the SAFE direction", () => {
    const unsampled = [video(0, { bytes: 8 * GB })];
    const p = probeArchive(unsampled, { exhibitCount: 1, videoTarget: WEB_TIER_H264 });
    expect(p.tiers.web.bytesByMedia.video).toBe(8 * GB);
    expect(p.tiers.archival.bytesByMedia.video).toBe(8 * GB);
  });

  it("an explicit null target behaves exactly like no target at all", () => {
    const explicit = probeArchive(withVideo, { exhibitCount: 2, videoTarget: null });
    const absent = probeArchive(withVideo, { exhibitCount: 2 });
    expect(explicit.tiers.web.bytesByMedia.video).toBe(absent.tiers.web.bytesByMedia.video);
    expect(explicit.tiers.web.bytesByMedia.video).toBe(12 * 8 * GB);
  });
});

// ===============================================================================================
describe("edge cases", () => {
  it("an empty folder probes to zeros and recommends the best destination rather than crashing", () => {
    const p = probeArchive([]);
    expect(p.folder.mediaFiles).toBe(0);
    expect(p.tiers.web.publishedBytes).toBe(0);
    expect(p.tiers.web.driver).toBeNull();
    expect(p.confidence.imagesSampledFraction).toBe(1);
    expect(p.blockers).toEqual([]);
    expect(p.recommendation?.destination).toBe("github-pages");
    // Even an empty library publishes the fixed site files.
    expect(p.tiers.web.publishedFiles).toBe(PUBLISH_FIXED_FILES + PUBLISH_FILES_PER_EXHIBIT);
  });

  it("a folder of only non-media counts no media files or bytes", () => {
    const p = probeArchive([
      { name: "catalogue.csv", relativePath: "A/catalogue.csv", type: "text/csv", bytes: 4096 },
      { name: "readme.txt", relativePath: "A/readme.txt", type: "text/plain", bytes: 512 },
    ]);
    expect(p.folder.mediaFiles).toBe(0);
    expect(p.folder.mediaBytes).toBe(0);
  });

  it("a single huge TIFF is capped at MAX_MASTER_DIM before anything is costed", () => {
    // 20000x15000 = 300 Mpx, 900 MB. Ingest caps it to 6000x4500 = 27 Mpx first.
    const p = probeArchive([img(0, { bytes: 900 * MB, ext: "tif", width: 20_000, height: 15_000 })]);
    expect(p.tiers.web.bytesByMedia.image).toBeCloseTo(2400 * 1800 * WEB_TIER.bytesPerPixel, -2);
    // The archival master is capped too — nowhere near the 900 MB source.
    const masterOnly = 6000 * 4500 * ARCHIVAL_WEBP_BYTES_PER_PIXEL;
    expect(p.tiers.archival.bytesByMedia.image).toBeLessThan(900 * MB);
    expect(p.tiers.archival.bytesByMedia.image).toBeGreaterThan(masterOnly);
    // But the ORIGINAL is retained at full size, and only the zip carries it.
    expect(p.tiers.archival.originalBytes).toBe(900 * MB);
    expect(verdict(p, "zip", "archival").estimatedBytes).toBeGreaterThan(900 * MB);
    expect(verdict(p, "github-pages", "archival").estimatedBytes).toBeLessThan(900 * MB);
  });

  it("estimates an unsampled image from its OWN byte size, so a mixed folder keeps its spread", () => {
    // One sampled 6 MB / 12 Mpx image sets 2 px per byte; the 60 MB neighbour must be estimated at
    // ~120 Mpx, not at the sampled image's 12 Mpx.
    const p = probeArchive([
      img(0, { bytes: 6 * MB, width: 4000, height: 3000 }),
      img(1, { bytes: 60 * MB }),
    ]);
    expect(p.sample.pixelsPerSourceByte).toBeCloseTo((4000 * 3000) / (6 * MB), 6);
    expect(p.confidence.imagesSampledFraction).toBe(0.5);
    // Both cap to the same web-tier size, so the web estimate cannot show the difference — the
    // ARCHIVAL one can: the big file is over MAX_MASTER_DIM and is therefore re-encoded, while the
    // sampled one passes through at its source size.
    expect(p.tiers.archival.bytesByMedia.image).toBeLessThan(6 * MB + 60 * MB);
  });

  it("with no sample at all, falls back to the cap — over-stating, never under-stating", () => {
    const none = probeArchive([img(0, { bytes: 5 * MB })]);
    expect(none.sample.pixelsPerSourceByte).toBeNull();
    expect(none.confidence.imagesSampledFraction).toBe(0);
    // The fallback image is assumed AT the cap, so its web estimate is the full capped size.
    expect(none.tiers.web.bytesByMedia.image).toBeCloseTo(cappedPixels(MAX_MASTER_DIM * MAX_MASTER_DIM, 4 / 3, WEB_TIER.maxDim) * WEB_TIER.bytesPerPixel, -2);
  });
});

// ===============================================================================================
describe("a .archie.zip has no tiles, and a website does", () => {
  const large = Array.from({ length: 5 }, (_, i) => img(i, { bytes: 5 * MB, width: 6000, height: 4000 }));
  const p = probeArchive(large, {});
  const { archival, web } = p.tiers;

  it("the zip's size is the photos alone, at either quality", () => {
    expect(archival.zipBytes).toBe(5 * 5 * MB);
    expect(web.zipBytes).toBe(web.publishedBytes);
  });

  it("the zip row counts neither the bytes nor the files of tiles", () => {
    expect(verdict(p, "zip", "archival").estimatedBytes).toBe(archival.zipBytes + archival.originalBytes);
    expect(verdict(p, "zip", "archival").estimatedFiles).toBe(verdict(p, "zip", "web").estimatedFiles);
  });

  it("every website row still counts them", () => {
    expect(archival.tileFiles).toBeGreaterThan(5 * 500);
    for (const d of ["github-pages", "folder", "object-storage"] as const) {
      expect(verdict(p, d, "archival").estimatedBytes).toBeCloseTo(5 * 5 * MB * 3.9);
      expect(verdict(p, d, "archival").estimatedFiles).toBe(archival.publishedFiles);
    }
    expect(p.recommendation).toMatchObject({ destination: "github-pages", tier: "web" });
    expect(p.recommendation!.why).toContain("deep-zoom tiles");
  });
});

describe("destination limits are the REAL ones, and the zip's are a parameter", () => {
  it("cites GitHub's published 1 GB site limit", () => {
    expect(GITHUB_PAGES_LIMITS.maxSiteBytes).toBe(1024 * 1024 * 1024);
  });

  it("refuses GitHub Pages at exactly one byte over the published limit, and allows it at the limit", () => {
    // Sixteen videos that land the tree exactly on the boundary, each well under the per-file limit.
    const videos = (extra: number) => Array.from({ length: 16 }, (_, i) =>
      video(i, { bytes: GITHUB_PAGES_LIMITS.maxSiteBytes / 16 + (i === 0 ? extra : 0) }));
    const at = probeArchive(videos(0), {});
    expect(verdict(at, "github-pages", "web").fits).toBe(true);
    const over = probeArchive(videos(1), {});
    expect(verdict(over, "github-pages", "web").fits).toBe(false);
    expect(verdict(over, "github-pages", "web").reason).toContain("no larger than 1 GB");
  });

  it("refuses GitHub Pages when one file is over the 100 MiB GitHub accepts, and names the file and its size", () => {
    const limit = 100 * 1024 * 1024;
    expect(verdict(probeArchive([video(0, { bytes: limit })], {}), "github-pages", "archival").fits).toBe(true);
    const over = verdict(probeArchive([video(0, { bytes: 300 * 1024 * 1024 }), video(1, { bytes: 10 })], {}), "github-pages", "archival");
    expect(over.fits).toBe(false);
    expect(over.reason).toContain("reel-0.mp4 is 300 MB");
    expect(over.reason).toContain("100 MB");
  });

  it("refuses GitHub Pages on file count even when the bytes fit, and says how long it would take", () => {
    // 2,000 tiny images: well under 1 GB, but 6,000+ files at 80 writes/min.
    const many = probeArchive(Array.from({ length: 2000 }, (_, i) => img(i, { bytes: 40 * 1024, width: 800, height: 600 })), {});
    expect(many.tiers.web.publishedBytes).toBeLessThan(GITHUB_PAGES_LIMITS.maxSiteBytes);
    const gh = verdict(many, "github-pages", "web");
    expect(gh.fits).toBe(false);
    expect(gh.reason).toContain("too many files");
    expect(gh.estimatedUploadMinutes).toBeCloseTo(gh.estimatedFiles / GITHUB_PAGES_LIMITS.contentWritesPerMinute, 5);
  });

  it("takes the zip caps as a PARAMETER, so Archie-1cf0's Zip64 writer is one argument away", () => {
    const files = Array.from({ length: 30_000 }, (_, i) => img(i, { bytes: 200 * 1024, width: 1200, height: 900 }));
    const classic = probeArchive(files, {});
    expect(verdict(classic, "zip", "web").fits).toBe(false);
    expect(verdict(classic, "zip", "web").reason).toContain("65,535");

    const zip64 = probeArchive(files, { zipLimits: { maxEntries: 2 ** 32 - 1, maxBytes: 2 ** 53 } });
    expect(verdict(zip64, "zip", "web").fits).toBe(true);
  });

  it("prices object storage from R2's published rate, with the free tier taken off the top", () => {
    expect(OBJECT_STORAGE_PRICING.usdPerGbMonth).toBe(0.015);
    expect(OBJECT_STORAGE_PRICING.freeGbMonth).toBe(10);
    const p = probeArchive([video(0, { bytes: 110 * GB })], {});
    const os = verdict(p, "object-storage", "archival");
    // 110 GB, rounded up, minus the 10 GB free, at $0.015 = $1.50.
    expect(os.estimatedMonthlyCostUsd).toBeCloseTo(100 * 0.015, 6);
  });

  it("greys folder AND object storage together on a browser with no folder picker — Archie never touches credentials", () => {
    const p = probeArchive(PHOTO_FOLDER, { capabilities: { folderSink: false } });
    expect(verdict(p, "folder", "archival").fits).toBe(false);
    expect(verdict(p, "object-storage", "archival").fits).toBe(false);
    // GitHub Pages and the zip are untouched by the capability — this folder still has a route.
    expect(verdict(p, "github-pages", "archival").fits).toBe(true);
    expect(p.blockers).toEqual([]);
  });
});

// ===============================================================================================
describe("the pinned web-tier params are held to their MEASURED values, not to themselves", () => {
  // WHY THIS BLOCK EXISTS: every estimator assertion elsewhere computes its expectation FROM
  // WEB_TIER.bytesPerPixel, so it is a tautology — proven by injection, bpp 0.1476 -> 0.30 left all
  // 46 tests green. These assertions carry the measured numbers as LITERALS so a constant that drifts
  // from the sweep fails, and they pin the DECISION CRITERION rather than only the value.

  it("carries the values scripts/perf/webptierbench.ts measured on 2026-07-27", () => {
    expect(WEB_TIER.maxDim).toBe(2400);
    expect(WEB_TIER.quality).toBe(0.8);
    // Pooled mean over 6 masters x 3 output dimensions at q0.80.
    expect(WEB_TIER.bytesPerPixel).toBeCloseTo(0.1476, 4);
    expect(WEB_TIER.bytesPerPixelRange).toEqual([0.05, 0.2345]);
    // Mean of the five within-cap masters re-encoded at q0.92.
    expect(ARCHIVAL_WEBP_BYTES_PER_PIXEL).toBeCloseTo(0.2971, 4);
  });

  it("keeps the map's 1,000-image reference library inside GitHub Pages' 1 GB, with headroom", () => {
    // THIS is the criterion (2400, 0.80) was pinned against — Archie-34a2's own reference point,
    // 1,000 images at 4000x6000. The sweep's alternatives were rejected here: q0.9 lands 0.89 GB and
    // 3200px lands 0.91 GB, both of which lose the free destination once thumbnails and pages count.
    // A bpp or maxDim that drifts upward fails this, which is exactly what the injection did not.
    const reference = Array.from({ length: 1000 }, (_, i) => img(i, { bytes: 12 * MB, width: 4000, height: 6000 }));
    const p = probeArchive(reference, { exhibitCount: 20 });
    expect(p.tiers.web.publishedBytes).toBeLessThan(0.75 * GITHUB_PAGES_LIMITS.maxSiteBytes);
    expect(p.tiers.web.publishedBytes / GB).toBeCloseTo(0.54, 1);
    expect(verdict(p, "github-pages", "web").fits).toBe(true);
    // And the archival tier does NOT fit there — which is the whole reason the web tier exists.
    expect(verdict(p, "github-pages", "archival").fits).toBe(false);
  });

  it("holds the Opus target to the bitrate the audio decision was made on", () => {
    expect(WEB_TIER_OPUS_KBPS).toBe(32);
    // One hour of speech lands ~14.4 MB. Stated absolutely so a changed constant fails here first.
    const oneHour = probeArchive([audio(0, { bytes: WAV_BYTES_PER_HOUR, durationSec: 3600 })], {});
    expect(oneHour.tiers.web.bytesByMedia.audio).toBe(14_400_000);
  });
});

describe("humanBytes keeps the surface honest about precision", () => {
  it("rounds coarsely rather than implying precision the estimate lacks", () => {
    expect(humanBytes(0)).toBe("0 bytes");
    expect(humanBytes(1536)).toBe("2 KB");
    expect(humanBytes(900 * MB)).toBe("900 MB");
    expect(humanBytes(1.5 * GB)).toBe("1.5 GB");
    expect(humanBytes(74 * GB)).toBe("74 GB");
  });
});

describe("every verdict carries a reason, fitting or not — c367 greys rows WITH their reason", () => {
  it("has a non-empty reason on all sixteen (destination x tier) rows, in both capability modes", () => {
    for (const caps of [{ folderSink: true }, { folderSink: false }]) {
      const p = probeArchive(BIG_TIFF_ARCHIVE.slice(0, 50), { capabilities: caps });
      expect(p.destinations).toHaveLength(8);
      for (const v of p.destinations) {
        expect(v.reason, `${v.destination}/${v.tier}`).toBeTruthy();
        expect(v.estimatedBytes).toBeGreaterThan(0);
        expect(v.estimatedFiles).toBeGreaterThan(0);
      }
    }
  });
});
