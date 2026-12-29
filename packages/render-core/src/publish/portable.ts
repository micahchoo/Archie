// Portable read seam (ADR-0010): read a published tree out of an in-memory Filesystem (a
// `.archie.zip` opened via ZipFilesystem.fromZip), resolving embedded `{slug}/assets/{name}` media
// to `blob:` object URLs — because the portable Viewer has NO server to resolve those paths.
//
// Same read as `readExhibitTree` (read.ts), but it mints blob URLs for embedded assets and rewrites the
// image URLs to them.
//
// Why blob URLs are cheap downstream: `thumbnailUrl` passes `blob:`/`data:` through unchanged
// so ObjectGrid/Reader/MediaPlayer need no change; note-body media (`m.url`, fed by
// splitNoteMedia) works because we rewrite the `/assets/` token inside the body text too.

import type { Filesystem } from "../fs/seam.js";
// The ONE classified absent-vs-failed traversal — the mint helpers collapse their hand-rolled walks onto it.
import { tryResolveFile } from "../fs/resolve.js";
import { mimeFromName } from "../mime-from-name.js";
import { thumbMime } from "./thumb-name.js";
import type { Reading } from "../model/model.js";
import type { W3CAnnotation } from "../wadm/types.js";
import type { ExhibitsJson } from "../iiif/exhibits.js";
import type { PublishedExhibitData } from "./site.js";
import { readExhibitTree, migratedFsJsonSource, type JsonSource, type NoteTransform } from "./read.js";
import { shownSource } from "./shown-source.js";

/** `PublishedExhibitData` PLUS the Readings registry (the legend needs it) — structurally what the
 *  Viewer consumes. `readExhibitTree` returns it; `loadPortableExhibit` adds only the blob rewrite. */
export interface PortableExhibit extends PublishedExhibitData {
  readings: Reading[];
  readingAnnotationsByObject: Record<string, Record<string, W3CAnnotation[]>>;
}

/** A load result + its revoke handle. Call `revoke()` on navigation away /
 *  library close / "open another library" to free the minted blob URLs. */
export interface PortableLoad {
  exhibit: PortableExhibit;
  /** Minted blob URLs, in mint order, for the revoke lifecycle. */
  blobUrls: string[];
  revoke(): void;
}

/** The files of an opened library as a reader reads them: of this version's shape, and without hidden items. */
export const openedSource = async (fs: Filesystem): Promise<JsonSource> => shownSource(await migratedFsJsonSource(fs));

const ASSET_SEG = "/assets/";
const THUMB_SEG = "/assets-thumb/";
/** Originals and baked thumbnails. `/assets-thumb/` does not contain `/assets/`, so each needs its own match. */
type AssetDir = "assets" | "assets-thumb";

/**
 * Mint a `blob:` URL for an embedded asset at `{slug}/{dir}/{name}`. Returns null if the file isn't
 * in the archive — leave the source as-is, like publishLibrary's "bytes unavailable" branch (site.ts).
 *
 * A full-size file is not copied: over a tree that keeps the Files of a disk (MemoryFilesystem `keepBlobs`)
 * a video of gigabytes then opens at once. A thumbnail is copied, so that a grid on the screen stays whole
 * when those files go. A recording that is still a file of the desktop plays from its own address: a copy in memory
 * is slow there, and a large one fails (ADR-0035). That address is not in `sink`, because nothing has to free it.
 */
