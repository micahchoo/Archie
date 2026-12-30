// Imported-asset blob I/O: where the masters, originals and thumbnails are, and how a screen shows one. What writes,
// copies and publishes them is media-files.ts, which a start does not load. store.ts re-exports both.
//
// Imported files persist at {PROJECT}/exhibits/{slug}/assets/{name}; an object stores source
// "/assets/{name}" and resolves to a blob: URL at load time (see asset-urls.svelte.ts).
//
// All I/O goes through the resident `Filesystem` seam (resident-store.ts `residentProjectDir`): the native
// folder on desktop, OPFS on web. No `isTauri()` fork here; backend differences live in the seam.
//
// What a blob: URL holds: in the browser a full-size file stays on disk, so a video of gigabytes opens at once
// and takes no memory. Two things are still copied into memory. Everything on the desktop, because a File made
// from a native path has no bytes of its own (fs/lazy-file.ts). And thumbnails: they are small, and a grid of
// copies stays whole when the library under it is removed. The publish, size and original readers are lazy too.
import { ASSET_PREFIX, isNotFound, mimeFromName, thumbMime, type FsDirectory, type FsFile } from "@render/core";
import { residentProjectDir } from "./resident-store.js";

export { ASSET_PREFIX };
/** Is this object source an imported asset? (One definition — App + publish flows share it.) */
export const isAsset = (src: string | undefined): boolean => !!src && src.startsWith(ASSET_PREFIX);

/** The exhibit's `{sub}` asset dir through the resident seam. `create` threads the whole chain (project →
 *  exhibits → slug → sub). With create:false a missing segment throws the seam's canonical `no such …`,
 *  which callers classify absent-vs-failed via `isNotFound`. Null only where there is no store at all. */
export async function assetsDir(slug: string, create: boolean, sub: MediaDir = "assets"): Promise<FsDirectory | null> {
 const project = await residentProjectDir(create);
 return project && mediaDirIn(project, slug, sub, create);
}

/** The directories that hold an exhibit's media, here and in a published tree. */
export const MEDIA_DIRS = ["assets", "assets-thumb", "assets-original"] as const;
export type MediaDir = (typeof MEDIA_DIRS)[number];
/** The list of the media that are about to be stored (storing.ts). Here, so that a start does not load what keeps it. */
export const STORING_FILE = "storing.json";
/** The files that no item names any more (dropped-media.ts). */
export const DROPPED_FILE = "dropped-media.json";

export async function mediaDirIn(project: FsDirectory, slug: string, sub: MediaDir, create: boolean): Promise<FsDirectory> {
 const exhibits = await project.getDirectory("exhibits", { create });
 const ex = await exhibits.getDirectory(slug, { create });
 return ex.getDirectory(sub, { create });
}

/** A real store read failure (quota, permission, wrong-kind entry, backend corruption) — NOT "absent".
 *  Kept distinct so no caller converts an outage into "nothing stored" (the corrupt≠empty rule,
 *  .claude/rules/render-core-data-integrity.md §2): the publish readers let this propagate so a failed
 *  read fails the publish loudly instead of silently shipping without the asset/thumbnail. */
