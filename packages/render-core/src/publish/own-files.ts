// Archie deletes or replaces only a file that it can prove it made (ADR-0029). A site or a save lies in a folder
// that the person chose, and the person can have files of their own in every directory of it.
//
// The proof is a list in the tree itself: the path and the size of each file that Archie wrote. While a write runs, a
// second list says what it is about to make, before it makes each file. So after a stop everything is still known by
// its exact path. (dpkg keeps such a list for each package; SQLite writes a journal beside its database.)
//
// publishLibrary writes and deletes only through this Filesystem, so no call can forget to ask:
//   - what is on the list is written again, also when the person changed it: a page that stays could show what they
//     deleted in Archie since. The caller gets its name. With `leavesSame`, a file that has the new content already is
//     left as it is, and counts as written.
//   - what is on the list is deleted only while it has a size that Archie gave it. Else somebody put another one there.
//   - every other file stays, and the caller gets its name.
import { isNotFound, type Filesystem, type FsDirectory, type FsFile, type FsWritable } from "../fs/seam.js";
import { tempFileOf } from "../fs/atomic-writable.js";
import { listChildren } from "../fs/flat-paths.js";
import { bytesFrom, lastBytes } from "../fs/lazy-file.js";
import { NEW_LIST_FILE, OWN_LIST_FILE, saverIn } from "./own-list-names.js";
import { mapLimit, PUBLISH_CONCURRENCY } from "../concurrency.js";
import { dziPyramid, DZI_OVERLAP, DZI_TILE_SIZE, tileExt } from "../geometry/dzi.js";
import type { DziTileSource } from "../iiif/resolve.js";
import { objectsFromManifest } from "../iiif/manifest.js";
import type { IIIFManifest } from "../iiif/presentation.js";
import { isOwnCitationFile } from "../cite/citation.js";
import { parseFixityManifest } from "./fixity.js";
import { classifyArchieMarker, type ArchieMarker } from "./marker.js";
import { readerFontFiles, READER_FONTS_CSS } from "./reader-fonts.js";
import { SEARCH_FILE, isOwnSearchFile } from "./search-file.js";
import { NOT_FOUND_PAGE, PUBLISHED_WITH, TREE_VIEWER_DIR, TREE_VIEWER_ENTRY, TREE_VIEWER_MARK, isOwnNotFoundPage, isOwnSavedPage } from "./static-pages.js";
import { TREE_VIEWER_PAGE } from "./tree-viewer-page.js";

const MARKER = "archie.json", CITATION = "CITATION.cff", FIXITY = "manifest-sha256.txt";
/** Everything Archie writes at the top of a site, besides a folder for each exhibit. */
export const SITE_ENTRIES: ReadonlySet<string> = new Set([
  ".nojekyll", MARKER, OWN_LIST_FILE, CITATION, "collection.json", "exhibits.json", FIXITY, "images.json",
  "index.html", NOT_FOUND_PAGE, SEARCH_FILE, "sitemap.txt", "sitemap.xml", TREE_VIEWER_DIR, TREE_VIEWER_PAGE,
]);

/** The last column and row of each level of a picture's tiles. A list of each tile would be larger than the site. */
type Grid = Record<string, [number, number]>;
export interface OwnList {
  format: "archie-files";
  version: 1;
  /** The content that it belongs to, as in `archie.json`. Another one there: an older Archie wrote the tree since. */
  generation?: string;
  /** The folders of exhibits that Archie made. */
  exhibits: string[];
  /** Path → size. More than one: a write was about to replace it. */
  files: Record<string, number | number[]>;
  /** `a/photo.jpg_files/*.jpeg` → its tiles. */
  tiles: Record<string, Grid>;
  /** In the second list: whose write it is, as the caller names itself. The first list is public in a website and has it never. */
  by?: string;
  /** In the second list of a write that has a name, from just before the first list is written: the generation that this one
   *  then has. So a first list that came from another computer beside it is seen (`hasOthersWork`). */
  next?: string;
  /** Written over by a write that stopped, so the next one says it. */
  changed?: string[];
}

/** As most disks compare names: one can keep the old spelling of a new file. */
export const asDiskCompares = (name: string): string => name.normalize("NFC").toLowerCase();
const SYSTEM_FILE = /^(?:\.ds_store|thumbs\.db|desktop\.ini|\._.*)$/i;
/** The places in `{slug}/` where Archie puts files, besides the pages at its top. */
const OWN_DIRECTORY = /^(?:assets|assets-thumb|assets-original|canvas(?:\/[^/]+)?|(?:annotations|structure)(?:\/(?:history|readings))?|[^/]+_files(?:\/\d+)?)$/;
const OWN_PLACE = /^(?:(?:assets|assets-thumb|assets-original|canvas(?:\/[^/]+)?|(?:annotations|structure)(?:\/(?:history|readings))?)\/[^/]+|[^/]+_files\/\d+\/\d+_\d+\.\w+|(?:readings|section-prose)\.json)$/;
const UNSAFE = /(?:^|\/)\.{0,2}(?:\/|$)|\\/;
/** The second list is written again and again, so it stays small: after so many names, they go to the first one. */
const NEW_MAX = 300;
/** Written after the list, so not on it. They say themselves what they are. */
const AFTER_LIST: ReadonlySet<string> = new Set([MARKER, FIXITY]);

/** What a stop or a power cut leaves of a list of ours: nothing, only zeros, or a part. */
const isPartOfList = (text: string): boolean => /^\0*$/.test(text) || text.startsWith('{\n "format": "archie-files"');

const absent = (e: unknown): null => { if (isNotFound(e)) return null; throw e; };
const textOf = async (file: FsFile): Promise<string> => new TextDecoder().decode(await file.readable());
const sizeOf = (data: string | Blob | ArrayBuffer): number =>
  typeof data === "string" ? new TextEncoder().encode(data).byteLength : data instanceof Blob ? data.size : data.byteLength;

