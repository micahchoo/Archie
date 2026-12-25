// Captions leave Studio the way they came in: as one .vtt or .srt file for one audio or video item.

import { exportTranscript, notesToCues, type AnnotationRecord } from "@render/core";
import { triggerBlobDownload } from "./binding.js";
import { isTauri } from "./tauri-fs.js";

export type CaptionFormat = "vtt" | "srt";
export interface CaptionFile { name: string; text: string }

/** The notes that become cues. A marked moment with nothing written yet is left out: it would be a
 *  blank cue, which some players reject. */
const captionNotes = (notes: readonly AnnotationRecord[], source: string) =>
  notes.filter((n) => notesToCues([n], source)[0]?.text.trim());

export const hasCaptions = (notes: readonly AnnotationRecord[], source: string): boolean =>
  captionNotes(notes, source).length > 0;

/** `notes` are the notes on screen (undo applied), not the raw log: an undone delete is still a
 *  delete in the log, and a file missing a caption the author can see would be wrong. */
export function captionFile(
  notes: readonly AnnotationRecord[],
  { source, title, format }: { source: string; title: string; format: CaptionFormat },
): CaptionFile {
  // Windows refuses these characters, and a leading dot hides the file elsewhere.
  const base = title.trim().replace(/[/\\:*?"<>|\u0000-\u001f]/g, "-").replace(/^\.+/, "") || "captions";
  return { name: `${base}.${format}`, text: exportTranscript(captionNotes(notes, source), { source, format }) };
}

/** Browser: a download. Desktop: the native Save dialog, because the webview ignores a blob download.
 *  Not `saveTauriFile`: its dialog offers only `.zip`. A dismissed dialog writes nothing. */
export async function saveCaptionFile({ name, text }: CaptionFile): Promise<void> {
  if (!isTauri()) {
    const type = name.endsWith(".srt") ? "application/x-subrip" : "text/vtt";
    triggerBlobDownload(new Blob([text], { type: `${type};charset=utf-8` }), name, 60_000);
    return;
  }
  const { save } = await import("@tauri-apps/plugin-dialog");
  const path = await save({ defaultPath: name, filters: [{ name: "Captions", extensions: [name.split(".").pop()!] }] });
  if (!path) return;
  const { writeFile } = await import("@tauri-apps/plugin-fs");
  await writeFile(path, new TextEncoder().encode(text));
}
