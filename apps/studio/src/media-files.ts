// Imported assets as files: storing, copying and reading them whole, plus the audio peak cache. Apart from asset-store.ts,
// because the first page only shows pictures. store.ts re-exports every function below.
import { canRead, isNotFound, mapLimit, PUBLISH_CONCURRENCY, thumbFileName, type FsDirectory } from "@render/core";
import { AssetReadFailedError, assetsDir, mediaDirIn, MEDIA_DIRS, openAssetFile, type MediaDir } from "./asset-store.js";
import { residentPeaksDir } from "./resident-store.js";

async function writeInto(dir: FsDirectory | null, name: string, file: Blob): Promise<void> {
 if (!dir) return;
 const fh = await dir.getFile(name, { create: true });
 const w = await fh.writable();
 await w.write(file); // Blob → the streaming write path on Tauri; createWritable on OPFS
 await w.close();
}

/** Store an imported image (the DISPLAY MASTER) in the exhibit's assets dir. No-op if unsupported. */
export async function saveAssetFile(slug: string, name: string, file: Blob): Promise<void> {
 await writeInto(await assetsDir(slug, true), name, file);
}

/** Preserve the UNTOUCHED original beside the master, in `assets-original/`.
 *  Every save carries it. A published or shared copy has it only if the author asks, without the place. No-op if unsupported. */
export async function saveOriginalFile(slug: string, name: string, file: Blob): Promise<void> {
 await writeInto(await assetsDir(slug, true, "assets-original"), name, file);
}

/** Store a BAKED THUMBNAIL beside the master in `assets-thumb/` — a small gallery/overview derivative so
 *  the viewer's grid loads a shrunk plate, not the full-resolution master (the multi-object load win).
 *  Same name as the master, also for the poster of a video, which is a JPEG. Published via publishLibrary's getThumbnail. No-op if unsupported. */
export async function saveThumbFile(slug: string, name: string, file: Blob): Promise<void> {
 await writeInto(await assetsDir(slug, true, "assets-thumb"), name, file);
}

/** A file above this is copied when no other is: the desktop app holds all of a file in memory while it copies. */
const COPY_ALONE = 16 * 1024 * 1024;

/**
 * Copy the media of one exhibit from a published tree into the library in `project`. Returns the names of the
 * files that the source could not give; each of them is then absent here. Rejects when this side cannot store
 * a file, or when the source cannot be listed: that is not the same as a source without media. Then every copy
 * that was begun has ended, so the caller can remove `project` and nothing lands in it afterwards.
 * `at`: the exhibit that they go to, and the name that each file gets there. Null leaves a file out.
 */
