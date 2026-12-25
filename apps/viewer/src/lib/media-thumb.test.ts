// MediaThumbnail plate decision (lib/media-thumb.ts). The regression pinned here: publish-time tile
// baking (render-core publish/site.ts tileObject/tileRemote) stamps a `dzi` tileSource onto ordinary
// IMAGE objects, and the plate used to key the Map motif on bare `tileSource` presence — so a tiled
// photo rendered the graticule+pin "Map" plate and its raster thumbnail was ignored. The map motif
// belongs to `kind: "xyz"` (a slippy basemap) ONLY; a `dzi` is "a baked, finite pyramid of a single
// source image, not a world projection" (iiif/resolve.ts).
import { describe, it, expect } from "vitest";
import { thumbnailCandidates, type DziTileSource, type XyzTileSource } from "@render/core";
import { thumbKind, videoPosterSrc } from "./media-thumb.js";

const dzi: DziTileSource = {
  kind: "dzi",
  width: 8000,
  height: 6000,
  tileSize: 254,
  overlap: 1,
  format: "image/jpeg",
  filesPath: "/exhibit/obj1_files",
};

const xyz: XyzTileSource = {
  kind: "xyz",
  template: "https://tile.example.org/{z}/{x}/{y}.png",
  maxZoom: 6,
};

describe("thumbKind", () => {
  it("keeps a DZI-tiled photo on the image path (the tiled-photo-as-Map regression)", () => {
    expect(thumbKind({ tileSource: dzi, mediaType: "image" })).toBe("image");
    // Baked objects may carry no explicit mediaType — the image default must hold too.
    expect(thumbKind({ tileSource: dzi })).toBe("image");
  });

  it("keeps the Map motif for a genuine xyz (geo) basemap", () => {
    expect(thumbKind({ tileSource: xyz })).toBe("map");
    // Even with a defaulted/explicit mediaType alongside — the descriptor classifies the surface.
    expect(thumbKind({ tileSource: xyz, mediaType: "image" })).toBe("map");
  });

  it("falls back to mediaType (default image) when there is no tileSource", () => {
    expect(thumbKind({ mediaType: "video" })).toBe("video");
    expect(thumbKind({ mediaType: "sound" })).toBe("sound");
    expect(thumbKind({})).toBe("image");
  });
});

// `<video preload="metadata">` is not a byte guarantee: measured on the built viewer, one video card
// pulled 1648 KB for a 1 MB file — 82% of /sampler's arrival bytes, and the cost is PER CARD. The
// plate now prefers a baked poster and otherwise fetches nothing.
describe("videoPosterSrc — a poster, never the recording", () => {
  it("returns the baked thumbnail when the object has one", () => {
    expect(videoPosterSrc({ source: "https://h/clip.mp4", thumbnail: "https://h/x/assets-thumb/clip.jpg" })).toBe("https://h/x/assets-thumb/clip.jpg");
  });

  it("returns null when there is none — the plate must NOT fall back to a derived src", () => {
    // The guard that matters. thumbnailCandidates derives candidates from `source`/`tileSource`, which for
    // a video object is the .mp4 — pointing <img> at it would be a broken image AND would re-download
    // the very bytes this avoids. Only an authored/baked thumbnail counts.
    expect(videoPosterSrc({ source: "https://h/clip.mp4" })).toBeNull();
    const videoObject = { source: "https://h/clip.mp4", mediaType: "video" as const };
    expect(videoPosterSrc(videoObject)).toBeNull();
    expect(thumbnailCandidates(videoObject)).toContain("https://h/clip.mp4"); // the chain WOULD hand back the mp4
  });
});
