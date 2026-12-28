// Is what a person dropped or chose as media a library that somebody sent them? A library file has no media that
// can be added, and a library folder has media that must not be: they would become photos of a new exhibit.
import { isHiddenPath, isImportableMedia } from "./folder-import.js";
import { libraryFiles, severalLibraries, zips } from "./folder-place.js";

/** The library file to open, or what to say. Null = these are no library, so go on with them as media. */
export function libraryAmong(files: readonly File[], canFolder: boolean): File | string | null {
  const seen = files.map((file) => ({ file, relativePath: file.webkitRelativePath || file.name })).filter((f) => !isHiddenPath(f.relativePath));
  const paths = new Set(seen.map((f) => f.relativePath));
  const root = seen.map((f) => /^(?:([^/]+)\/)?archie\.json$/.exec(f.relativePath)).find((m) => m && paths.has(m[0].replace(/archie\.json$/, "exhibits.json")));
  if (root) {
    const name = root[1] ? `“${root[1]}”` : "That";
    return `${name} is an Archie library, not a folder of photos. ${canFolder
      ? "To open it, go to the Library menu and choose “Open a library folder…”."
      : "This browser can open a library only as one .archie.zip file. Open the folder in Chrome or Edge, or ask for that file."}`;
  }
  if (seen.some(({ file, relativePath }) => isImportableMedia({ name: file.name, relativePath, type: file.type }))) return null;
  const all = zips(seen.map((f) => f.file.name)), own = libraryFiles(all), names = own.length > 0 ? own : all;
  if (own.length > 1) return severalLibraries("what you chose", own);
  if (names.length > 1) return "Archie can't add photos from zip files. Unzip them first. Then add the photos, or their folder.";
  return seen.find((f) => f.file.name === names[0])?.file ?? null;
}