/** Is this the manifest of an exhibit that Archie wrote in the folder `slug`? Another program can have made one there
 *  too. Ours has the addresses that Archie makes. One without items says too little, so the page beside it is then the
 *  proof, or in a save, which has no page, that the list of exhibits has it (`isPageOurs`). */
function isOwnManifest(manifest: IIIFManifest | null, slug: string, isPageOurs: boolean): manifest is IIIFManifest {
  if (typeof manifest?.id !== "string" || !manifest.id.endsWith(`${slug}/manifest.json`) || !Array.isArray(manifest.items)) return false;
  const canvases = `${manifest.id.slice(0, -"manifest.json".length)}canvas/`;
  return manifest.items.length === 0 ? isPageOurs : manifest.items.every((canvas) => typeof canvas?.id === "string" && canvas.id.startsWith(canvases));
}
const SAYS_OURS: Record<string, (text: string) => boolean> = { [CITATION]: isOwnCitationFile, [NOT_FOUND_PAGE]: isOwnNotFoundPage, [SEARCH_FILE]: isOwnSearchFile };
/** Checksums of a whole tree. The person's own bag has a file of this name too, for other files. */
const isOwnFixityManifest = (text: string): boolean => { try { return parseFixityManifest(text).some((e) => e.path === "exhibits.json"); } catch { return false; } };

/** `a/x_files/3/1_2.jpeg` → its pyramid, and where it is in that. */
function asTile(path: string): { pyramid: string; grid: Grid } | null {
  const [, dir, level, col, row, ext] = /^(.+_files)\/(\d+)\/(\d+)_(\d+)\.(\w+)$/.exec(path) ?? [];
  return dir === undefined ? null : { pyramid: `${dir}/*.${ext}`, grid: { [level!]: [Number(col), Number(row)] } };
}
/** All the tiles of a pyramid. Null: no picture has these numbers, which come from a file in the folder. */
const gridOf = (t: DziTileSource): Grid | null => ([t.width, t.height, t.tileSize].every((n) => Number.isSafeInteger(n) && n > 0)
  ? Object.fromEntries(dziPyramid(t.width, t.height, t.tileSize, t.overlap).levels.map((l) => [l.level, [l.cols - 1, l.rows - 1]])) : null);
const inGrid = (tile: Grid, grid: Grid | undefined): boolean => Object.entries(tile).every(([l, [c, r]]) => c <= (grid?.[l]?.[0] ?? -1) && r <= (grid?.[l]?.[1] ?? -1));
const joined = (a: Grid = {}, b: Grid): Grid => ({ ...a, ...Object.fromEntries(Object.entries(b).map(([l, [c, r]]) => [l, [Math.max(c, a[l]?.[0] ?? 0), Math.max(r, a[l]?.[1] ?? 0)]])) });

/** One entry of the list. `path` is as Archie wrote it; the key of the map is as {@link asDiskCompares} gives it. */
type Sizes = Map<string, { path: string; sizes: number[] }>;
type Grids = Map<string, { path: string; grid: Grid }>;
type Entry = { name: string; kind: "file" | "directory" };

export class OwnFiles implements Filesystem {
  /** Not written, because another file is there that Archie did not make. */
  readonly inTheWay: string[] = [];
  /** Written, and before that it was not as Archie had left it. */
  readonly changed = new Set<string>();
  /** In Archie's own directories, not part of the tree, and not proven. */
  readonly unproven = new Set<string>();

  private readonly sizes: Sizes = new Map();
  private readonly grids: Grids = new Map();
  /** The folders of exhibits. One stays while it exists: a deleted exhibit can come back to it. */
  private readonly folders = new Map<string, string>();
  private readonly dirs = new Set<string>(); // with something of the list in them
  private readonly now = new Set<string>();
  private readonly begun = new Set<string>(); // what this run wrote or is writing, and did not leave as it was
  private readonly gridsNow: Grids = new Map();
  private readonly doubted = new Set<string>();
  private readonly isNew = new Map<string, Promise<boolean>>(); // nobody else's file can be in a new directory
  private generation: string | undefined;
  private next: string | undefined;
  private readonly generations = new Set<string | undefined>(); // of the lists that were there
  private isToSave = false; // the last write stopped, or made no list, so the list on the disk is not that of the tree
  /** An older Archie wrote since the list was made, so another size says nothing about the person. */
  private stale = false;
  /** The first list is good, and the second one, with what the stopped write made since, is not. */
  private namesLost = false;
  private listIsTheirs = false;
  private journal: boolean;

  private constructor(private readonly top: FsDirectory, private readonly disk: FsDirectory, once: boolean, private readonly leavesSame: boolean, private readonly by?: string) { this.journal = !once; }

