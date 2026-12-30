// Browser glue for invention #3 (three-persistence-configs-as-one-"Project", CONTEXT). Capability
// detection + the folder picker + zip download + recents I/O. The PURE model (shapes, recents algebra,
// tolerant parse) lives in @render/core fs/binding.ts and is headless-tested. App.svelte composes these
// with its own library-building (publishLibrary/loadLibrary/libraryToZip) — this module stays free of
// App's internals so the capability seam is isolated. Browser-verified (FSA / localStorage / download).

import { parseRecents, serializeRecents, type Binding, type RecentProject } from "@render/core";
import { keepLink, lastLink, type StoredBinding } from "./link-record.js";
import { safeGet, safeSet } from "./persisted.js";
import { plainName } from "./slug.js";

// What saves a file is not needed at a start. Re-exported here for existing importers.
export * from "./blob-download.js";
export * from "./zip-save.js";

const RECENTS_KEY = "archie.recentProjects.v1";

/** Chromium-class browsers expose a writable directory picker; Firefox/Safari do not (→ zip-as-file).
 *  This is the ONLY place capability is read — the user never sees it. */
export function supportsFolderPicker(): boolean {
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

type DirPicker = { showDirectoryPicker(o?: { mode?: string }): Promise<FileSystemDirectoryHandle> };

/** Prompt for a folder to bind a Project to (readwrite). Null if cancelled or unsupported. */
export async function pickFolder(): Promise<FileSystemDirectoryHandle | null> {
  if (!supportsFolderPicker()) return null;
  try { return await (window as unknown as DirPicker).showDirectoryPicker({ mode: "readwrite" }); }
  catch { return null; /* user dismissed the picker */ }
}

/** A filesystem-safe `.archie.zip` filename derived from a project/library title. */
export function zipNameFor(title: string): string {
  return `${plainName(title, "library")}.archie.zip`;
}

/** Load the recent-projects list from localStorage (tolerant; [] if disabled/empty/corrupt). */
export function loadRecents(): RecentProject[] {
  return parseRecents(safeGet(RECENTS_KEY));
}

/** Persist the recent-projects list. No-op if storage is disabled (private mode). */
export function saveRecents(list: RecentProject[]): void {
  safeSet(RECENTS_KEY, serializeRecents(list));
}

/**
 * Reconcile recents across tabs (ISSUES.md Issue 22 / docs/state/TABS.md). localStorage is origin-shared,
 * but each tab keeps its OWN in-memory recents snapshot and OVERWRITES the whole key on save — so a
 * recent added in tab B is silently dropped the next time tab A saves from its boot-time snapshot
 * (last-writer-wins, lost update). The `storage` event fires in EVERY OTHER tab when the key changes;
 * adopting the written list the instant it lands keeps each tab's snapshot fresh, so it never saves over
 * another tab's addition. Adopt-on-event is removal-safe too (a tab that removed an entry writes the
 * shorter list; other tabs adopt it), unlike a union-merge which would resurrect a just-forgotten entry.
 * No-op without `window` (node/SSR). Returns an unsubscribe.
 */
export function subscribeRecents(onChange: (list: RecentProject[]) => void): () => void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return () => {};
  const handler = (e: StorageEvent) => {
    if (e.key !== null && e.key !== RECENTS_KEY) return; // ignore unrelated keys; key===null = storage.clear()
    onChange(loadRecents()); // re-read + tolerant-parse the current shared list (never trust e.newValue raw)
  };
  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}

/** Restore the active binding DESCRIPTOR across reloads so the UI shows continuity ("bound to X").
 *  The folder handle itself lives in IndexedDB (handleKey); permission is re-granted lazily on the
 *  next write (a user gesture). Returns unbound if nothing was stored or the record is malformed. */
export function loadLastBinding(): StoredBinding {
  return lastLink() ?? { kind: "unbound" };
}

/** Persist (or clear, when unbound) the active binding descriptor. */
export function saveLastBinding(b: StoredBinding): void { void keepLink(b); }
