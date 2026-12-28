// Cleans every file of a folder as a copy for other people does, and asks ExifTool what is still in it. For a set of
// real camera files, such as the test images of the ExifTool project. Not in CI: it needs exiftool, and ImageMagick
// and ffmpeg for the comparison of the pictures and the films. It only reads the folder.
//
//   cd apps/viewer && pnpm exec vite-node ../../scripts/private-data-check.mts -- <folder>
//
// It fails when a file that Archie called clean still holds something private, or when a picture changed.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { withoutPrivateData } from "../apps/studio/src/location/without-private-data.js";

const folder = process.argv.slice(2).filter((a) => a !== "--")[0];
if (!folder) { console.error("usage: private-data-check.mts <folder>"); process.exit(2); }

/** ExifTool's names, not Archie's, so that a gap in Archie's lists shows here. */
const PRIVATE = /serial|(?<!copyright)owner|gps|latitude|longitude|^(?:sub-?|province-?|creator)?(?:location|city|state|country)|e-?mail|phone|address|contact|comment|user-?name|host|(?<!pro|font)(?:file|raw|document).*(?:name|path)|history|derivedfrom|ancestor|thumbnail(?:image|tiff)|preview(?:image|tiff)|jpgfromraw|personinimage|regionname|uniqueid|makernote|writer|printer/i;
/** ExifTool's own groups, and names that only look like the ones above. */
const NOT_IN_FILE = /^(?:ExifTool|System|File|Composite)$/;
/** The owner of the rights is part of the rights. */
const HARMLESS = /^(?:PreviewImage(?:Size|Width|Height|Length|Start)|UserCommentEncoding|HandlerVendorID|ThumbnailFileName)$/;

const out = mkdtempSync(join(tmpdir(), "archie-private-"));
const failures: string[] = [];
const count = { clean: 0, warned: 0, changed: 0, compared: 0 };
try {
  const names = readdirSync(folder).filter((n) => statSync(join(folder, n)).isFile());
  const cleaned = new Map<string, { name: string; warned: boolean }>();
  for (const [i, name] of names.entries()) {
    const before = readFileSync(join(folder, name));
    let warned = false;
    const file = await withoutPrivateData(new Blob([before]), name, () => { warned = true; });
    const after = Buffer.from(await file.arrayBuffer());
    const path = join(out, `${i}${extname(name)}`);
    writeFileSync(path, after);
    cleaned.set(path, { name, warned });
    count[warned ? "warned" : "clean"]++;
    if (before.equals(after)) continue;
    count.changed++;
    const [was, is] = [join(folder, name), path].map(content);
    if (was === null) continue;
    count.compared++;
    if (was !== is) failures.push(`${name}: the picture or the sound changed`);
  }
  // ExifTool ends with 1 when one of many files is not one that it knows.
  const { stdout } = spawnSync("exiftool", ["-j", "-a", "-G1", "-ee", "-api", "struct=0", out], { encoding: "utf8", maxBuffer: 1 << 30 });
  for (const { SourceFile, ...tags } of JSON.parse(stdout) as Record<string, unknown>[]) {
    const { name, warned } = cleaned.get(String(SourceFile))!;
    for (const [tag, value] of Object.entries(tags)) {
      const [group, key] = tag.split(":") as [string, string];
      if (NOT_IN_FILE.test(group) || HARMLESS.test(key) || !PRIVATE.test(key) || tag === "XMP-xmpRights:Owner" || /^(?:[\s0.]*|x+\.\w+)$/.test(String(value))) continue;
      const line = `${name}: ${tag} = ${String(value).slice(0, 60)}`;
      if (warned) console.log(`warned  ${line}`);
      else failures.push(line);
    }
  }
} finally { rmSync(out, { recursive: true }); }
for (const f of failures) console.log(`FAIL    ${f}`);
console.log(`${count.clean} called clean, ${count.warned} with a warning; ${count.changed} changed, ${count.compared} of them compared; ${failures.length} failures`);
process.exitCode = failures.length ? 1 : 0;

/** A checksum of what a person sees or hears. Null = the tools cannot open the file, or guess at damaged data. */
function content(path: string): string | null {
  const film = /\.(?:mp4|mov|m4a|webm|mkv|mp3|wav|flac|ogg|opus|aac)$/i.test(path);
  const [tool, args] = film
    ? ["ffmpeg", ["-v", "error", "-i", path, "-map", "0:V?", "-map", "0:a?", "-c", "copy", "-f", "md5", "-"]] as const
    : ["magick", [`${path}[0]`, "-strip", "rgba:-"]] as const;
  const { stdout, stderr, status } = spawnSync(tool, args, { maxBuffer: 1 << 30 });
  if (status !== 0 || !stdout?.length || /corrupt/i.test(String(stderr))) return null;
  return createHash("md5").update(stdout).digest("hex");
}