  /** `sink` is the tree itself, and `fs` the same one with the layers that see what is written. The second list goes to
   *  `sink`, because it is not part of the tree.
   *
   *  `leavesSame`: do not write what the file on the disk has already. On a slow drive a write costs far more than a
   *  read. It looks at the file at each save and remembers nothing. A text is read whole, so one that something else
   *  changed, also to the same size or with an old time, is written. Of a picture it reads only the end ({@link endsAs}), but
   *  all of one that {@link doubts} names. */
  static async open(fs: Filesystem, sink: Filesystem, opts: { leavesSame?: boolean; by?: string | undefined } = {}): Promise<OwnFiles> {
    return (await OwnFiles.read(fs, sink, { ...opts, adopts: true })).own;
  }
  /** The files of `sizes` (path → size) that Archie did not make, for a tree that is far away: it reads only the two files
   *  that hold the proof. `certain`: does the list belong to this tree? If not, an older Archie made it, and `theirs` has
   *  only what is in no place where Archie puts files. */
  static async notMadeByArchie(sizes: ReadonlyMap<string, number>, read: (path: string) => Promise<string>): Promise<{ theirs: string[]; certain: boolean }> {
    const fs = listedFilesystem(sizes, read);
    const { own, certain } = sizes.has(OWN_LIST_FILE) ? await OwnFiles.read(fs, fs, { adopts: false }) : { own: null, certain: false };
    const isTheirs = (path: string): boolean => {
      const [, top, inside] = /^([^/]+)\/(.+)$/.exec(path) ?? [];
      if (top === undefined || inside === undefined || SYSTEM_FILE.test(path.slice(path.lastIndexOf("/") + 1))) return false;
      return certain ? !own!.knows(path) : top !== TREE_VIEWER_DIR && !OWN_PLACE.test(inside) && inside !== "manifest.json" && inside !== "index.html";
    };
    return { theirs: [...sizes.keys()].filter(isTheirs), certain };
  }
  /** `adopts`: may it read the whole tree when the list is not good? */
  private static async read(fs: Filesystem, sink: Filesystem, { leavesSame = false, by, adopts: mayAdopt }: { leavesSame?: boolean; by?: string | undefined; adopts: boolean }): Promise<{ own: OwnFiles; certain: boolean }> {
    const own = new OwnFiles(await fs.root(), await sink.root(), sink.writeOnce === true, leavesSame, by);
    let empty = true;
    for await (const { name } of own.top.entries()) if (!SYSTEM_FILE.test(name)) { empty = false; break; }
    own.isNew.set("", Promise.resolve(empty));
    if (empty) return { own, certain: true };
    const marker = await own.json(MARKER) as Partial<ArchieMarker> | null | undefined;
    const ofArchie = marker !== undefined && (marker === null || classifyArchieMarker(marker).kind !== "foreign");
    const list = await own.readList(OWN_LIST_FILE), next = await own.readList(NEW_LIST_FILE);
    // A marker cut short beside a second list: this Archie stopped at its last file, so the first list is complete.
    const stoppedAtMarker = marker === null && list === "good" && next !== "none";
    own.namesLost = list === "good" && next === "torn";
    own.stale = ofArchie && !stoppedAtMarker && own.generations.size > 0 && !(marker?.files === OWN_LIST_FILE && own.generations.has(marker.generation));
    const adopts = ofArchie && (list !== "good" || next === "torn" || own.stale);
    if (adopts && mayAdopt) await own.adopt(marker?.saved === true);
    own.generation = marker?.generation;
    own.isToSave = adopts || next === "good";
    await own.giveBack();
    if (ofArchie) await own.add(MARKER);
    if (mayAdopt) await own.add(FIXITY, isOwnFixityManifest);
    return { own, certain: ofArchie && !adopts };
  }
  private async readList(name: string): Promise<"good" | "none" | "torn"> {
    const file = await this.find(name);
    if (!file) return "none";
    const text = await textOf(file);
    let list: Partial<OwnList> | null = null;
    try { list = JSON.parse(text) as Partial<OwnList> | null; } catch { if (isPartOfList(text)) return "torn"; }
    if (list?.format !== "archie-files" || list.version !== 1) { // another program's file
      if (name === OWN_LIST_FILE) this.listIsTheirs = true;
      this.journal = false;
      return "none";
    }
    const entries = (of: unknown): [string, unknown][] => (typeof of === "object" && of !== null ? Object.entries(of).filter(([path]) => !UNSAFE.test(path)) : []);
    this.generations.add(list.generation);
    for (const slug of Array.isArray(list.exhibits) ? list.exhibits : []) if (typeof slug === "string" && !UNSAFE.test(slug)) this.folders.set(asDiskCompares(slug), slug);
    for (const [path, size] of entries(list.files)) this.put(path, [size].flat().filter((n) => typeof n === "number"));
    for (const [pyramid, grid] of entries(list.tiles)) {
      this.putGrid(this.grids, pyramid, Object.fromEntries(entries(grid).filter((l): l is [string, [number, number]] => Array.isArray(l[1]) && l[1].length === 2 && l[1].every((n) => typeof n === "number"))));
    }
    for (const path of Array.isArray(list.changed) ? list.changed : []) if (typeof path === "string") this.changed.add(path);
    return "good";
  }

