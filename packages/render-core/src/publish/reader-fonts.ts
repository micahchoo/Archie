// The fonts of a published reader. A shadow root cannot declare a font, but it can use the page's: so the page that holds
// the reader declares them, and no page asks another server for one. The declarations are those of Archie's own fonts.css
// (ADR-0012), so an app and a site cannot come to differ.
import { toBase64 } from "./snapshot.js";
import { TREE_VIEWER_DIR, TREE_VIEWER_MARK } from "./static-pages.js";

/** The declarations, as a file beside the fonts: in Archie's own folder of fonts, and in `_viewer/`. */
export const READER_FONTS_CSS = "fonts.css";
/** The licences travel with the files. */
const LICENCES = ["LICENSE-LARAZ.txt", "OFL-source-sans-3.txt", "OFL-source-serif-4.txt"];

/** One file of Archie's own folder of fonts. */
type Read = (name: string) => Promise<ArrayBuffer>;

/** The licence of FOP VHS forbids that a site gives its file on, so there a title has the next face of its list. */
const facesOf = (css: string): string[] => (css.match(/@font-face\s*\{[^}]*\}/g) ?? []).filter((face) => !face.includes("FOP VHS"));
/** Its file. A face that gives a font of the visitor's device the measures of ours has none. */
const fileOf = (face: string): string | undefined => /url\(\.\/([\w.-]+)\)/.exec(face)?.[1];
const filesOf = (faces: string[]): string[] => [...new Set(faces.flatMap((face) => fileOf(face) ?? []))];
async function ownFaces(read: Read): Promise<string[]> {
  const faces = facesOf(new TextDecoder().decode(await read(READER_FONTS_CSS)));
  if (faces.length === 0) throw new Error(`${READER_FONTS_CSS} declares no font`); // else a site would go out without one, and nobody would know
  return faces;
}
/** "Arial for UI", "Source Sans for Heading": it shows the text until the font itself has come. */
const isStandIn = (face: string): boolean => /font-family:"[^"]+ for \w+"/.test(face);
const readAll = async (names: string[], read: Read) => new Map(await Promise.all(names.map(async (name) => [name, await read(name)] as const)));

/** What goes into `_viewer/` beside the scripts: the fonts, their licences and the declarations. The mark on those tells
 *  a later publish that Archie wrote them. */
export async function readerFonts(read: Read): Promise<Map<string, string | ArrayBuffer>> {
  const faces = await ownFaces(read);
  return new Map<string, string | ArrayBuffer>([
    ...await readAll([...filesOf(faces), ...LICENCES], read),
    [READER_FONTS_CSS, `${TREE_VIEWER_MARK}\n${faces.join("\n")}\n`],
  ]);
}

/** Every file that such declarations stand for. */
export const readerFontFiles = (css: string): string[] => [...filesOf(facesOf(css)), ...LICENCES];

/** The rules that call the stand-ins of the device, for Firefox. They mark the page, so only a page of Archie has them. */
const callsOf = (css: string): string[] => css.replace(/\/\*[^]*?\*\//g, "").match(/^(?:html|body)::[^{]*\{[^}]*\}/gm) ?? [];

/** The declarations inside viewer.html, one level above the fonts. */
export const fontsForPage = (css: string): string => [...facesOf(css), ...callsOf(css)].join("").replaceAll("url(./", `url(./${TREE_VIEWER_DIR}/`);

/** Declarations that hold their fonts, for a page that is one file: only the upright Latin faces, or it would grow by
 *  0.8 MB. Other letters are then in the visitor's own font, and the browser slants the upright ones for italics. The
 *  fonts come with the page, so nothing stands in for them. */
export async function singleFileFonts(read: Read): Promise<string> {
  const faces = (await ownFaces(read)).filter((face) => !isStandIn(face) && /-latin-wght-normal|LARAZ/.test(fileOf(face) ?? ""));
  const files = await readAll(filesOf(faces), read);
  return faces.map((face) => face.replace(/url\([^)]*\)/, `url(data:font/woff2;base64,${toBase64(new Uint8Array(files.get(fileOf(face)!)!))})`)).join("\n");
}
