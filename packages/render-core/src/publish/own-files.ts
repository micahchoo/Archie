// Archie deletes or replaces only a file that it can prove it made (ADR-0029). A site or a save lies in a folder
// that the person chose, and the person can have files of their own in every directory of it.
//
// The proof is a list in the tree itself: the path and the size of each file that Archie wrote. dpkg (`/var/lib/dpkg/
// info/*.list`) and `rsync --delete` with filters work like this. Hugo's `--cleanDestinationDir` and Eleventy do not
// ask, and people lose files to the first of them.
//
// Everything that publishLibrary writes or deletes goes through this Filesystem, so no call can forget to ask:
//   - a file of ours can be written again. It has Archie's name, and a page that stays as the person changed it could
//     show what they deleted in Archie since.
//   - a file of ours is deleted only while it has the size that Archie gave it. Else somebody put another one there.
//   - what cannot be proven stays, and the caller gets its name.
// A tree without a good list (from an older Archie, or a write that stopped half-way) has less proof: the names that
// only Archie makes, and what is in the file itself. ("Loose" below.)
import { isNotFound, type Filesystem, type FsDirectory, type FsFile } from "../fs/seam.js";
import type { IIIFManifest } from "../iiif/presentation.js";
import { isOwnCitationFile } from "../cite/citation.js";
import { parseFixityManifest } from "./fixity.js";
import { classifyArchieMarker, type ArchieMarker } from "./marker.js";
import { NOT_FOUND_PAGE, PUBLISHED_WITH, TREE_VIEWER_DIR, TREE_VIEWER_MARK, TREE_VIEWER_PAGE, isOwnNotFoundPage } from "./static-pages.js";

/** At the top of each tree. In a website it is public, so it has only the names of files that are public there too. */
export const OWN_LIST_FILE = "archie-files.json";
const MARKER = "archie.json";

/** Everything Archie writes at the top of a site, besides a folder for each exhibit. */
export const SITE_ENTRIES: ReadonlySet<string> = new Set([
  ".nojekyll", MARKER, OWN_LIST_FILE, "CITATION.cff", "collection.json", "exhibits.json", "manifest-sha256.txt", "images.json",
  "index.html", NOT_FOUND_PAGE, "sitemap.txt", "sitemap.xml", TREE_VIEWER_DIR, TREE_VIEWER_PAGE,
]);

/** The tiles of one picture: the last column and row of each level. A list of each tile would be larger than the site. */
interface Pyramid { path: string; ext: string; levels: Record<string, [number, number]> }
interface OwnList {
  format: "archie-files";
  version: 1;
  /** The content that it belongs to, as in `archie.json`. Another one there: another program wrote the tree since. */
  generation?: string;
  /** A write began and did not end, so files are here that the list does not have. */
  writing?: true;
  /** The folders of exhibits that Archie made. */
  exhibits: string[];
  files: Record<string, number>;
  tiles: Record<string, Omit<Pyramid, "path">>;
}

/** As most disks compare names: one can keep the old spelling of a new file. */
export const asDiskCompares = (name: string): string => name.normalize("NFC").toLowerCase();
const SYSTEM_FILE = /^(?:\.ds_store|thumbs\.db|desktop\.ini|\._.*)$/i;
const ID = "[0-9A-HJKMNP-TV-Z]{26}(?=[-._/]|$)";
/** Names inside an exhibit that only Archie makes: each begins with the id of an item, a note or a reading. */
const ONLY_OURS = new RegExp(`^(?:(?:assets|assets-thumb|assets-original)/${ID}[^/]*|canvas/${ID}/annotations(?:-[^/]+)?\\.json|(?:annotations|structure)/(?:history|readings)/${ID}\\.json|${ID}[^/]*_files/\\d+/\\d+_\\d+\\.\\w+)$`);
/** The directories in `{slug}/` that Archie makes, and the files that it puts in them. */
const OWN_DIRECTORY = /^(?:assets|assets-thumb|assets-original|canvas(?:\/[^/]+)?|(?:annotations|structure)(?:\/(?:history|readings))?|[^/]+_files(?:\/\d+)?)$/;
const OWN_PLACE = /^(?:(?:assets|assets-thumb|assets-original|canvas(?:\/[^/]+)?|(?:annotations|structure)(?:\/(?:history|readings))?)\/[^/]+|[^/]+_files\/\d+\/\d+_\d+\.\w+|(?:readings|section-prose)\.json)$/;
const TILE = /^(.+_files)\/(\d+)\/(\d+)_(\d+)\.(\w+)$/;