  /** A tree without a good list: the exact names that its own data has come on the list. Every other file stays, also one
   *  with a name like Archie's own, because a person's copy of a picture has that. */
  private async adopt(isSaved: boolean): Promise<void> {
    // A save has no page but the one at the top, so any other is the person's.
    const proves = isSaved ? { ...SAYS_OURS, "index.html": isOwnSavedPage, "sitemap.txt": () => false, "sitemap.xml": () => false } : SAYS_OURS;
    for (const name of SITE_ENTRIES) if (name !== TREE_VIEWER_DIR && name !== FIXITY && name !== OWN_LIST_FILE) await this.add(name, proves[name]);
    const viewer = await this.top.getDirectory(TREE_VIEWER_DIR).catch(absent);
    if (viewer) {
      const page = await this.find(TREE_VIEWER_PAGE), scripts: string[] = [], names: string[] = [];
      for await (const { name, kind } of viewer.entries()) if (kind === "file") names.push(name);
      const marked = (text: string) => text.startsWith(TREE_VIEWER_MARK);
      for (const name of names) if (name.endsWith(".js")) scripts.push(await textOf(await viewer.getFile(name)).catch(() => ""));
      // The page and the scripts have the names of the parts. Not fonts.css: a person can have put a font of theirs there.
      const says = [page ? await textOf(page) : "", ...scripts.filter(marked)].join("\n");
      const fixed = new Set([READER_FONTS_CSS, TREE_VIEWER_ENTRY, ...readerFontFiles("")]);
      for (const name of names) if (fixed.has(name) || says.includes(`/${name}`)) await this.add(`${TREE_VIEWER_DIR}/${name}`, /\.(?:js|css)$/.test(name) ? marked : undefined);
    }
    const cards = (await this.json("exhibits.json") as { exhibits?: { slug?: unknown }[] } | null | undefined)?.exhibits;
    const listed = new Set(Array.isArray(cards) ? cards.map((c) => c?.slug) : []), folders: string[] = [];
    for await (const { name, kind } of this.top.entries()) if (kind === "directory") folders.push(name);
    await mapLimit(folders, PUBLISH_CONCURRENCY, async (slug) => {
      const manifest = await this.json(`${slug}/manifest.json`) as IIIFManifest | null | undefined ?? null, page = await this.find(`${slug}/index.html`);
      const isPageOurs = isSaved ? listed.has(slug) : page !== null && (await textOf(page)).includes(PUBLISHED_WITH), isOwn = isOwnManifest(manifest, slug, isPageOurs);
      if (!isOwn && !listed.has(slug)) return;
      this.folders.set(asDiskCompares(slug), slug);
      const names = new Set(["manifest.json", ...(isSaved ? [] : ["index.html"])]);
      if (isOwn) {
        const base = manifest.id.slice(0, -"manifest.json".length);
        JSON.stringify(manifest, (key, value: unknown) => { if (key === "id" && typeof value === "string" && value.startsWith(base)) names.add(value.slice(base.length)); return value; });
        for (const { originalName, tileSource: t } of objectsFromManifest(manifest)) {
          if (originalName !== undefined) names.add(`assets-original/${originalName}`);
          const grid = t?.kind === "dzi" && t.filesPath.startsWith(base) ? gridOf(t) : null;
          if (grid && t?.kind === "dzi") this.putGrid(this.grids, `${slug}/${t.filesPath.slice(base.length)}/*.${tileExt(t.format)}`, grid);
        }
        // The manifest names the readings only on an item. Each has a page with its own address.
        const readings = await this.json(`${slug}/readings.json`);
        for (const { id } of (Array.isArray(readings) ? readings : []) as { id?: unknown }[]) {
          const at = `annotations/readings/${String(id)}.json`, data = UNSAFE.test(at) ? null : await this.json(`${slug}/${at}`) as { id?: unknown } | null | undefined;
          if (typeof data?.id === "string" && data.id.endsWith(`${slug}/${at}`)) names.add(at);
        }
        if ([...names].some((name) => name.startsWith("annotations/readings/"))) names.add("readings.json");
        if (manifest.structures?.length) names.add("section-prose.json");
      }
      for (const dir of ["annotations/history", "structure/history"]) {
        const pages = Object.entries(await this.json(`${slug}/${dir}/index.json`) ?? {});
        if (pages.every(([id, url]) => typeof url === "string" && url.endsWith(`${dir}/${id}.json`))) for (const id of ["index", ...pages.map(([id]) => id)]) names.add(`${dir}/${id}.json`);
      }
      // A manifest also has the name of a picture that Archie could not write, because a person's file was there.
      const isPerhapsTheirs = (name: string) => this.namesLost && !this.stale && /^assets(?:-thumb|-original)?\//.test(name);
      for (const name of names) if (!UNSAFE.test(name) && /\.\w+$/.test(name) && !isPerhapsTheirs(name)) await this.add(`${slug}/${name}`);
    });
  }
  /** A person can delete the folder of an exhibit and make one of their own with that name. When files there have names of
   *  the list, and not one of them is as Archie left it, nothing in the folder is Archie's any more. */
  private async giveBack(): Promise<void> {
    await mapLimit([...this.folders.keys()], PUBLISH_CONCURRENCY, async (key) => {
      const inside = `${key}/`, sizes = [...this.sizes].filter(([k]) => k.startsWith(inside)), grids = [...this.grids].filter(([k]) => k.startsWith(inside));
      let isTheirs = false;
      for (const [, { path }] of sizes) {
        const file = await this.find(path);
        if (file && await this.mayDelete(path, file)) return;
        isTheirs ||= file !== null;
      }
      if (!isTheirs) return;
      for (const [, { path, grid }] of grids) for (const level of Object.keys(grid)) if (await this.find(path.replace("*", `${level}/0_0`))) return;
      for (const [k] of sizes) this.sizes.delete(k);
      for (const [k] of grids) this.grids.delete(k);
      this.folders.delete(key);
    });
    this.findDirs();
  }
  /** Put a file that is there on the list, as it is now. */
  private async add(path: string, proves?: (text: string) => boolean): Promise<void> {
    const known = this.sizes.get(asDiskCompares(path)), file = known && !this.stale ? null : await this.find(path);
    if (file && (!proves || proves(await textOf(file).catch(() => "")))) this.put(path, [...known?.sizes ?? [], await file.size()]);
  }

  async root(): Promise<FsDirectory> { return this.dir(this.top, ""); }

  /** May the exhibit have the folder `slug`? Not when it has files and nothing says that Archie made it. */
  async claim(slug: string): Promise<boolean> {
    const key = asDiskCompares(slug);
    if (!this.folders.has(key) && !await this.isNew.get("")) {
      for await (const { name, kind } of this.top.entries()) if (asDiskCompares(name) === key && (kind === "file" || await hasFiles(await this.top.getDirectory(name)))) return false;
    }
    this.folders.set(key, slug);
    return true;
  }
  /** The file at `path` can be another item's, and nothing at its end tells two of one size apart. So all of it is compared. */
  doubts(path: string): void { this.doubted.add(asDiskCompares(path)); }
  /** Before the first write or removal. The second list is there from now on, so the next run knows if this one stopped. */
  async begin(): Promise<void> {
    if (!this.journal) return;
    await this.removeTempLists();
    if (this.isToSave) await this.writeList(OWN_LIST_FILE, this.sizes, this.grids); // else what the last second list had is lost
    await this.announce();
  }

