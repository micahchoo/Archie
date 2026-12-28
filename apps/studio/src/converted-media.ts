// The Web-quality videos and photos made since this page opened, so that a preview and the publish after it
// convert once. Videos and photos each have a store of their own, so that many photos cannot push out a video.
//
// In memory only, so a reload ends every stale case. A copy on the disk was tried, and was worse: nobody clears it,
// it goes into the backup before a migration, and a full disk threw away a finished conversion.
import type { VideoTargetParams } from "./video-profiles.js";

/** The most that is kept, for all videos together. The browser path writes about 2.1 Mbit/s
 *  (`WEB_TIER_H264`), so this is about half an hour of video. */
export const KEPT_VIDEO_BYTES = 512 * 1024 * 1024;
/** The same for photos: about 350 of them, at about 0.7 MB for one from a camera. */
export const KEPT_PHOTO_BYTES = 256 * 1024 * 1024;

export interface Converted {
  media: Blob;
  /** This file may still say where it was taken (`PlaceDoubt`). It is found while the original is read, and a
   *  copy that is used again does not read the original, so the answer stays with the copy. */
  unsure: boolean;
}

export interface ToConvert {
  /** The library that is open (`openLibraryId`). */
  library: string | null;
  slug: string;
  /** The name in the store. */
  name: string;
  /** The stored file. Where its backend cannot say when it changed, `lastModified` is the present time, so it
   *  is converted each time. */
  file: File | Blob;
  target: VideoTargetParams | { maxDim: number; quality: number };
}

interface Kept { path: string; bytes: number; job: Promise<Converted> }
const pathOf = (library: string | null, slug: string, name: string): string => JSON.stringify([library, slug, name]);

/** `whenFull` = what goes when there is no room for one more. Photos are asked for in the same order each time,
 *  so in a library over the limit the oldest is the next one needed: leave out the new one, and the part that
 *  fits is still converted once. */
export function createConvertedMedia(limit: number, whenFull: "oldest goes" | "newest is left out") {
  const kept = new Map<string, Kept>(); // in the order of their start, so the first is the oldest

  const held = (): number => { let total = 0; for (const { bytes } of kept.values()) total += bytes; return total; };
  function trim(): void {
    let total = held();
    for (const [key, { bytes }] of kept) {
      if (total <= limit) return;
      if (bytes === 0) continue; // still being made
      kept.delete(key);
      total -= bytes;
    }
  }

  return {
    /** The converted copy of `source`: the one that is kept or being made, or else what `convert` makes. Two
     *  publishes that ask at the same time share one conversion. A failure reaches both, and is not kept. */
    once(source: ToConvert, convert: () => Promise<Converted>): Promise<Converted> {
      const { library, slug, name, file, target } = source;
      const path = pathOf(library, slug, name);
      const key = JSON.stringify([path, file.size, (file as Partial<File>).lastModified ?? null, target]);
      const known = kept.get(key);
      if (known) return known.job;
      for (const [other, entry] of kept) if (entry.path === path) kept.delete(other); // of a file that has changed
      const entry: Kept = { path, bytes: 0, job: convert() };
      kept.set(key, entry);
      const drop = () => { if (kept.get(key) === entry) kept.delete(key); }; // not one that began after it
      entry.job.then(({ media }) => {
        if (media.size === 0 || media.size > limit) return drop();
        if (whenFull === "newest is left out" && held() + media.size > limit) return drop();
        entry.bytes = media.size;
        trim();
      }, drop);
      return entry.job;
    },
    /** Let go of everything that is not in this library any more. */
    keepOnly(library: string | null, exhibits: readonly { slug: string; objects: readonly { source: string }[] }[]): void {
      if (kept.size === 0) return;
      const present = new Set(exhibits.flatMap((e) => e.objects.map((o) => pathOf(library, e.slug, o.source.slice(o.source.lastIndexOf("/") + 1)))));
      for (const [key, { path }] of kept) if (!present.has(path)) kept.delete(key);
    },
  };
}
