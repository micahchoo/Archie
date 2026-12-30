// A part of Studio that could not be loaded, and the safe way out of it.
//
// Each deploy replaces every script file, so a tab that stayed open cannot load the parts it had not
// loaded yet. A lost connection fails in the same way, so nothing here says that Archie was updated.
// Asking for the file again does not help: Chromium and Firefox keep a failed import for the life of
// the page.

import { restart } from "./ask-before-close.js";

let missing = $state(false);

export const missingPart = {
  /** True after any part failed to load. Only a reload clears it. */
  get missing(): boolean { return missing; },
};

/** Vite raises this for every dynamic import that fails, in built output only. Its default is not
 *  prevented: that would hand the caller an undefined module, which is a second error. */
export function watchForMissingParts(): void {
  window.addEventListener("vite:preloadError", () => { missing = true; });
}

/** Wait for a part that a publish, an export or a preview cannot do without. When it does not load, the notice above
 *  shows and the act stops with these words: they stand in a dialog, which covers the notice. */
export async function neededPart<T>(loading: Promise<T>): Promise<T> {
  try {
    return await loading;
  } catch (cause) {
    missing = true;
    throw new Error("Nothing was published or saved, because part of Archie didn't load. Close this window, then choose Reload at the top of the page. Your edits are kept. Then try again.", { cause });
  }
}

/** For an act that can only be left undone when its part does not load. Null then, and the notice above says so. */
export async function partOrNotice<T>(loading: Promise<T>): Promise<T | null> {
  try { return await loading; } catch (cause) {
    console.error("A part of Studio did not load:", cause);
    missing = true;
    return null;
  }
}

/** A start needs a part that did not load. It stops before it changes anything. */
export class StartPartError extends Error {
  constructor(cause: unknown) {
    super("Part of Archie didn't load, so your library was not opened. Nothing is lost. Check your connection, then reload to try again.", { cause });
  }
}
export const startPart = <T>(loading: Promise<T>): Promise<T> => loading.catch((cause: unknown) => { throw new StartPartError(cause); });

/** Ask for the page. Null when it answers; otherwise the reason to show. Offline, a reload loses Studio. */
export async function whyNoReload(): Promise<string | null> {
  try {
    const page = await fetch(location.href, { cache: "reload", signal: AbortSignal.timeout(15_000) });
    if (!page.ok) throw new Error(`HTTP ${page.status}`);
    return null;
  } catch (e) {
    console.error("The page could not be fetched, so Studio did not reload:", e);
    return "Archie can't be reached, so it didn't reload. Check your connection, then try again.";
  }
}

/** Reload, if nothing is lost by it. Otherwise stay, and return the reason to show.
 *  The page is asked for first, so that an edit made during that wait is still stored. */
export async function reloadSafely(store: () => Promise<string | null>): Promise<string | null> {
  const unreachable = await whyNoReload();
  if (unreachable !== null) return unreachable;
  const unsaved = await store();
  if (unsaved !== null) return `Archie didn't reload. ${unsaved}`;
  restart();
  return null;
}
