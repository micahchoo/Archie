const SEARCH_DEBOUNCE_MS = 130;

/**
 * A debounced "commit" for the wall's search box (SCALE-GALLERY perf fix): call `schedule(query)` on every
 * keystroke; `onCommit` fires with the LATEST query after `SEARCH_DEBOUNCE_MS` of typing silence — EXCEPT an empty
 * (trimmed) query commits immediately (clearing the box shouldn't wait to show everything again). At 10k
 * Objects, filterImages is the expensive part of a keystroke (not updating the input), so the box itself
 * stays instant while the FILTER recompute is what's coalesced. Framework-free (setTimeout/clearTimeout
 * only, mirrors library-meta.svelte.ts's schedulePersist idiom) so the debounce timing is unit-testable
 * headless, same reasoning as the rest of this module — LibraryHome.svelte just wires an oninput handler
 * to `schedule` and reads the committed query back out of `onCommit`.
 */
export function createSearchDebouncer(onCommit: (query: string) => void): { schedule: (query: string) => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    schedule(query: string) {
      clearTimeout(timer);
      if (query.trim() === "") { onCommit(query); return; }
      timer = setTimeout(() => onCommit(query), SEARCH_DEBOUNCE_MS);
    },
    cancel() { clearTimeout(timer); },
  };
}