export async function copyMediaFrom(source: FsDirectory, project: FsDirectory, slug: string, at: { slug: string; name: (sub: MediaDir, own: string) => string | null } = { slug, name: (_, own) => own }): Promise<string[]> {
 const missing: string[] = [];
 // A published poster has a picture's name; this store keeps it under the name of its recording.
 const storedAs = new Map<string, string>();
 for (const sub of MEDIA_DIRS) {
  let from: FsDirectory;
  try {
   from = await (await source.getDirectory(slug)).getDirectory(sub);
  } catch (e) {
   if (isNotFound(e)) continue; // this exhibit has none
   throw e;
  }
  let names: string[] = [];
  for await (const entry of from.entries()) if (entry.kind === "file") names.push(entry.name);
  if (names.length === 0) continue;
  if (sub === "assets") for (const name of names) storedAs.set(thumbFileName(name), name);
  // A folder that an older Archie also wrote can hold a poster twice. The one with a picture's name is good.
  if (sub === "assets-thumb") names = names.filter((name) => thumbFileName(name) === name || !names.includes(thumbFileName(name)));
  const nameThere = (name: string) => at.name(sub, sub === "assets-thumb" ? storedAs.get(name) ?? name : name);
  // A folder can have a file under a long name and under its shorter one (`nameForDisk`). The item names the shorter one.
  names = names.filter((name) => {
   const there = nameThere(name), file = there !== null && sub === "assets-thumb" ? thumbFileName(there) : there;
   return file !== null && (file === name || !names.includes(file));
  });
  if (names.length === 0) continue;
  const to = await mediaDirIn(project, at.slug, sub, true);
  const lost = new Set<string>(), large: string[] = [];
  const copy = async (name: string, alone: boolean): Promise<void> => {
   const own = nameThere(name)!;
   const entry = await from.getFile(name).catch(() => null), file = await entry?.getFile().catch(() => null) ?? null;
   if (!alone && file !== null && file.size > COPY_ALONE) { large.push(name); return; }
   // A file that was damaged on its way is not a copy of the picture. The one in the source stays, and the person hears of it.
   let given = file !== null && file.size > 0 && await entry!.intact?.() !== false;
   if (given) {
    try {
     await writeInto(to, own, file!);
    } catch (e) {
     if (await canRead(file!)) throw e; // the source is good, so it is this side that failed
     given = false;
     await to.remove(own).catch(() => {}); // what was begun; an empty file also reads as absent
    }
   }
   if (given) return;
   lost.add(name);
   await (await source.getFile("exhibits.json")).readable(); // rejects when the whole source has gone, not one file
  };
  // mapLimit rejects while other copies are still running, so a failure is held until it resolves.
  let failure: { error: unknown } | undefined;
  await mapLimit(names, PUBLISH_CONCURRENCY, async (name) => {
   if (failure) return;
   try { await copy(name, false); } catch (error) { failure ??= { error }; }
  });
  if (failure) throw failure.error;
  for (const name of large) await copy(name, true);
  for (const name of names) if (lost.has(name)) missing.push(`${slug}/${sub}/${name}`);
 }
 return missing;
}

/** The directory of the file at `path` in the library, and its name. Without `create`, a missing directory throws. */
export async function placeOf(project: FsDirectory, path: string, create = false): Promise<{ dir: FsDirectory; name: string }> {
 const parts = path.split("/"), name = parts.pop()!;
 let dir = project;
 for (const part of parts) dir = await dir.getDirectory(part, { create });
 return { dir, name };
}

/** `job` for each, several at once. It rejects with the first failure, and no job runs after that: `mapLimit` alone
 *  rejects while others still write. */
export async function eachOf<T>(all: readonly T[], job: (one: T) => Promise<void>): Promise<void> {
 let failure: { error: unknown } | undefined;
 await mapLimit(all, PUBLISH_CONCURRENCY, async (one) => {
  if (failure) return;
  try { await job(one); } catch (error) { failure ??= { error }; }
 });
 if (failure) throw failure.error;
}

/** Copy stored files, each from one path in the library to another. When it rejects, no copy still runs. */
export async function copyFiles(project: FsDirectory, files: readonly (readonly [from: string, to: string])[]): Promise<void> {
 const large: (() => Promise<void>)[] = [];
 await eachOf(files, async ([from, to]) => {
  const { dir, name } = await placeOf(project, from), file = await (await dir.getFile(name)).getFile();
  const copy = async () => { const at = await placeOf(project, to, true); await writeInto(at.dir, at.name, file); };
  if (file.size > COPY_ALONE) large.push(copy); else await copy();
 });
 for (const copy of large) await copy();
}

// --- audio waveform peak cache (Studio-only; NOT published — the viewer uses a native <audio>) ---
// WaveSurfer must fetch + WebAudio-decode the WHOLE file to draw the waveform, and it re-decodes on
// every open. Decoding ONCE and caching the peaks lets every later open render the waveform INSTANTLY
// (peaks + duration handed to WaveSurfer.create → no fetch, no decode; the <audio> still streams for
// playback). Stored as a JSON sidecar `{name}.json` in `assets-peaks/`, keyed by the asset's name.

/** A decoded waveform's peaks + duration — all WaveSurfer needs to render without touching the audio. */
export interface PeakCache {
 v: 1;
 /** Audio duration in seconds (WaveSurfer's `duration` option). */
 duration: number;
 /** Per-channel peak arrays (WaveSurfer's `peaks` option / `exportPeaks()` output). */
 peaks: number[][];
}