const child = async (dir: FsDirectory, name: string): Promise<FsDirectory | null> => {
  try { return await dir.getDirectory(name); } catch (e) { if (isNotFound(e)) return null; throw e; }
};
const textOf = async (file: FsFile): Promise<string> => new TextDecoder().decode(await file.readable());
const sizeOf = (data: string | Blob | ArrayBuffer): number =>
  typeof data === "string" ? new TextEncoder().encode(data).byteLength : data instanceof Blob ? data.size : data.byteLength;

/** Is this the manifest of an exhibit that Archie wrote in the folder `slug`? Another program can have made one there
 *  too. Ours has the addresses that Archie makes. One without items says too little: its own address can be a chance. */
export function isOwnManifest(manifest: IIIFManifest | null, slug: string): manifest is IIIFManifest {
  if (!manifest || typeof manifest.id !== "string" || !manifest.id.endsWith(`${slug}/manifest.json`) || !Array.isArray(manifest.items) || manifest.items.length === 0) return false;
  const canvases = `${manifest.id.slice(0, -"manifest.json".length)}canvas/`;
  return manifest.items.every((canvas) => typeof canvas?.id === "string" && canvas.id.startsWith(canvases));
}

/** A list of checksums of a whole tree. The person's own bag has a file of this name too, for other files. */
const isOwnFixityManifest = (text: string): boolean => { try { return parseFixityManifest(text).some((e) => e.path === "exhibits.json"); } catch { return false; } };
/** Does the text of a file at the top of the tree say that Archie wrote it? */
export function saysItIsOurs(name: string, text: string): boolean {
  if (name === "CITATION.cff") return isOwnCitationFile(text);
  if (name === NOT_FOUND_PAGE) return isOwnNotFoundPage(text);
  if (name === "manifest-sha256.txt") return isOwnFixityManifest(text);
  return name.startsWith(`${TREE_VIEWER_DIR}/`) && text.startsWith(TREE_VIEWER_MARK);
}

const COMPARE_MAX = 64 << 20;
/** Is `data` the whole of `file`? Both are read into memory (a file of the desktop app cannot be read in pieces), so a
 *  larger one is not compared: then it is not proven. */
async function isExactly(file: FsFile, data: string | Blob | ArrayBuffer): Promise<boolean> {
  const size = sizeOf(data);
  if (size > COMPARE_MAX || size !== await file.size()) return false;
  const here = new Uint8Array(typeof data === "string" ? new TextEncoder().encode(data) : data instanceof Blob ? await data.arrayBuffer() : data);
  const there = new Uint8Array(await file.readable());
  return here.every((byte, i) => byte === there[i]);
}

export class OwnFiles implements Filesystem {
  /** Paths that Archie did not write over, because another file is there. */
  readonly inTheWay: string[] = [];
  /** Files in Archie's own directories that nobody asked for and that Archie cannot prove to be its own. */
  readonly unproven = new Set<string>();

  private readonly before = new Map<string, { path: string; size: number }>();
  private readonly tilesBefore = new Map<string, Pyramid>();
  private readonly now = new Map<string, { path: string; size: number }>();
  private readonly tilesNow = new Map<string, Pyramid>();
  private readonly made = new Set<string>(); // this run made it, or proved it
  private readonly folders = new Map<string, string>();
  /** The folders of exhibits with a manifest of ours and no good list: the text of that manifest says what is in them. */
  private readonly loose = new Map<string, string>();
  private readonly isNew = new Map<string, Promise<boolean>>();
  private allLoose = false;
  private rootIsOurs = false;
  private listIsTheirs = false; // another program's file has the name of the list
  private listed: ReadonlySet<unknown> = new Set();

  private constructor(private readonly inner: Filesystem, private readonly top: FsDirectory) {}