  /** On the desktop a list is written beside its place and then gets its name. An app that is killed in between leaves that
   *  file, and no list has its name. Another computer can be writing one here now, and its save would fail without it. So
   *  only one with the token of this save goes: a save that was killed keeps its token for the next try. Any other stays,
   *  also an empty one, because it harms nobody. */
  private async removeTempLists(): Promise<void> {
    if (this.by === undefined) return;
    const rests: string[] = [];
    for await (const { name, kind } of this.disk.entries()) if (kind === "file" && tempFileOf(name) === NEW_LIST_FILE) rests.push(name); // the first list has no token
    for (const name of rests) {
      const text = await this.disk.getFile(name).then(textOf).catch(() => null); // one that cannot be read stops no save
      if (text !== null && isPartOfList(text) && saverIn(text) === this.by) await this.disk.remove(name).catch(absent);
    }
  }

  /** Say what is about to be made, all at once: else each file waits for its own turn on the second list. */
  async willWrite(dir: string, contents: Iterable<[string, string | Blob]>): Promise<void> {
    const isOld = await this.findDir(dir.split("/")) !== null;
    let news = false;
    for (const [name, data] of contents) {
      const path = `${dir}/${name}`, size = sizeOf(data);
      if (isOld && !this.knows(path)) continue; // perhaps the person's: the write of this one looks
      if (!this.knows(path, size)) { this.plan(path, size); news = true; }
    }
    if (news) await this.announce();
  }
  /** Did this run leave the picture at `path` as it was, and may its tiles, in the folder `dir`, stay with it? `tiles`: what
   *  the manifest in the tree says of them. Somebody can have changed that, so the size must be the one that the library has
   *  for the picture, and the pieces as Archie cuts them. An old item can have no size. Then the manifest is believed, else
   *  its tiles would be cut again after each start. Nobody reads the tiles, because there can be hundreds: the last write
   *  ended well, and the list has each one. It looks only at the end of the last one, for a person who deleted the folder
   *  and for a drive that was pulled out: that one was written last. */
  async keepsTiles(path: string, dir: string, tiles: DziTileSource, picture: { width?: number | undefined; height?: number | undefined }): Promise<boolean> {
    const key = asDiskCompares(path), pyramid = `${dir}/*.${tileExt(tiles.format)}`, grid = gridOf(tiles);
    if (this.isToSave || !this.now.has(key) || this.begun.has(key)) return false;
    if (tiles.tileSize !== DZI_TILE_SIZE || tiles.overlap !== DZI_OVERLAP || tiles.width !== (picture.width ?? tiles.width) || tiles.height !== (picture.height ?? tiles.height)) return false;
    if (!grid || !inGrid(grid, this.grids.get(asDiskCompares(pyramid))?.grid)) return false;
    const last = Math.max(...Object.keys(grid).map(Number));
    const isThere = await this.find(pyramid.replace("*", `${last}/${grid[last]!.join("_")}`)).then(async (file) => file !== null && hasContent(await lastBytes(await file.getFile(), END))).catch(() => false);
    if (isThere) this.putGrid(this.gridsNow, pyramid, grid);
    return isThere;
  }
  /** Did the stopped write make this file, whose name is lost? Yes when it has what Archie would write there now, or the
   *  size of that and only zeros at its end, as a power cut leaves it. */
  private async isLostOne(file: FsFile, content: string | Blob): Promise<boolean> {
    if (!this.namesLost) return false;
    if (await holds(file, content)) return true;
    return content instanceof Blob && await file.size() === content.size && !hasContent(await lastBytes(await file.getFile(), END).catch(() => Uint8Array.of(1)));
  }
  /** Is a file that Archie did not make at the path of one of these tiles? It is named. Ask before the first tile is
   *  written: the list knows tiles only by the last column and row, so after that this file counts as one of them. */
  async areTilesInTheWay(dir: string, tiles: ReadonlyMap<string, Blob>): Promise<boolean> {
    const levels = new Map<string, Map<string, Blob>>();
    if (await this.findDir(dir.split("/"))) for (const [tile, blob] of tiles) {
      if (this.knows(`${dir}/${tile}`)) continue;
      const [level, name] = tile.split("/") as [string, string];
      levels.set(level, (levels.get(level) ?? new Map()).set(asDiskCompares(name), blob));
    }
    let isOne = false;
    for (const [level, names] of levels) {
      const there = await this.findDir(`${dir}/${level}`.split("/"));
      if (there) for await (const { name, kind } of there.entries()) {
        const at = `${dir}/${level}/${name}`, blob = names.get(asDiskCompares(name));
        if (kind !== "file" || !blob) continue;
        const file = await there.getFile(name);
        if (await file.size() === 0 || await this.isLostOne(file, blob)) continue;
        isOne = true;
        if (!this.inTheWay.includes(at)) this.inTheWay.push(at);
      }
    }
    return isOne;
  }
  /** May `name`, which people also make or change themselves, be written or deleted? CITATION.cff asks them to take its
   *  first line away when they want to keep it, so while it has that line, Archie writes over it. */
  async mayPut(name: string, to: "write" | "delete"): Promise<boolean> {
    const file = await this.find(name);
    return !file || await this.mayDelete(name, file) || (to === "write" && name === CITATION && isOwnCitationFile(await textOf(file)));
  }
  /** What this run wrote in the folder of an exhibit: files, and a pyramid as one line. */
  writtenIn(slug: string): string[] {
    const inside = `${asDiskCompares(slug)}/`;
    return [...this.now, ...this.gridsNow.keys()].flatMap((key) => (key.startsWith(inside) ? key.slice(inside.length) : []));
  }
  /** The folders of exhibits that the library has not, with something of Archie's still in them. It also takes
   *  what is gone from the tree off the list. */
  async leftFolders(slugs: readonly string[]): Promise<string[]> {
    const others = new Map(this.folders);
    for (const slug of slugs) others.delete(asDiskCompares(slug));
    await this.forgetWhatIsGone();
    return [...others].flatMap(([key, slug]) => (this.dirs.has(key) ? slug : [])).sort();
  }

