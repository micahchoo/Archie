// Tauri desktop glue. The plugin-fs binding of the TauriFilesystem backend and the place of the library
// folder are in @render/core/desktop, because the Viewer reads that folder too. The dialog and http plugin
// bindings that Studio shares live here; deploy-flows, video-transcode and Publish import their own Tauri
// modules lazily.
//
// The @tauri-apps/* imports are LITERAL dynamic imports: Vite bundles each as its own lazy chunk,
// so they are resolvable inside the webview at runtime BUT are never fetched on the web (isTauri()
// is false there, so the import() never runs). That keeps the desktop deps off the browser's hot
// path while still letting the packaged app load them from the bundle.

import { TauriFilesystem, writeAllToHandle } from "@render/core";
import { isTauri } from "@render/core/is-tauri";
import { defaultLibraryRoot, openRawHandle, tauriFsBridge } from "@render/core/desktop";
import { readNativeFolderFiles, type NativeFolderResult } from "./folder-native.js";
import type { StreamingZipTarget } from "./zip-save.js"; // type-only — erased, no runtime cycle

export { isTauri, defaultLibraryRoot, tauriFsBridge };

/** The OS app-data dir ITSELF (not the library subdir) — the scoped root for ephemeral staging
 *  (the video sidecar bridge stages under it; capabilities/default.json `fs:scope` covers
 *  `$APPDATA/**`). */
export async function tauriAppDataDir(): Promise<string> {
  const { appDataDir } = await import("@tauri-apps/api/path");
  return appDataDir();
}

/** Prompt for a folder to bind a Project to — the desktop analogue of src/binding.ts `pickFolder()`. */
export async function pickTauriFolder(): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({ directory: true, multiple: false });
  return typeof picked === "string" ? picked : null;
}

/**
 * Pick a folder of MEDIA and read it into the `File[]` the create dialog's folder path consumes
 * (Archie-ce7a). The desktop replacement for `<input type="file" webkitdirectory>`, which WebKitGTK
 * degrades to a single-file picker — see folder-native.ts for the full why and for the memory bound.
 *
 * Lives here rather than in the dialog because this module holds the native folder picker and
 * fs bridge; folder-native.ts stays platform-free and unit-testable, and this is
 * the three-line composition that binds it to the real bridge. Returns null when the user cancels —
 * distinct from a folder that yielded no importable media, which is `files: []`.
 *
 * The walker joins paths with a plain "/", not `@tauri-apps/api/path`'s async `join`: forward slashes
 * are accepted by the Rust std path handling behind plugin-fs on every platform Archie targets.
 */
export async function pickAndReadTauriFolder(): Promise<NativeFolderResult | null> {
  const rootPath = await pickTauriFolder();
  if (rootPath === null) return null;
  return readNativeFolderFiles(rootPath, await tauriFsBridge());
}

/**
 * The desktop Filesystem for a given root folder. App.svelte (via folder-backend) selects this over
 * the browser backends when `isTauri()` — one native backend replaces the FSA-vs-zip capability dance.
 */
export async function makeTauriFilesystem(rootPath: string): Promise<TauriFilesystem> {
  return new TauriFilesystem(await tauriFsBridge(), rootPath);
}

/**
 * Fetch a remote URL through Tauri's NATIVE http (no webview CORS / cross-origin-redirect rules)
 * and hand back a same-origin blob: URL. For remote media (e.g. an archive.org MP3 that 302-redirects
 * to a mirror host) the webview's own fetch fails with "Load failed"; the native fetch follows the
 * redirect and returns the bytes. Caller owns revoking the returned object URL.
 */
export async function fetchRemoteAsBlobUrl(url: string): Promise<string> {
  const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http");
  const resp = await tauriFetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const buf = await resp.arrayBuffer();
  const type = resp.headers.get("content-type") || "application/octet-stream";
  return URL.createObjectURL(new Blob([buf], { type }));
}

/**
 * Fetch + parse a remote JSON document through Tauri's NATIVE http — the JSON sibling of
 * fetchRemoteAsBlobUrl for a IIIF `info.json`. OSD's own info.json load is a webview XHR, which a
 * CORS-restricted / cross-origin-redirecting IIIF host blocks (the surface then open-fails); the native
 * fetch bypasses webview CORS, and the parsed object is handed to OSD as a data tile source so the
 * surface opens without a second webview fetch. Returned as `unknown` — the caller (the @render/mount
 * native-fetch seam) passes it straight to OpenSeadragon, which classifies it via determineType.
 *
 * NB: this can't route through fetchRemoteAsBlobUrl + `fetch(blobUrl)` — the CSP's `connect-src` allows
 * `https:` but NOT `blob:`, so a webview fetch of a blob: URL is refused (see .claude/rules/tauri-csp.md).
 * A native fetch that returns the parsed value directly sidesteps that entirely.
 */