  static async open(inner: Filesystem): Promise<OwnFiles> {
    const top = await inner.root();
    const own = new OwnFiles(inner, top);
    let empty = true;
    for await (const { name } of top.entries()) if (!SYSTEM_FILE.test(name)) { empty = false; break; }
    own.isNew.set("", Promise.resolve(empty));
    if (empty) return own;

    const json = async (name: string): Promise<unknown> => { // undefined = not there, null = torn
      let file: FsFile;
      try { file = await top.getFile(name); } catch (e) { if (isNotFound(e)) return undefined; throw e; }
      const text = await textOf(file);
      try { return JSON.parse(text); } catch { return null; }
    };
    const marker = await json(MARKER) as Partial<ArchieMarker> | null | undefined;
    const list = await json(OWN_LIST_FILE) as Partial<OwnList> | null | undefined;
    const good = list?.format === "archie-files" && list.version === 1 && Array.isArray(list.exhibits) && typeof list.files === "object" && list.files !== null;
    const ofArchie = marker === null || (marker !== undefined && /^(?:current|older|malformed)/.test(classifyArchieMarker(marker).kind));
    own.rootIsOurs = good || ofArchie;
    own.listIsTheirs = !good && !!list;
    own.allLoose = !good || list.writing === true || list.generation !== marker?.generation;
    if (good) {
      for (const slug of list.exhibits!) if (typeof slug === "string") own.folders.set(asDiskCompares(slug), slug);
      for (const [path, size] of Object.entries(list.files!)) {
        const key = asDiskCompares(path);
        own.before.set(key, { path, size });
        own.isNew.set(key.slice(0, Math.max(key.lastIndexOf("/"), 0)), Promise.resolve(false)); // saves a look at each directory
      }
      for (const [path, p] of Object.entries(list.tiles ?? {})) own.tilesBefore.set(asDiskCompares(path), { path, ...p });
    }
    if (own.allLoose && ofArchie) {
      const cards = (await json("exhibits.json") as { exhibits?: { slug?: unknown }[] } | null | undefined)?.exhibits;
      if (Array.isArray(cards)) own.listed = new Set(cards.map((c) => c?.slug));
    }
    return own;
  }

  async root(): Promise<FsDirectory> { return this.dir(this.top, ""); }

  /** May the exhibit have the folder `slug`? "free": nothing is in it. "ours": Archie made it. "taken": it has files, and
   *  nothing proves that. Ask before the first write to it, because that puts a manifest there. */
  async claim(slug: string): Promise<"free" | "ours" | "taken"> {
    const key = asDiskCompares(slug);
    if (await this.isNew.get("")) { this.folders.set(key, slug); return "free"; }
    for await (const e of this.top.entries()) if (e.kind === "file" && asDiskCompares(e.name) === key) return "taken";
    const dir = await child(this.top, slug);
    if (!dir) { this.folders.set(key, slug); return "free"; }
    const known = this.folders.has(key);
    if (this.loose.has(key) || (known && !this.allLoose)) return "ours";
    let text = "", manifest: IIIFManifest | null = null;
    try {
      text = await textOf(await dir.getFile("manifest.json"));
      manifest = JSON.parse(text) as IIIFManifest;
    } catch (e) { if (!isNotFound(e) && !(e instanceof SyntaxError)) throw e; }
    if (known || this.listed.has(slug) || isOwnManifest(manifest, slug)) {
      this.folders.set(key, slug);
      this.loose.set(key, text);
      return "ours";
    }
    if (await this.hasFiles(dir)) return "taken";
    this.folders.set(key, slug);
    return "free";
  }
  private async hasFiles(dir: FsDirectory): Promise<boolean> {
    for await (const { name, kind } of dir.entries()) {
      if (kind === "file" ? !SYSTEM_FILE.test(name) : await this.hasFiles(await dir.getDirectory(name))) return true;
    }
    return false;
  }

  /** A file that something else proves, such as the fonts that Archie's own stylesheet names. */
  vouchFor(path: string): void { this.made.add(asDiskCompares(path)); }