  /** The list of the tree as it is now. A website had {@link leftFolders} before, so its list, which is public, has nothing
   *  that is gone. A save looks only when the last write stopped. */
  async finish(generation: string, isSite: boolean): Promise<void> {
    if (!isSite && this.isToSave) await this.forgetWhatIsGone();
    for (const [key, pyramid] of this.gridsNow) if (isSite) this.grids.set(key, pyramid);
    for (const [key, slug] of this.folders) if (!await this.findDir([slug])) this.folders.delete(key);
    if (this.by !== undefined && generation !== this.generation) { this.next = generation; await this.announce(); }
    this.generation = generation;
    if (!this.listIsTheirs) await this.writeList(OWN_LIST_FILE, this.sizes, this.grids);
  }
  /** After the marker: the write is complete. */
  async done(): Promise<void> {
    await this.writing;
    if (this.journal) await this.disk.remove(NEW_LIST_FILE).catch(absent);
  }
  private async forgetWhatIsGone(): Promise<void> {
    await mapLimit([...this.sizes].filter(([key]) => !this.now.has(key)), PUBLISH_CONCURRENCY, async ([key, { path }]) => { if (!await this.find(path)) this.sizes.delete(key); });
    for (const [key, { path }] of this.grids) if (!this.gridsNow.has(key) && !await this.findDir(path.split("/").slice(0, -1))) this.grids.delete(key);
    this.findDirs();
  }

  // ——— The list ———

  private put(path: string, sizes: number[]): void { this.sizes.set(asDiskCompares(path), { path, sizes }); this.addDirs(asDiskCompares(path)); }
  private putGrid(to: Grids, pyramid: string, grid: Grid): void {
    const key = asDiskCompares(pyramid);
    to.set(key, { path: pyramid, grid: joined(to.get(key)?.grid, grid) });
    this.addDirs(key);
  }
  private findDirs(): void {
    this.dirs.clear();
    for (const key of [...this.sizes.keys(), ...this.grids.keys()]) this.addDirs(key);
  }
  private addDirs(key: string): void {
    for (let i = key.lastIndexOf("/"); i > 0 && !this.dirs.has(key.slice(0, i)); i = key.lastIndexOf("/", i - 1)) this.dirs.add(key.slice(0, i));
  }
  private knows(path: string, size?: number): boolean {
    const key = asDiskCompares(path), tile = asTile(key), entry = this.sizes.get(key);
    return tile ? inGrid(tile.grid, this.grids.get(tile.pyramid)?.grid) : entry !== undefined && (size === undefined || entry.sizes.includes(size));
  }
  private isNow(path: string): boolean {
    const key = asDiskCompares(path), tile = asTile(key);
    return tile ? inGrid(tile.grid, this.gridsNow.get(tile.pyramid)?.grid) : this.now.has(key);
  }
  /** An empty one is what a write that stopped can leave. */
  private async mayDelete(path: string, file: FsFile): Promise<boolean> {
    if (!this.knows(path)) return false;
    const size = asTile(path) ? 0 : await file.size();
    return size === 0 || this.knows(path, size);
  }

  private readonly newSizes: Sizes = new Map();
  private readonly newGrids: Grids = new Map();
  private writing: Promise<unknown> = Promise.resolve();
  private waiting: Promise<void> | null = null;
  private plan(path: string, size: number): void {
    const tile = asTile(path), key = asDiskCompares(path);
    if (tile) {
      this.putGrid(this.grids, tile.pyramid, tile.grid);
      this.putGrid(this.newGrids, tile.pyramid, tile.grid);
    } else {
      this.put(path, [...this.sizes.get(key)?.sizes ?? [], size]);
      this.newSizes.set(key, this.sizes.get(key)!);
    }
  }
  /** Resolves when all that is planned is on the disk. One write of the second list serves all that wait for it. */
  private announce(): Promise<void> {
    if (!this.journal) return Promise.resolve();
    if (!this.waiting) {
      const waiting = this.waiting = this.writing.then(async () => {
        this.waiting = null;
        if (this.newSizes.size + this.newGrids.size > NEW_MAX) {
          const names = [...this.newSizes.keys()], pyramids = [...this.newGrids.keys()];
          await this.writeList(OWN_LIST_FILE, this.sizes, this.grids);
          for (const name of names) this.newSizes.delete(name);
          for (const pyramid of pyramids) this.newGrids.delete(pyramid);
        }
        await this.writeList(NEW_LIST_FILE, this.newSizes, this.newGrids);
      });
      this.writing = waiting.catch(() => {}); // those that wait for it get the error
    }
    return this.waiting;
  }
  private async writeList(name: string, sizes: Sizes, grids: Grids): Promise<void> {
    const sorted = <T>(all: [string, T][]) => Object.fromEntries(all.sort(([a], [b]) => (a < b ? -1 : 1)));
    const list: OwnList = {
      format: "archie-files", version: 1, ...(name === NEW_LIST_FILE && this.by !== undefined ? { by: this.by } : {}), // at the top: a list that was cut short still has it
      ...(this.generation !== undefined ? { generation: this.generation } : {}),
      exhibits: [...this.folders.values()].sort(),
      files: sorted([...sizes.values()].filter(({ path }) => !AFTER_LIST.has(path)).map(({ path, sizes }) => [path, sizes.length === 1 ? sizes[0]! : sizes])),
      tiles: sorted([...grids.values()].map(({ path, grid }) => [path, grid])),
      ...(name === NEW_LIST_FILE && this.next !== undefined ? { next: this.next } : {}),
      ...(name === NEW_LIST_FILE && this.changed.size > 0 ? { changed: [...this.changed] } : {}),
    };
    const w = await (await (name === NEW_LIST_FILE ? this.disk : this.top).getFile(name, { create: true })).writable();
    await w.write(JSON.stringify(list, null, 1));
    await w.close();
  }