export class AssetReadFailedError extends Error {
 override name = "AssetReadFailedError";
 constructor(slug: string, path: string, cause: unknown) {
  super(`Failed to read stored asset "${path}" (exhibit "${slug}"): ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
 }
}

/** A stored asset, opened once: every open of a file is a round trip to the browser's store. */
interface OpenAsset { handle: FsFile; file: File }

/** Open a stored asset (in the given `sub` dir) — as a LAZY File, NOT read into the JS
 *  heap. The shared navigation both the blob-URL and raw-blob readers below use. Null ONLY when genuinely
 *  absent (no dir chain / no file / an empty file / no store — the seam's canonical `no such …`, classified by isNotFound);
 *  any other error throws AssetReadFailedError (absent-vs-failed, render-core-data-integrity §2). */
export async function openAssetFile(slug: string, name: string, sub: MediaDir): Promise<OpenAsset | null> {
 try {
  const dir = await assetsDir(slug, false, sub);
  if (!dir) return null;
  const handle = await dir.getFile(name); // seam handle — throws the canonical `no such file:` if absent
  // The browser makes the file before it fills it, so a first write that failed leaves it empty. As an image
  // it would go into the next saved copy, and nothing would say that it is missing.
  const file = await handle.getFile();
  return file.size > 0 ? { handle, file } : null;
 } catch (e) {
  if (isNotFound(e)) return null; // not stored (a non-asset source, no baked derivative, or never imported)
  throw new AssetReadFailedError(slug, `${sub}/${name}`, e);
 }
}

/** The DISPLAY-path tolerance policy: a real read failure degrades to the caller's placeholder/fallback
 *  (a grid plate is not worth crashing a render wave) but leaves a loud console trace — deliberately
 *  unlike the publish readers (readAssetBlob/readThumbBytes), which propagate AssetReadFailedError. */
async function openAssetFileForDisplay(slug: string, name: string, sub: MediaDir): Promise<OpenAsset | null> {
 try {
  return await openAssetFile(slug, name, sub);
 } catch (e) {
  console.error(e);
  return null;
 }
}

/** Read a stored asset's bytes into a fresh blob: URL, restoring the MIME the extension implies (the store
 *  drops a file's type → `<video>`/`<audio>`/WaveSurfer can refuse a typeless blob: URL). The module note
 *  says which files are copied; caller revokes the URL. */
async function blobUrlFrom({ handle, file }: OpenAsset, name: string, sub: MediaDir): Promise<string> {
 const type = sub === "assets-thumb" ? thumbMime(name) : mimeFromName(name);
 // Only the desktop's files have `resolveUrl`.
 const onDisk = sub === "assets" && !handle.resolveUrl;
 return URL.createObjectURL(onDisk ? file.slice(0, file.size, type) : new Blob([await file.arrayBuffer()], { type }));
}

/** Resolve a stored asset to a fresh blob: URL (caller must revokeObjectURL). Null if absent — or on a
 *  real read failure (display path: logged, degraded to the caller's fallback). */
export async function readAssetUrl(slug: string, name: string): Promise<string | null> {
 const h = await openAssetFileForDisplay(slug, name, "assets");
 return h ? blobUrlFrom(h, name, "assets") : null;
}

/** A backend-native URL the webview loads an asset DIRECTLY (Tauri convertFileSrc → `asset://…`),
 *  bypassing a blob: URL — Phase 4, for AV: a multi-GB recording streams from disk with native
 *  byte-range seeking instead of materializing into heap (a blob: URL for it would read the whole file).
 *  Null where the backend has no such capability (web/OPFS — resolveUrl absent) or the asset is absent;
 *  the caller then FALLS BACK to a blob: URL (readAssetUrl). NOT a blob: URL, so it needs no revoke.
 *  Images deliberately do NOT use this — they stay on blob: URLs (Phase 4: the assetProtocol + OSD +
 *  WebKitGTK combo is the highest-risk item; keep it off the load-bearing image path). */
export async function residentAssetUrl(slug: string, name: string): Promise<string | null> {
 const h = await openAssetFileForDisplay(slug, name, "assets");
 return (await h?.handle.resolveUrl?.()) ?? null;
}

/** Resolve a stored baked thumbnail to a fresh blob: URL (caller revokes) — the small gallery/overview
 *  derivative, so the Studio overview/rail paint shrunk plates instead of decoding full-res masters.
 *  Null when no thumbnail was baked (pre-existing import, or an image already small enough) — or on a
 *  real read failure (display path: logged, degraded to the master fallback). */
export async function readThumbUrl(slug: string, name: string): Promise<string | null> {
 const h = await openAssetFileForDisplay(slug, name, "assets-thumb"); // no baked thumbnail → caller falls back to the master blob
 return h ? blobUrlFrom(h, name, "assets-thumb") : null;
}