  /** Before the first write. A write that stops half-way leaves this list, so the next one knows that it has less proof. */
  begin(): Promise<void> {
    return this.write({ writing: true, files: new Map(this.before), tiles: new Map(this.tilesBefore) });
  }
  /** The list of the tree as it is now. `check`: look if each file that this run did not write is still there, because a
   *  website must not name what is gone from it. */
  async finish(generation: string, check: boolean): Promise<void> {
    if (!check) for (const slug of this.loose.keys()) await this.adopt(slug);
    const files = new Map([...this.before, ...this.now]), tiles = new Map(this.tilesBefore);
    for (const [key, p] of this.tilesNow) {
      const old = tiles.get(key), levels = { ...p.levels };
      // Tiles of an earlier write can be left where nobody asked for them to go.
      if (old?.ext === p.ext && !check) for (const [l, [c, r]] of Object.entries(old.levels)) levels[l] = [Math.max(c, levels[l]?.[0] ?? 0), Math.max(r, levels[l]?.[1] ?? 0)];
      tiles.set(key, { ...p, levels });
    }
    const there = async (path: string, kind: "file" | "directory"): Promise<boolean> => {
      let dir: FsDirectory | null = this.top;
      const names = path.split("/"), last = names.pop()!;
      for (const name of names) if (!(dir = await child(dir, name))) return false;
      return kind === "directory" ? await child(dir, last) !== null : dir.getFile(last).then(() => true, (e: unknown) => { if (isNotFound(e)) return false; throw e; });
    };
    if (check) {
      for (const [key, { path }] of files) if (!this.now.has(key) && !await there(path, "file")) files.delete(key);
      for (const [key, { path }] of tiles) if (!this.tilesNow.has(key) && !await there(path, "directory")) tiles.delete(key);
    }
    for (const [key, slug] of this.folders) if (!await child(this.top, slug)) this.folders.delete(key);
    await this.write({ generation, files, tiles });
  }
  /** A save into a tree without a good list leaves files as they are. Those with a name that only Archie makes come on the
   *  list now, because the next write has a good list and does not go by names. */
  private async adopt(key: string): Promise<void> {
    const slug = this.folders.get(key), walk = async (dir: FsDirectory, inside: string): Promise<void> => {
      for await (const { name, kind } of dir.entries()) {
        const at = inside + name, path = `${slug}/${at}`;
        if (kind === "directory") { if (OWN_DIRECTORY.test(at)) await walk(await dir.getDirectory(name), `${at}/`); }
        else if (ONLY_OURS.test(at) && !this.now.has(asDiskCompares(path)) && !this.before.has(asDiskCompares(path))) this.wrote(path, TILE.test(path) ? 0 : await (await dir.getFile(name)).size());
      }
    };
    const dir = slug === undefined ? null : await child(this.top, slug);
    if (dir) await walk(dir, "");
  }
  private async write({ files, tiles, ...state }: { writing?: true; generation?: string; files: Map<string, { path: string; size: number }>; tiles: Map<string, Pyramid> }): Promise<void> {
    if (this.listIsTheirs) return;
    const sorted = <T extends { path: string }>(all: Map<string, T>) => [...all.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
    const list: OwnList = {
      format: "archie-files", version: 1, ...state,
      exhibits: [...this.folders.values()].sort(),
      files: Object.fromEntries(sorted(files).map(({ path, size }) => [path, size])),
      tiles: Object.fromEntries(sorted(tiles).map(({ path, ...p }) => [path, p])),
    };
    const w = await (await this.top.getFile(OWN_LIST_FILE, { create: true })).writable();
    await w.write(JSON.stringify(list, null, 1));
    await w.close();
  }

  /** Delete the exhibit that Archie wrote in `slug`. The manifest goes last, so that a removal that stopped part-way is
   *  recognised and finished by the next one. The folder goes when nothing else is in it. */
  async removeExhibit(slug: string): Promise<void> {
    const dir = await child(this.top, slug);
    if (!dir || await this.claim(slug) !== "ours") return;
    const names: { name: string; kind: "file" | "directory" }[] = [];
    for await (const e of dir.entries()) names.push(e);
    names.sort((a, b) => Number(a.name === "manifest.json") - Number(b.name === "manifest.json"));
    for (const { name, kind } of names) await this.remove(dir, `${slug}/`, name, kind);
    for await (const _ of dir.entries()) return; // still Archie's folder: the exhibit can come back to it (Undo)
    await this.drop(this.top, "", slug);
    this.folders.delete(asDiskCompares(slug));
  }

  /** Delete what an earlier write left in the exhibit's folder and the exhibit has no more. `stays`: is this path, inside
   *  the exhibit, part of it now? What is in Archie's own directories without a proof stays, and is in {@link unproven}. */
  async sweepExhibit(slug: string, stays: (path: string) => boolean): Promise<void> {
    const dir = await child(this.top, slug);
    if (dir) await this.clear(dir, `${slug}/`, stays, slug.length + 1);
  }

  /** True = nothing is left in `dir`, and then the caller deletes it as a whole: a pyramid can have thousands of tiles.
   *  `inside`: the length of the exhibit's folder in `path`, for a sweep, which looks only at places of Archie's own. */
  private async clear(dir: FsDirectory, path: string, stays: (path: string) => boolean, inside?: number): Promise<boolean> {
    const entries: { name: string; kind: "file" | "directory" }[] = [], gone: string[] = [];
    for await (const e of dir.entries()) entries.push(e);
    for (const { name, kind } of entries) {
      const at = path + name, within = inside === undefined ? "" : at.slice(inside);
      if (kind === "directory") {
        if (inside !== undefined && !OWN_DIRECTORY.test(within)) continue;
        // `canvas` marks an exhibit of ours, also while it has no item.
        if (await this.clear(await dir.getDirectory(name), `${at}/`, stays, inside) && within !== "canvas") gone.push(name);
      } else if (!SYSTEM_FILE.test(name) && !(inside !== undefined && stays(within))) {
        if (inside !== undefined && !OWN_PLACE.test(within) && !this.before.has(asDiskCompares(at))) continue;
        if (await this.isOurs(at, await dir.getFile(name), "delete")) gone.push(name);
        else if (inside !== undefined) this.unproven.add(at);
      }
    }
    if (gone.length === entries.length && !(inside !== undefined && path.length === inside)) return true;
    for (const name of gone) await this.drop(dir, path, name);
    return false;
  }
  private async drop(dir: FsDirectory, path: string, name: string): Promise<void> {
    try { await dir.remove(name); } catch (e) { if (!isNotFound(e)) throw e; }
    const key = asDiskCompares(path + name);
    for (const map of [this.before, this.now, this.tilesBefore, this.tilesNow]) {
      map.delete(key);
      for (const other of map.keys()) if (other.startsWith(`${key}/`)) map.delete(other);
    }
  }
  private async remove(dir: FsDirectory, path: string, name: string, kind: "file" | "directory"): Promise<void> {
    if (kind === "directory" ? await this.clear(await dir.getDirectory(name), `${path}${name}/`, () => false)
      : await this.isOurs(path + name, await dir.getFile(name), "delete")) await this.drop(dir, path, name);
  }

  private async isOurs(path: string, file: FsFile, to: "replace" | "delete"): Promise<boolean> {
    const key = asDiskCompares(path);
    if (this.made.has(key) || (path === MARKER && this.rootIsOurs)) return true;
    const before = this.before.get(key);
    if (before && (to === "replace" || await file.size() === before.size)) return true;
    if (this.isListedTile(key)) return true;
    const slash = path.indexOf("/"), slug = asDiskCompares(path.slice(0, Math.max(slash, 0)));
    if (slash === -1 || !this.folders.has(slug)) {
      if (to === "replace" && this.rootIsOurs && this.allLoose && SITE_ENTRIES.has(slash === -1 ? path : path.slice(0, slash)) && !["CITATION.cff", NOT_FOUND_PAGE].includes(path)) return true;
      return this.rootIsOurs && saysItIsOurs(path, await textOf(file));
    }
    if (before && !this.allLoose) return false; // it has Archie's name, and it is another file now
    const inside = path.slice(slash + 1), manifest = this.loose.get(slug);
    if (manifest !== undefined) {
      if (ONLY_OURS.test(inside)) return true;
      if (to === "replace" && this.nameIsIn(manifest, inside)) return true;
      if (inside === "index.html" && (to === "replace" || (await textOf(file)).includes(PUBLISHED_WITH))) return true;
      if (to === "replace" && inside === "manifest.json") return true;
    }
    return inside.endsWith(".json") && this.namesItself(path, inside, await textOf(file), manifest);
  }
  private isListedTile(key: string): boolean {
    const [, pyramid, level, col, row, ext] = TILE.exec(key) ?? [];
    const p = pyramid === undefined ? undefined : this.tilesBefore.get(pyramid) ?? this.tilesNow.get(pyramid);
    const last = p?.levels[level!];
    return last !== undefined && p!.ext.toLowerCase() === ext && Number(col) <= last[0] && Number(row) <= last[1];
  }
  /** A picture that the last manifest names, in any quality: each has a file name with another ending. */
  private nameIsIn(manifest: string, inside: string): boolean {
    const name = /^(?:assets|assets-thumb|assets-original)\/([^/]+)$/.exec(inside)?.[1] ?? /^([^/]+)_files\//.exec(inside)?.[1];
    const stem = name?.replace(/\.[^.]*$/, "");
    return !!stem && manifest.includes(`/${stem}.`);
  }
  /** Data that Archie writes holds its own address, or the names of the files beside it. */
  private namesItself(path: string, inside: string, text: string, manifest: string | undefined): boolean {
    let data: unknown;
    try { data = JSON.parse(text); } catch { return false; }
    if (typeof data !== "object" || data === null) return false;
    const id = (data as { id?: unknown }).id;
    if (typeof id === "string" && id.endsWith(".json") && (id === path || id.endsWith(`/${path}`) || path.endsWith(`/${id}`))) return inside !== "manifest.json" || manifest !== undefined;
    if (/^(?:annotations|structure)\/history\/index\.json$/.test(inside)) {
      return Object.entries(data).every(([key, url]) => typeof url === "string" && url.endsWith(`${inside.slice(0, -"index.json".length)}${key}.json`));
    }
    if (manifest === undefined) return false;
    if (inside === "readings.json") return Array.isArray(data) && data.length > 0 && data.every((r: { id?: unknown } | null) => typeof r?.id === "string" && manifest.includes(`/annotations/readings/${r.id}.json`));
    if (inside === "section-prose.json") return Object.entries(data).every(([key, prose]) => typeof prose === "string" && manifest.includes(key));
    return false;
  }

  private dir(inner: FsDirectory, path: string): FsDirectory {
    const at = (name: string) => path + name;
    /** Nothing was in this directory before this run, so there is nobody else's file to look for. */
    const isNew = (name: string): Promise<boolean> => {
      const key = asDiskCompares(at(name));
      let found = this.isNew.get(key);
      if (!found) this.isNew.set(key, found = (async () => await this.isNew.get(asDiskCompares(path.slice(0, -1))) === true || await child(inner, name) === null)());
      return found;
    };
    return {
      getDirectory: async (name, opts) => {
        if (opts?.create) await isNew(name);
        return this.dir(await inner.getDirectory(name, opts), `${at(name)}/`);
      },
      getFile: async (name, opts) => {
        if (!opts?.create) return this.file(await inner.getFile(name), at(name));
        const key = asDiskCompares(at(name));
        // One that is on the list can be replaced, so nobody has to look at it.
        if (this.made.has(key) || this.before.has(key) || this.isListedTile(key)) return this.file(await inner.getFile(name, opts), at(name), true);
        const there = await this.isNew.get(asDiskCompares(path.slice(0, -1))) === true ? null
          : await inner.getFile(name).catch((e: unknown) => { if (isNotFound(e)) return null; throw e; });
        // An empty file is a write that stopped. Any other one waits for the proof, and is not touched before that.
        if (there && await there.size() > 0) return this.file(there, at(name));
        this.made.add(key);
        return this.file(await inner.getFile(name, opts), at(name), true);
      },
      remove: async (name) => {
        let kind: "file" | "directory" | undefined;
        for await (const e of inner.entries()) if (e.name === name || (!kind && asDiskCompares(e.name) === asDiskCompares(name))) { kind = e.kind; if (e.name === name) break; }
        if (!kind) throw new Error(`no such file: ${name}`);
        await this.remove(inner, path, name, kind);
      },
      entries: () => inner.entries(),
    };
  }
  /** `ours`: known already. Else the first write to it asks. A file with the very bytes that go there is ours too: a write
   *  that stopped, or a copy that came from elsewhere. */
  private file(inner: FsFile, path: string, ours = false): FsFile {
    return {
      ...(inner.resolveUrl ? { resolveUrl: () => inner.resolveUrl!() } : {}), // callers look if it is there
      readable: () => inner.readable(),
      getFile: () => inner.getFile(),
      size: () => inner.size(),
      writable: async () => {
        const to = ours || await this.isOurs(path, inner, "replace") ? await inner.writable() : null;
        let size = 0, same = false;
        return {
          write: async (data) => {
            size += sizeOf(data);
            if (to) await to.write(data);
            else same = await isExactly(inner, data);
          },
          close: async () => {
            await to?.close();
            if (to || (same && size === await inner.size())) this.wrote(path, size);
            else this.inTheWay.push(path);
          },
        };
      },
    };
  }
  private wrote(path: string, size: number): void {
    this.made.add(asDiskCompares(path));
    const [, pyramid, level, col, row, ext] = TILE.exec(path) ?? [];
    if (pyramid === undefined) { this.now.set(asDiskCompares(path), { path, size }); return; }
    const key = asDiskCompares(pyramid);
    let p = this.tilesNow.get(key);
    if (!p || p.ext !== ext) this.tilesNow.set(key, p = { path: pyramid, ext: ext!, levels: {} });
    const last = p.levels[level!] ?? [0, 0];
    p.levels[level!] = [Math.max(last[0], Number(col)), Math.max(last[1], Number(row))];
  }
}