async function mintAssetBlob(fs: Filesystem, slug: string, dir: AssetDir, name: string, mime: string, sink: string[]): Promise<string | null> {
  const file = await tryResolveFile(fs, [slug, dir, name]);
  if (file === null) return null; // absent — leave the source as-is, like publishLibrary's "bytes unavailable" branch (site.ts)
  let blob: Blob;
  if (dir === "assets") {
    const address = /^(audio|video)\//.test(mime) ? await file.resolveUrl?.() : undefined;
    if (address !== undefined) return address.replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`); // these end an address in the text of a note
    const onDisk = await file.getFile();
    // To make a URL never fails. This read does, when the file changed, and the caller must hear of it.
    await onDisk.slice(0, 1).arrayBuffer();
    blob = onDisk.slice(0, onDisk.size, mime);
  } else {
    blob = new Blob([await file.readable()], { type: mime });
  }
  const url = URL.createObjectURL(blob);
  sink.push(url);
  return url;
}

/**
 * Rewrite an asset-relative URL to a blob URL. The published `object.source` for an imported asset is
 * `${baseUrl}${slug}/assets/${name}` (site.ts); note-body media may carry an absolute published url or
 * a bare `assets/name`. Match on the `/{dir}/` segment, mint a blob for what follows. Returns the
 * input unchanged if it isn't an embedded asset (external IIIF / http / blob / data — resolve.ts passthrough).
 */
async function rewriteAssetUrl(fs: Filesystem, slug: string, dir: AssetDir, url: string, sink: string[]): Promise<string> {
  const seg = `/${dir}/`;
  // lastIndexOf, NOT indexOf: the published source is `${baseUrl}${slug}/assets/${name}`, and the slug
  // may ITSELF be "assets" (→ `…/assets/assets/plate.png`). The LAST `/assets/` is always the asset-dir
  // boundary right before the filename, so the name extracts cleanly whatever the slug is named.
  const idx = url.lastIndexOf(seg);
  if (idx === -1) return url;
  const name = url.slice(idx + seg.length).split(/[?#]/)[0]!;
  const mime = dir === "assets-thumb" ? thumbMime(name) : mimeFromName(name);
  const blob = await mintAssetBlob(fs, slug, dir, name, mime || "application/octet-stream", sink);
  return blob ?? url;
}

/** Rewrite embedded-asset urls inside a note body (the `m.url` sink: NoteMedia/NoteLightbox read these
 *  via splitNoteMedia). Rewriting the raw body text yields blob urls with no component change. */
async function rewriteNoteBodyMedia(fs: Filesystem, slug: string, note: W3CAnnotation, sink: string[]): Promise<W3CAnnotation> {
  const body = (note as { body?: unknown }).body;
  if (body === undefined) return note;
  const arr = Array.isArray(body) ? body : [body];
  let changed = false;
  const next = await Promise.all(
    arr.map(async (b) => {
      const v = (b as { value?: unknown }).value;
      if (typeof v !== "string" || !v.includes(ASSET_SEG)) return b;
      const matches = [...v.matchAll(/[^\s"'()]*\/assets\/[^\s"'()]+/g)].map((m) => m[0]);
      let out = v;
      for (const url of matches) {
        const blob = await rewriteAssetUrl(fs, slug, "assets", url, sink);
        if (blob !== url) {
          out = out.split(url).join(blob);
          changed = true;
        }
      }
      return changed ? { ...(b as object), value: out } : b;
    }),
  );
  if (!changed) return note;
  return { ...note, body: Array.isArray(body) ? next : next[0]! } as W3CAnnotation;
}

/**
 * Read ONE published exhibit from the opened Filesystem, resolving embedded media to blob URLs.
 * Mirrors the Viewer's HTTP `loadPublishedExhibit`, including the readings registry — so the
 * portable path is data-complete for the legend. Adds only the blob rewrite over `readExhibitTree`.
 */
export async function loadPortableExhibit(fs: Filesystem, slug: string): Promise<PortableLoad> {
  const blobUrls: string[] = [];
  // The blob-rewrite transform is fs-coupled (tryResolveFile walks off `fs`): rewrite the
  // object source, then each note body's `/assets/` tokens, minting into `blobUrls` for revoke().
  const transform: NoteTransform = {
    object: async (o) => {
      const src = await rewriteAssetUrl(fs, slug, "assets", o.source, blobUrls);
      let thumb = o.thumbnail !== undefined ? await rewriteAssetUrl(fs, slug, "assets-thumb", o.thumbnail, blobUrls) : undefined;
      // Gap-7 fallback (docs/thumbnail-mitigations.md §7-A): an embedded `…/assets-thumb/…` reference
      // whose file is NOT in the archive is a dead absolute URL offline. When that happens AND the
      // object's own master asset DID mint, degrade to the master's blob — the plate shows the full
      // image (heavier but correct) rather than nothing. `thumb === o.thumbnail` + THUMB_SEG means
      // "embedded thumb that failed to mint" (an external thumbnail has no THUMB_SEG and keeps the
      // pass-through contract); both-absent keeps the existing leave-as-is behavior.
      if (thumb !== undefined && thumb === o.thumbnail && thumb.includes(THUMB_SEG) && src !== o.source) {
        thumb = src;
      }
      if (src === o.source && (thumb === undefined || thumb === o.thumbnail)) return o;
      const next = { ...o, source: src, ...(thumb !== undefined ? { thumbnail: thumb } : {}) };
      // Tiles are asked for by address, and nothing answers at a zip's address. The whole photo is in hand,
      // so it shows from that. A map's tiles (`xyz`) are on the network, and stay.
      if (src !== o.source && next.tileSource?.kind === "dzi") delete next.tileSource;
      return next;
    },
    note: (n) => rewriteNoteBodyMedia(fs, slug, n, blobUrls),
  };
  // Archie-69f9: read through the migrating source, so an OLDER published tree opens instead of
  // refusing. Identity today (empty registry / v1) and identity forever for a current tree — the
  // decorator returns `src` unchanged when there is nothing to bring forward.
  const exhibit = await readExhibitTree(await openedSource(fs), slug, transform);
  return {
    exhibit,
    blobUrls,
    revoke() {
      for (const u of blobUrls) URL.revokeObjectURL(u);
      blobUrls.length = 0;
    },
  };
}

/** Read the Library Gallery index (`exhibits.json`) from the opened Filesystem — the portable
 *  equivalent of the Viewer's HTTP `loadGallery`. No media, so no blob lifecycle. */
export async function loadPortableGallery(fs: Filesystem): Promise<ExhibitsJson> {
  return (await openedSource(fs)).get<ExhibitsJson>("exhibits.json"); // Archie-69f9
}