/** Read an asset's cached waveform peaks (from the hidden cache dir — residentPeaksDir). Null when absent,
 *  corrupt, failed, or unsupported (→ decode) — a peaks CACHE is self-healing, so even a real read failure
 *  just re-decodes, and the whole read is tolerant (no absent-vs-failed ceremony a cache doesn't need). */
export async function readPeaks(slug: string, name: string): Promise<PeakCache | null> {
 try {
  const dir = await residentPeaksDir(slug, false);
  if (!dir) return null;
  const c = JSON.parse(new TextDecoder().decode(await (await dir.getFile(`${name}.json`)).readable())) as PeakCache;
  if (c?.v === 1 && typeof c.duration === "number" && Array.isArray(c.peaks) && c.peaks.length > 0) return c;
 } catch { /* absent / corrupt / read fault → re-decode */ }
 return null;
}

/** Persist an asset's waveform peaks (written once, after the first decode) to the hidden cache dir. No-op
 *  if unsupported. */
export async function savePeaks(slug: string, name: string, cache: PeakCache): Promise<void> {
 await writeInto(await residentPeaksDir(slug, true), `${name}.json`, new Blob([JSON.stringify(cache)], { type: "application/json" }));
}

/** Byte size of a stored asset — METADATA ONLY (a stat; never reads the bytes). 0 if absent or unreadable.
 *  Used by the pre-zip size estimate (LARGE-MEDIA-MEMORY-CEILING #1). */
export async function assetSize(slug: string, name: string, sub: MediaDir = "assets"): Promise<number> {
 try {
  return (await openAssetFile(slug, name, sub))?.file.size ?? 0;
 } catch {
  return 0; // tolerant: the estimate is advisory, not a hard read
 }
}

/** Resolve a stored asset to its seam File — a LAZY File, NOT read into the JS heap (the publish getAsset
 *  reader, LARGE-MEDIA-MEMORY-CEILING #5). Returning the File (not an ArrayBuffer) lets a streaming target
 *  (FSA folder createWritable / Tauri streaming write / zip sink) consume it without the whole asset
 *  materializing here. Null ONLY if absent; a real read failure propagates AssetReadFailedError (fail the
 *  publish, don't ship a hole). */
export async function readAssetBlob(slug: string, name: string): Promise<Blob | null> {
 return (await openAssetFile(slug, name, "assets"))?.file ?? null; // the seam File — lazy; not read into memory here
}

/** Resolve a preserved ORIGINAL (from `assets-original/`) to its seam File — lazy, mirroring readAssetBlob. Null
 *  ONLY if absent; a real read failure rejects, so a publish that was asked for originals never ships without them unsaid. */
export async function readOriginalBlob(slug: string, name: string): Promise<Blob | null> {
 return (await openAssetFile(slug, name, "assets-original"))?.file ?? null;
}

/** Resolve a stored baked thumbnail (`assets-thumb/`) to its seam File — lazy, mirroring readAssetBlob (the
 *  publish getThumbnail reader). Null ONLY if absent (publishLibrary then drops the thumbnail ref); a real
 *  read failure propagates AssetReadFailedError so the publish fails loudly instead of silently shipping a
 *  tree without its thumbnails. */
export async function readThumbBytes(slug: string, name: string): Promise<Blob | null> {
 return (await openAssetFile(slug, name, "assets-thumb"))?.file ?? null;
}

/** The names in an exhibit's `assets-thumb/`, from one listing. Empty ONLY if there are none; a real read failure
 *  propagates, as in `readThumbBytes`. */
export async function storedThumbNames(slug: string): Promise<Set<string>> {
 const names = new Set<string>();
 try {
  const dir = await assetsDir(slug, false, "assets-thumb");
  if (dir) for await (const entry of dir.entries()) if (entry.kind === "file") names.add(entry.name);
 } catch (e) {
  if (!isNotFound(e)) throw new AssetReadFailedError(slug, "assets-thumb", e);
 }
 return names;
}
