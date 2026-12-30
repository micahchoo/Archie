// The file that takes the place of the one that an item has (ADR-0037). It is read before anything is stored, so a damaged
// file, or an answer of no, changes nothing.
import { ASSET_PREFIX, THUMB_PREFIX, mimeFromName } from "@render/core";
import { isTauri } from "@render/core/is-tauri";
import { probeAvFile } from "./av-probe.js";
import { playsNowhere } from "./cannot-play.js";
import { inferredMime } from "./picked-file.js";
import { saveAssetFile, saveOriginalFile, saveThumbFile } from "./media-files.js";
import { readPicture, storedName } from "./picture-file.js";
import type { ObjectMeta } from "./store.js";
import type { Files } from "./storing.js";
import type { Picture } from "./turn-picture.js";

export interface NewFile {
  width?: number;
  height?: number;
  duration?: number;
  /** What `keep` stores. */
  files: Files;
  /** Null: this device did not take it. `write` stores one file. */
  keep(slug: string, write: (job: () => Promise<void>) => Promise<boolean>): Promise<Picture | null>;
}

const KINDS = { image: "a picture", sound: "a sound recording", video: "a film" } as const;
const kindOf = (mime: string): keyof typeof KINDS | null => (mime.startsWith("image/") ? "image" : mime.startsWith("audio/") ? "sound" : mime.startsWith("video/") ? "video" : null);

/** The new file of `item`, or why it cannot be. */
export async function readNewFile(item: ObjectMeta, chosen: File): Promise<NewFile | string> {
  const mime = inferredMime({ name: chosen.name, relativePath: chosen.name, type: chosen.type }), is = kindOf(mime), needs = item.mediaType ?? "image";
  if (is !== needs) return `“${chosen.name}” is not ${KINDS[needs as keyof typeof KINDS] ?? "a file of this kind"}, so nothing was changed.`;
  const file = chosen.type === mime ? chosen : new File([chosen], chosen.name, { type: mime });
  // A new name each time, also for a file of the same name: the old one stays until its Undo is over.
  const replaced = crypto.randomUUID().slice(0, 8), before = `${item.id}-${replaced}.`;
  const pictureOf = (name: string, small: boolean, more: Partial<Picture>, duration?: number, asAdded?: ObjectMeta["asAdded"]): Picture => ({
    source: `${ASSET_PREFIX}${name}`, ...(small ? { thumbnail: `${THUMB_PREFIX}${name}` } : {}), ...(item.format !== undefined ? { format: mimeFromName(name) } : {}),
    // It says how the places stand to those of a copy with the first file, and that stays true (ADR-0037).
    ...(item.turned !== undefined ? { turned: item.turned } : {}),
    ...more, file: { fileName: chosen.name, replaced, ...(duration !== undefined ? { duration } : {}), ...(asAdded ? { asAdded } : {}) },
  });
  const no = `“${chosen.name}” can't be ${needs === "image" ? "read" : "played"}: it is damaged, or this ${isTauri() ? "app" : "browser"} does not know its kind. Nothing was changed.`;

  if (needs === "image") {
    const bytes = await file.arrayBuffer().catch(() => null), picture = bytes && await readPicture(file, bytes, before);
    if (!picture) return no;
    const { master, name, width, height, provenance, asAdded } = picture;
    return {
      width, height, files: { source: `${ASSET_PREFIX}${name}`, thumbnail: `${THUMB_PREFIX}${name}`, provenance },
      async keep(slug, write) {
        if (provenance && !(await write(() => saveOriginalFile(slug, provenance.originalName!, file)))) return null;
        if (!(await write(() => saveAssetFile(slug, name, master)))) return null;
        const thumb = await picture.thumb().catch((e: unknown) => { console.warn("[replace] no small picture", e); return null; });
        const small = !!thumb && await write(() => saveThumbFile(slug, name, thumb)); // the grid shows the picture itself without it
        return pictureOf(name, small, { width, height, ...(provenance ? { provenance } : {}) }, undefined, asAdded);
      },
    };
  }

  if (playsNowhere(file.name)) return no;
  const name = `${before}${storedName(file.name)}`;
  // In WebKitGTK a canvas gets noise from a video, and the app takes the poster from the stored file (ADR-0035).
  const native = isTauri() && navigator.platform.startsWith("Linux");
  let at: [seconds: number, height: number] | undefined;
  const { duration, width, height, poster, refused } = await probeAvFile(file, needs === "video" ? "video" : "audio", undefined, native ? async (...of) => { at = of; return undefined; } : undefined);
  if (refused) return no;
  const size = width !== undefined && height !== undefined ? { width, height } : {};
  return {
    ...size, ...(duration !== undefined ? { duration } : {}), files: { source: `${ASSET_PREFIX}${name}`, thumbnail: `${THUMB_PREFIX}${name}` },
    async keep(slug, write) {
      if (!(await write(() => saveAssetFile(slug, name, file)))) return null;
      const frame = at ? await (await import("./film-poster.js")).filmPoster(slug, name, ...at) : poster;
      return pictureOf(name, !!frame && await write(() => saveThumbFile(slug, name, frame)), size, duration);
    },
  };
}