  // ——— Deleting ———

  /** Delete the exhibit that Archie wrote in `slug`. The folder goes when nothing else is in it. */
  async removeExhibit(slug: string): Promise<void> {
    if (this.folders.has(asDiskCompares(slug))) await this.dir(this.top, "").remove(slug).catch(absent);
  }
  /** Delete the files of the list in `slug` that `is` names. It looks at no other file, so a save can afford it. */
  async removeListed(slug: string, is: (path: string) => boolean): Promise<void> {
    for (const { path } of [...this.sizes.values()]) {
      if (!path.startsWith(`${slug}/`) || !is(path.slice(slug.length + 1))) continue;
      const names = path.split("/"), name = names.pop()!, dir = await this.findDir(names);
      if (dir) await this.dir(dir, `${names.join("/")}/`).remove(name);
    }
  }
  /** Delete what an earlier write left in `slug` and this one has not. `stays`: is this path, inside it, part of the tree? */
  async sweep(slug: string, stays: (path: string) => boolean): Promise<void> {
    const dir = await this.findDir([slug]), inside = slug.length + 1, isViewer = slug === TREE_VIEWER_DIR;
    if (dir) await this.clear(dir, `${slug}/`, (path) => this.isNow(path) || stays(path.slice(inside)),
      (path, kind) => isViewer || (kind === "file" ? OWN_PLACE : OWN_DIRECTORY).test(path.slice(inside)));
  }
  /** `isPlace`: does Archie put files there? Only such a file is named when it stays without a proof. True = `dir` has only
   *  tiles, which all must go, and the caller deletes it as a whole: there can be thousands. All else goes one by one, so
   *  a file that somebody puts there meanwhile stays. */
  private async clear(dir: FsDirectory, path: string, stays: (path: string) => boolean, isPlace: (path: string, kind: Entry["kind"]) => boolean): Promise<boolean> {
    const entries: Entry[] = [], gone: string[] = [];
    for await (const e of dir.entries()) entries.push(e);
    for (const { name, kind } of entries) {
      const at = path + name;
      if (kind === "directory") {
        if (!this.dirs.has(asDiskCompares(at)) && !isPlace(at, kind)) continue;
        const inner = await dir.getDirectory(name);
        if (!await this.clear(inner, `${at}/`, stays, isPlace) && !await isEmpty(inner)) continue;
        await dir.remove(name).catch(absent);
        if (name.endsWith("_files")) for (const key of this.grids.keys()) if (key.startsWith(`${asDiskCompares(at)}/`)) this.grids.delete(key);
      } else if (!SYSTEM_FILE.test(name) && !stays(at)) {
        if (await dir.getFile(name).then((file) => this.mayDelete(at, file), absent)) gone.push(name);
        else if (this.knows(at) || isPlace(at, kind)) this.unproven.add(at);
      }
    }
    if (gone.length === entries.length && gone.length > 0 && gone.every((name) => asTile(path + name))) return true;
    for (const name of gone) {
      await dir.remove(name).catch(absent);
      this.sizes.delete(asDiskCompares(path + name));
    }
    return false;
  }

  // ——— The tree as publishLibrary sees it ———

  private async findDir(names: readonly string[]): Promise<FsDirectory | null> {
    let dir: FsDirectory | null = this.top;
    for (const name of names) if (!(dir = await dir.getDirectory(name).catch(absent))) return null;
    return dir;
  }
  private async find(path: string): Promise<FsFile | null> {
    const names = path.split("/"), last = names.pop()!;
    return (await this.findDir(names))?.getFile(last).catch(absent) ?? null;
  }
  /** `undefined`: not there. `null`: it cannot be read as JSON. */
  private async json(path: string): Promise<unknown> {
    const file = await this.find(path);
    if (!file) return undefined;
    const text = await textOf(file);
    try { return JSON.parse(text); } catch { return null; }
  }
  private dir(inner: FsDirectory, path: string): FsDirectory {
    const here = asDiskCompares(path.slice(0, -1));
    return {
      entries: () => inner.entries(),
      getDirectory: async (name, opts) => {
        const key = asDiskCompares(path + name);
        if (opts?.create && !this.dirs.has(key) && !this.isNew.has(key)) {
          this.isNew.set(key, (async () => await this.isNew.get(here) === true || await inner.getDirectory(name).catch(absent) === null)());
          await this.isNew.get(key);
        }
        return this.dir(await inner.getDirectory(name, opts), `${path}${name}/`);
      },
      getFile: async (name, opts) => {
        const at = path + name;
        if (!opts?.create) return this.file(await inner.getFile(name), at);
        const there = this.knows(at) || await this.isNew.get(here) ? null : await inner.getFile(name).catch(absent);
        return this.file(there, at, () => inner.getFile(name, opts));
      },
      remove: async (name) => {
        const key = asDiskCompares(name);
        await this.clear(only(inner, (e) => asDiskCompares(e.name) === key), path, () => false, () => true);
      },
    };
  }
  /** `there`: a file that perhaps is not Archie's. `make`: opens the file, or makes it. */
  private file(there: FsFile | null, path: string, make = async (): Promise<FsFile> => there!): FsFile {
    let opened: Promise<FsFile> | undefined; // once: each time is a question to the drive
    const open = () => opened ??= there ? Promise.resolve(there) : make();
    return {
      ...(there?.resolveUrl ? { resolveUrl: () => there.resolveUrl!() } : {}), // callers look if it is there
      readable: async () => (await open()).readable(),
      getFile: async () => (await open()).getFile(),
      size: async () => (await open()).size(),
      writable: async () => {
        if (there && !this.knows(path) && await there.size() > 0) {
          const all: (string | Blob | ArrayBuffer)[] = [];
          return {
            write: async (data) => { if (this.namesLost) all.push(data); },
            close: async () => {
              const content = all.length === 1 && typeof all[0] === "string" ? all[0] : new Blob(all);
              if (!await this.isLostOne(there, content)) { this.inTheWay.push(path); return; }
              this.plan(path, sizeOf(content));
              const w = await this.file(there, path).writable();
              await w.write(content);
              await w.close();
            },
          };
        }
        let to: FsWritable | null = null, size = 0;
        const start = async (first: number): Promise<FsWritable> => {
          this.begun.add(asDiskCompares(path));
          const known = this.knows(path) ? await open() : null;
          const isChanged = known && !this.stale && !this.isNow(path) && !await this.mayDelete(path, known);
          if (isChanged) this.changed.add(path);
          if (isChanged || !this.knows(path, first)) { this.plan(path, first); if (!AFTER_LIST.has(path)) await this.announce(); }
          return (known ?? await open()).writable();
        };
        const put = async (data: string | Blob | ArrayBuffer) => { to ??= await start(sizeOf(data)); await to.write(data); };
        let waits: string | Blob | null = null; // the first content, until it is known if the file has it already
        const looks = this.leavesSame && !asTile(path); // the tiles are asked about together, before they are cut
        return {
          write: async (data) => {
            size += sizeOf(data);
            if (looks && !to && waits === null) { waits = data instanceof ArrayBuffer ? new Blob([data]) : data; return; }
            if (waits !== null) { const first = waits; waits = null; await put(first); }
            await put(data);
          },
          close: async () => {
            if (waits === null || !this.knows(path, size) || !await holds(await open(), waits, this.doubted.has(asDiskCompares(path)))) {
              if (waits !== null) await put(waits);
              to ??= await start(0);
              await to.close();
            }
            const tile = asTile(path);
            if (tile) return this.putGrid(this.gridsNow, tile.pyramid, tile.grid);
            this.put(path, [size]);
            this.now.add(asDiskCompares(path));
          },
        };
      },
    };
  }
}