export async function fetchRemoteJson(url: string): Promise<unknown> {
  const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http");
  const resp = await tauriFetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

/** The file that a person chose in a save dialog. They can choose one that exists, for example the last copy of the library.
 *  So nothing happens on the disk before the first byte comes, and the new file grows beside the old one and takes its place
 *  only when it is whole. A Cancel, a full disk or a kill leaves the old file.
 *
 *  Outside $HOME the dialog lets the app write the chosen file and no other (Tauri's fs scope). There it is written itself,
 *  and a save that fails does lose the old one. */
function chosenFile(fsp: typeof import("@tauri-apps/plugin-fs"), path: string) {
  let at = `${path}.part`;
  let file: ReturnType<typeof openRawHandle> | undefined;
  const open = () => (file ??= openRawHandle(fsp, at).catch((e: unknown) => {
    if (!/forbidden path/.test(String(e))) throw e; // a full disk, say: the old file must not be emptied for that
    return openRawHandle(fsp, (at = path));
  }));
  return {
    write: async (chunk: Uint8Array): Promise<void> => writeAllToHandle(await open(), chunk),
    close: async (): Promise<void> => {
      await (await open()).close();
      if (at !== path) await fsp.rename(at, path);
    },
    /** Never throws: the caller has the error that matters. */
    abort: async (): Promise<void> => {
      if (!file || !(await file.catch(() => null))) return;
      await fsp.remove(at).catch((e: unknown) => console.warn("[save] the unfinished file could not be removed", e));
    },
  };
}

/** Where the person put a file. No `folder` when the system tells Archie only a stand-in for it. */
export interface SavedAt { name: string; folder?: string }
/** A Flatpak gets this path in place of the real one, when the file is where the app may not look by itself:
 *  https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.Documents.html */
const STAND_IN = /^\/run\/(?:user\/\d+|flatpak)\/doc\//;

/** The place that a person chose in the system's window. */
export function savedAt(path: string): SavedAt {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return { name: path.slice(cut + 1), ...(STAND_IN.test(path) ? {} : { folder: path.slice(0, cut) || "/" }) };
}

/**
 * Native "Save As" for a generated file. The desktop replacement for the browser blob-`<a download>`,
 * which a webview has no handler for. The dialog shows files with the ending of `suggestedName`, under
 * the words `kind`. Returns the chosen path, or null if the user cancelled.
 */
export async function saveTauriFile(suggestedName: string, bytes: Uint8Array, kind = "Archie library"): Promise<string | null> {
  const { save } = await import("@tauri-apps/plugin-dialog");
  const path = await save({
    defaultPath: suggestedName,
    filters: [{ name: kind, extensions: [suggestedName.split(".").pop()!] }],
  });
  if (!path) return null;
  const file = chosenFile(await import("@tauri-apps/plugin-fs"), path);
  try {
    await file.write(bytes);
    await file.close();
  } catch (e) { await file.abort(); throw e; }
  return path;
}

/**
 * Desktop streaming `.archie.zip` save — the Tauri analogue of the browser `openStreamingZipSave`
 * (SCALE #1): native Save dialog → a raw-byte handle → each published file streams through
 * ZipStreamFilesystem into the handle and is released, so a full-media export runs in
 * bounded memory instead of tripping the eager path's 1 GiB assembly ceiling. `null` = the user cancelled the dialog.
 */
export async function openTauriStreamingZipSave(suggestedName: string): Promise<StreamingZipTarget | null> {
  const { save } = await import("@tauri-apps/plugin-dialog");
  const path = await save({
    defaultPath: suggestedName,
    filters: [{ name: "Archie library", extensions: ["zip"] }],
  });
  if (!path) return null;
  const { ZipStreamFilesystem } = await import("./library-tree.js");
  const file = chosenFile(await import("@tauri-apps/plugin-fs"), path);
  const fs = new ZipStreamFilesystem(file);
  const at = savedAt(path);
  return {
    fs,
    name: at.name || suggestedName,
    at,
    finish: () => fs.finish(), // drains queued entries + central directory, then closes the file
    abort: file.abort,
  };
}
