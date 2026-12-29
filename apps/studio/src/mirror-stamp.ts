// Folder-mirror generation stamp (ISSUES.md Issue 25 row (c), docs/state/MIRROR.md). The incremental
// folder mirror (binding-store.svelte.ts) rewrites only dirty exhibits and TRUSTS the rest of the
// on-disk tree — with no check that the tree is still the one Archie last wrote. An external writer
// (git checkout, a Dropbox sync, a SECOND Archie window bound to the same folder) can change the tree
// between autosaves; a blind incremental mirror then produces a mixed tree with no warning.
//
// This stamp is a cheap generation marker Archie OWNS: a fresh opaque token written into the bound
// folder after every successful mirror. Before an incremental mirror, Archie reads it back — if it no
// longer matches the token Archie last wrote, SOMETHING ELSE wrote to this folder, so the mirror must
// stop and warn instead of overwriting blind.
//
// Scope (honest): this reliably catches any writer that DISTURBS or REPLACES the stamp — most importantly
// a second Archie window (it writes its OWN token → guaranteed mismatch), plus tree-replacing tools that
// carry the stamp (a git checkout of a branch whose committed stamp differs, a Dropbox conflict copy). It
// does NOT catch an external edit that surgically changes an exhibit file while leaving this dotfile
// untouched (e.g. a git pull with the stamp git-ignored) — a full mtime scan would; that is deliberately
// out of scope for a "cheap" check. The next full resync (source of truth = the OPFS working copy) still
// self-heals the tree regardless.
import { NEW_LIST_FILE, TREE_VIEWER_PAGE, classifyArchieMarker, isNotFound, type ArchieMarker, type Filesystem, type FsFile } from "@render/core";

/** The dotfile that holds the generation token, at the bound folder's root. */
export const MIRROR_STAMP_FILE = ".archie-mirror.json";

/** A fresh opaque generation token (time-prefixed for debuggability, random tail for uniqueness). */
export function newMirrorToken(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Read the on-disk generation token. Null when absent, unreadable, or the backend has no root files
 *  (e.g. the memory/zip test seams) — a null read is treated by the caller as "can't verify", not
 *  "changed", so a backend without the stamp simply opts out of external-change detection. */
export async function readMirrorToken(fs: Filesystem): Promise<string | null> {
  try {
    const file = await (await fs.root()).getFile(MIRROR_STAMP_FILE);
    const parsed = JSON.parse(new TextDecoder().decode(await file.readable())) as { token?: unknown };
    return typeof parsed.token === "string" ? parsed.token : null;
  } catch {
    return null;
  }
}

/** The text of the folder's `archie.json`, which names the content of the last whole write. Null = absent, unreadable,
 *  or made and never filled: a browser can die between the two. */
export async function readFolderMarker(fs: Filesystem): Promise<string | null> {
  // `readable`, not `getFile().text()`: a desktop file's bytes are only behind the seam's own read.
  // git may give the lines of a text file another end.
  try { return new TextDecoder().decode(await (await (await fs.root()).getFile("archie.json")).readable()).replaceAll("\r\n", "\n") || null; } catch { return null; }
}
/** A newer Archie wrote the folder. */
export function isOfNewerArchie(marker: string | null): boolean {
  try { return marker !== null && classifyArchieMarker(JSON.parse(marker) as Partial<ArchieMarker>).kind === "newer"; } catch { return false; }
}
/** `fs`, which calls `then` with the text of `archie.json` before that file lands, and waits for it. */
export function beforeFolderMarker(fs: Filesystem, then: (text: string) => Promise<void>): Filesystem {
  const watched = (file: FsFile): FsFile => ({
    readable: () => file.readable(),
    getFile: () => file.getFile(),
    size: () => file.size(),
    ...(file.resolveUrl ? { resolveUrl: () => file.resolveUrl!() } : {}),
    writable: async () => {
      const w = await file.writable(), parts: BlobPart[] = [];
      return {
        write: async (data) => { parts.push(data as BlobPart); await w.write(data); },
        close: async () => { await then(await new Blob(parts).text()); await w.close(); },
      };
    },
  });
  return { root: async () => {
    const root = await fs.root();
    return {
      entries: () => root.entries(),
      getDirectory: (name, opts) => root.getDirectory(name, opts),
      getFile: async (name, opts) => { const file = await root.getFile(name, opts); return name === "archie.json" ? watched(file) : file; },
      remove: (name) => root.remove(name),
    };
  } };
}

const hasFile = async (fs: Filesystem, name: string): Promise<boolean> =>
  (await fs.root()).getFile(name).then(() => true, () => false);
const EMPTY_LIST_WAIT_MS = 500;
/** Whose save runs here, or stopped? Its second list has the token of that save, and goes when the save is complete.
 *  Undefined = no save. Null = the list stays empty: it is made so, before the first file, so that save wrote nothing. One
 *  that begins just now has its name there a moment later, so an empty list is read again. "" = it does not say, as an
 *  older Archie's. The token is at the top, so a list that was cut short has it too. */
export async function whoSaves(fs: Filesystem): Promise<string | null | undefined> {
  const read = async () => new TextDecoder().decode(await (await (await fs.root()).getFile(NEW_LIST_FILE)).readable());
  let text: string;
  try {
    text = await read();
    if (text === "") { await new Promise((done) => setTimeout(done, EMPTY_LIST_WAIT_MS)); text = await read(); }
  } catch { return undefined; }
  if (text === "") return null;
  try { if (JSON.parse(text)?.format !== "archie-files") return undefined; } catch { /* cut short */ }
  return /^\s*"by": "([^"]+)"/m.exec(text)?.[1] ?? "";
}
/** Is the folder a website that Archie made? Such a one carries a reader, and a save never does. */
export const isWebsite = (fs: Filesystem): Promise<boolean> => hasFile(fs, TREE_VIEWER_PAGE);
/** Does the folder hold a library that Archie saved, with its earlier versions? Only a save has a stamp, and each website
 *  since ADR-0028 has its mark. "unsure" = a reader and neither of the two: a website from an older Archie, which can
 *  lie over a save. A stamp that could not be read throws, because "no save" would be a guess. */
export async function holdsSavedLibrary(fs: Filesystem): Promise<"yes" | "no" | "unsure"> {
  const text = await readFolderMarker(fs);
  if (text === null) return "no";
  const stamped = await (await fs.root()).getFile(MIRROR_STAMP_FILE).then(() => true, (e: unknown) => { if (isNotFound(e)) return false; throw e; });
  if (stamped) return "yes";
  let marker: Partial<ArchieMarker> | null = null;
  try { marker = JSON.parse(text) as Partial<ArchieMarker>; } catch { /* torn: it says nothing */ }
  if (marker?.history === "present") return "no";
  return await isWebsite(fs) ? "unsure" : "yes";
}

/** Is it a copy for visitors, as a website or as one file? It lacks what a join needs. */
export const isForVisitors = async (fs: Filesystem): Promise<boolean> =>
  await isWebsite(fs) || (await readFolderMarker(fs) !== null && await holdsSavedLibrary(fs) === "no");

/** Write the generation token into the bound folder. False = the folder did not take it (a backend without a
 *  writable root file, or a transient); the mirror itself is unaffected, and the folder keeps its old token. */
export async function writeMirrorToken(fs: Filesystem, token: string): Promise<boolean> {
  try {
    const file = await (await fs.root()).getFile(MIRROR_STAMP_FILE, { create: true });
    const w = await file.writable();
    await w.write(JSON.stringify({ v: 1, token }));
    await w.close();
    return true;
  } catch {
    return false;
  }
}
