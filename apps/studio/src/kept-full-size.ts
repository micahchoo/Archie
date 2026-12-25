// The result screen's account of a Web-quality publish that could not shrink every file.

import type { TierFallbackReason } from "./publish-tier.js";

export type TierFallbacks = Partial<Record<TierFallbackReason, number>>;

const MEDIA = [
  { noun: ["image", "images"], none: "no-image-encoder", failed: "image-encode-failed", cannot: (here: string) => `Archie can't shrink images ${here}` },
  // No build has an audio encoder, so naming the browser would send the author to try another one.
  { noun: ["audio file", "audio files"], none: "no-audio-encoder", failed: "audio-encode-failed", cannot: () => "Archie can't shrink audio yet" },
  { noun: ["video", "videos"], none: "no-video-encoder", failed: "video-encode-failed", cannot: (here: string) => `Archie can't shrink video ${here}` },
] as const;

/** Null when every file was shrunk, so the screen says nothing. */
export function keptFullSize(counts: TierFallbacks, { desktop }: { desktop: boolean }): { heading: string; effect: string; lines: string[] } | null {
  const here = desktop ? "on this computer" : "in this browser";
  const lines: string[] = [];
  let total = 0;
  for (const { noun, none, failed, cannot } of MEDIA) {
    const add = (n: number, why: string) => {
      if (n === 0) return;
      total += n;
      lines.push(`${n} ${noun[n === 1 ? 0 : 1]}, because ${why}.`);
    };
    const failures = counts[failed] ?? 0;
    add(counts[none] ?? 0, cannot(here));
    add(failures, `${failures === 1 ? "it" : "they"} couldn't be converted`);
  }
  if (total === 0) return null;
  return total === 1
    ? { heading: "1 file kept its full size", effect: "It still works. It takes more space and loads more slowly than at Web quality.", lines }
    : { heading: `${total} files kept their full size`, effect: "They still work. They take more space and load more slowly than at Web quality.", lines };
}