/** Has the file these bytes now? One that cannot be read has not. `all`: compare a picture as a whole. */
async function holds(file: FsFile, content: string | Blob, all = false): Promise<boolean> {
  try {
    const now = await file.getFile();
    if (typeof content !== "string") return await endsAs(now, content) && (!all || await isSame(now, content));
    const want = new TextEncoder().encode(content);
    if (now.size !== want.length) return false;
    const has = new Uint8Array(await now.arrayBuffer());
    return has.length === want.length && has.every((byte, i) => byte === want[i]);
  } catch { return false; }
}
const END = 4096;
const hasContent = (end: Uint8Array): boolean => end.some((byte) => byte !== 0);
/** Has a picture, a film or a recording in the folder the size and the last 4 KB of ours? That is a short look and no proof.
 *  It finds another file, one that was cut short, and one whose end never came to the disk: a drive that was pulled out can
 *  leave the right size with zeros. So an end of zeros says nothing, also when ours has one. It does not find damage in the
 *  middle, and nothing repairs that by itself: only a Save writes each file, and with "Saved" on the screen a Save writes
 *  nothing. */
async function endsAs(now: Blob, ours: Blob): Promise<boolean> {
  if (now.size !== ours.size) return false;
  const [has, want] = await Promise.all([lastBytes(now, END), lastBytes(ours, END)]);
  return hasContent(has) && has.every((byte, i) => byte === want[i]);
}
const PART = 1 << 22; // a film can be larger than the memory
async function isSame(now: Blob, ours: Blob): Promise<boolean> {
  for (let from = 0; from < ours.size; from += PART) {
    const [has, want] = await Promise.all([bytesFrom(now, from, PART), bytesFrom(ours, from, PART)]);
    if (!has.every((byte, i) => byte === want[i])) return false;
  }
  return true;
}
async function isEmpty(dir: FsDirectory): Promise<boolean> { for await (const _ of dir.entries()) return false; return true; }
async function hasFiles(dir: FsDirectory): Promise<boolean> {
  for await (const { name, kind } of dir.entries()) if (kind === "file" ? !SYSTEM_FILE.test(name) : await hasFiles(await dir.getDirectory(name))) return true;
  return false;
}
/** The directory with only some of its entries. */
function only(dir: FsDirectory, keep: (e: Entry) => boolean): FsDirectory {
  return {
    getDirectory: (name, opts) => dir.getDirectory(name, opts), getFile: (name, opts) => dir.getFile(name, opts), remove: (name) => dir.remove(name),
    async *entries() { for await (const e of dir.entries()) if (keep(e)) yield e; },
  };
}
/** A tree of which only the names and sizes are here. `read` fetches the text of one file. */
function listedFilesystem(sizes: ReadonlyMap<string, number>, read: (path: string) => Promise<string>): Filesystem {
  const dirs = new Set([...sizes.keys()].flatMap((path) => path.split("/").slice(0, -1).map((_, i, names) => names.slice(0, i + 1).join("/"))));
  const readOnly = async (): Promise<never> => { throw new Error("this tree can only be read"); };
  const dir = (prefix: string): FsDirectory => ({
    entries: async function* () { yield* listChildren(sizes.keys(), prefix.slice(0, -1)); },
    getDirectory: async (name) => { if (!dirs.has(prefix + name)) throw new Error(`no such directory: ${name}`); return dir(`${prefix}${name}/`); },
    getFile: async (name) => {
      const path = prefix + name, size = sizes.get(path);
      if (size === undefined) throw new Error(`no such file: ${name}`);
      const readable = async () => new TextEncoder().encode(await read(path)).buffer;
      return { size: async () => size, readable, getFile: async () => new File([await readable()], name), writable: readOnly };
    },
    remove: readOnly,
  });
  return { root: async () => dir("") };
}
