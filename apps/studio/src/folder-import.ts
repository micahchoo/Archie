// Folder → exhibit import planning (contributor-broadening ① sub-cycle A, seed Archie-e1d6).
// Pure helpers over the File list a `webkitdirectory` input yields — the ingest itself reuses
// addObjectFromFile (EXIF bake, OPFS, AV branch); this module only decides WHAT to import, in
// WHAT order, and what to call the exhibit. Kept DOM-free so it unit-tests without a browser.

import { mimeFromName } from "@render/core";
import { someNames } from "./file-names.js";

/** The slice of File this module reads — keeps tests free of real File construction. */
export interface PickedFile {
  name: string;
  /** Path relative to the picked folder root, e.g. "scans/page-2.jpg" (webkitRelativePath). */
  relativePath: string;
  /** MIME type if the browser knows it (File.type; often "" for unusual extensions). */
  type: string;
  /** EXIF capture moment (epoch ms), when the caller pre-read it; null = read attempted, absent. */
  capturedAt?: number | null;
}

/** The file's MIME as ingest will see it: File.type, else inferred from the extension (the browser
 *  leaves some untyped: .tiff on Linux, .avif, …), else "". The plan and the ingest MUST agree on
 *  importability — addObjectFromFile branches on MIME, so anything the plan admits gets a usable type
 *  from here (otherwise a typeless .tiff counts in the progress total, then silently drops at ingest). */
export function inferredMime(f: PickedFile): string {
  return f.type || mimeFromName(f.name);
}

/** Media we can ingest — true exactly when inferredMime lands in addObjectFromFile's branches. */
export function isImportableMedia(f: PickedFile): boolean {
  return /^(image|audio|video)\//.test(inferredMime(f));
}

/** True when any path segment is hidden (".thumbnails/…") or OS junk we never want as an object. */
export function isHiddenPath(relativePath: string): boolean {
  return relativePath
    .split("/")
    .some((seg) => seg.startsWith(".") || seg === "__MACOSX" || /^(thumbs\.db|desktop\.ini)$/i.test(seg));
}

/** The names of the files that Archie leaves out of a pick. The files of the system itself are no loss, so they are not told. */
export function leftOutOf(files: readonly PickedFile[]): string[] {
  return files.filter((f) => !isHiddenPath(f.relativePath) && !isImportableMedia(f)).map((f) => f.name);
}
/** The PDFs are named first: there is something to do about them, and a folder can have a hundred small files of a camera. */
export function leftOutMessage(files: readonly string[]): string {
  const isPdf = (n: string) => /\.pdf$/i.test(n), pdfs = files.filter(isPdf).length;
  const names = [...files.filter(isPdf), ...files.filter((n) => !isPdf(n))];
  return `${names.length === 1 ? `1 file is left out: ${someNames(names)}` : `${names.length} files are left out: ${someNames(names)}`}. Archie takes only images, audio and video.${
    pdfs === 0 ? "" : ` To add ${pdfs === 1 ? "the PDF, save its" : "a PDF, save its"} pages as images, and add those.`}`;
}

/** The picked folder's name — the first path segment webkitdirectory prefixes onto every file.
 *  A slashless path means the picker gave bare filenames; use the first name sans extension
 *  rather than titling the exhibit "photo.jpg". */
export function folderNameFrom(files: PickedFile[]): string {
  const first = files[0]?.relativePath ?? "";
  const root = first.includes("/") ? (first.split("/")[0] ?? "") : first.replace(/\.[^.]+$/, "");
  return root.trim() || "Untitled exhibit";
}

/** One exhibit's worth of a folder import (slice B, Archie-e1d6). */
export interface FolderImportGroup<T extends PickedFile> {
  name: string;
  files: T[];
}

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
/** The capture-date rule is scoped to IMAGES (review r9): a camera roll mixes JPG+MP4, and AV never carries
 *  capturedAt — it must not veto shot-time ordering. When every image is dated, images sort by shot time and AV
 *  appends after (path-ordered: a recording isn't a page in the photo sequence); any undated image -> the whole
 *  group falls back to predictable path order. */
function inReadingOrder<T extends PickedFile>(files: readonly T[]): T[] {
  const byPath = (a: T, b: T) => natural(a.relativePath, b.relativePath);
  const isImage = (f: T) => inferredMime(f).startsWith("image/");
  const images = files.filter(isImage);
  if (images.length === 0 || !images.every((f) => typeof f.capturedAt === "number")) return [...files].sort(byPath);
  return [...images.sort((a, b) => (a.capturedAt! - b.capturedAt!) || byPath(a, b)), ...files.filter((f) => !isImage(f)).sort(byPath)];
}

