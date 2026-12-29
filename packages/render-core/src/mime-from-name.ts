// One table for every place that must recover a type from a file name: folder import, Studio's asset
// store and the portable reader. They have to agree. A type one of them lacks becomes a file that
// imports but then will not play or paint.
const MIME_BY_EXTENSION = new Map<string, string>([
  ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"], ["png", "image/png"], ["gif", "image/gif"],
  ["webp", "image/webp"], ["avif", "image/avif"], ["tif", "image/tiff"], ["tiff", "image/tiff"],
  ["bmp", "image/bmp"], ["svg", "image/svg+xml"],
  ["mp3", "audio/mpeg"], ["m4a", "audio/mp4"], ["aac", "audio/aac"], ["wav", "audio/wav"],
  ["ogg", "audio/ogg"], ["oga", "audio/ogg"], ["opus", "audio/ogg"], ["flac", "audio/flac"],
  ["mp4", "video/mp4"], ["m4v", "video/mp4"], ["webm", "video/webm"], ["mov", "video/quicktime"],
  ["ogv", "video/ogg"],
]);

/** The MIME type a media file's extension implies, or "" when the extension is not one Archie handles. */
export function mimeFromName(name: string): string {
  return MIME_BY_EXTENSION.get(name.slice(name.lastIndexOf(".") + 1).toLowerCase()) ?? "";
}

/** The ending of a file name with its dot, if it is one from the table: in "scan.my clinic" what follows the dot is no ending.
 *  Else the one that `format` has, or "". */
export function endingFor(name: string, format?: string): string {
  const own = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  const known = MIME_BY_EXTENSION.has(own) ? own : [...MIME_BY_EXTENSION].find(([, mime]) => mime === format)?.[0];
  return known === undefined ? "" : `.${known}`;
}