/** Group a picked folder into exhibits: ONE EXHIBIT PER FIRST-LEVEL SUBFOLDER ("each box is an
 *  exhibit"); loose top-level files become an exhibit named for the root folder. Within a group,
 *  files order by EXIF capture date when EVERY file carries one (photo folders sort by shot time —
 *  ⑫), else by natural path order (numbered scans). */
export function planFolderImportGroups<T extends PickedFile>(files: T[]): FolderImportGroup<T>[] {
  const media = files.filter((f) => !isHiddenPath(f.relativePath) && isImportableMedia(f));
  const byKey = new Map<string, T[]>();
  for (const f of media) {
    const segs = f.relativePath.split("/");
    // [root, file] → loose (""); [root, sub, …] → first-level subfolder; bare names → loose.
    const key = segs.length >= 3 ? segs[1]! : "";
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push(f);
  }
  const rootName = folderNameFrom(files);
  const entries = [...byKey.entries()].sort(([a], [b]) => natural(a, b));
  const subNames = new Set(entries.filter(([k]) => k !== "").map(([k]) => k.trim().toLowerCase()));
  return entries.map(([key, fs]) => ({
    // A loose-files group whose root name collides with a subfolder would mint two identically-
    // titled exhibits (slugs dedupe; titles confuse) — suffix the loose one (review r9).
    name: key === "" ? (subNames.has(rootName.trim().toLowerCase()) ? `${rootName} (loose files)` : rootName) : key,
    files: inReadingOrder(fs),
  }));
}

/** Aggregate media counts across an ENTIRE picked folder, ignoring subfolder grouping — the create
 *  dialog's (Archie-8482/Archie-51cc) folder-path summary card, shown before the user has made any
 *  subfolder-grouping choice. */
export interface FolderSummary {
  /** The folder's name, or a lone file's name without its extension. "" when neither names the whole pick. */
  name: string;
  /** False when the files were picked or dropped loose, without one folder around them. */
  fromFolder: boolean;
  total: number;
  images: number;
  audio: number;
  video: number;
}
export function summarizeFolderFiles<T extends PickedFile>(files: T[]): FolderSummary {
  const media = files.filter((f) => !isHiddenPath(f.relativePath) && isImportableMedia(f));
  const counts = { images: 0, audio: 0, video: 0 };
  for (const f of media) {
    const m = inferredMime(f);
    if (m.startsWith("image/")) counts.images++;
    else if (m.startsWith("audio/")) counts.audio++;
    else if (m.startsWith("video/")) counts.video++;
  }
  // A folder pick puts one root in front of every path. Loose files have no root, and a mixed drop has several.
  const roots = new Set(files.map((f) => (f.relativePath.includes("/") ? f.relativePath.split("/")[0] : "")));
  const fromFolder = roots.size === 1 && !roots.has("");
  const name = fromFolder ? folderNameFrom(files) : media.length === 1 ? media[0]!.name.replace(/\.[^.]+$/, "") : "";
  return { name, fromFolder, total: media.length, ...counts };
}

/** How many exhibits `planFolderImportGroups` would create from this folder today — 1 for a folder
 *  with only loose top-level media (or no first-level subfolders that hold any), >1 once any
 *  first-level subfolder holds media. Drives the create dialog's progressive-disclosure grouping
 *  choice (Archie-8482): only offer "one exhibit from everything" vs "one per subfolder" when this
 *  is >1 — a flat folder never shows a choice with nothing to choose between. */
export function folderGroupCount<T extends PickedFile>(files: T[]): number {
  return planFolderImportGroups(files).length;
}

/** Everything as the items of ONE exhibit: folder by folder, and in each folder in the order that it has as an exhibit of
 *  its own. `folder` is the path inside the pick, "" for a file that lies loose in it. */
export function planOneExhibit<T extends PickedFile>(files: readonly T[]): { file: T; folder: string }[] {
  const media = files.filter((f) => !isHiddenPath(f.relativePath) && isImportableMedia(f));
  const oneRoot = new Set(files.map((f) => f.relativePath.split("/")[0])).size === 1; // else several folders were dropped, and each has a name
  const byFolder = new Map<string, T[]>();
  for (const f of media) {
    const folder = f.relativePath.split("/").slice(oneRoot ? 1 : 0, -1).join("/");
    byFolder.set(folder, [...(byFolder.get(folder) ?? []), f]);
  }
  // Part by part, or "Box 1 b" would come between "Box 1" and "Box 1/recto".
  const inOrder = (a: string, b: string): number => {
    const as = a.split("/"), bs = b.split("/"), at = as.findIndex((part, i) => part !== bs[i]);
    return at === -1 ? as.length - bs.length : bs[at] === undefined ? 1 : natural(as[at]!, bs[at]!);
  };
  return [...byFolder].sort(([a], [b]) => inOrder(a, b)).flatMap(([folder, fs]) => inReadingOrder(fs).map((file) => ({ file, folder })));
}
