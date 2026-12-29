// Studio Library home — pure, framework-free helpers (cf. gallery-data.ts) for the Archie-2308 layout:
// the name of the place where the library lives; the grid splits into an "own exhibits" shelf (+ New-exhibit cell) leading a collapsible
// Examples shelf. Kept out of LibraryHome.svelte so the phrasing + collapse rule are unit-testable
// headless, the same split gallery-data.ts already draws for flatten/cover/filter.
import type { Binding } from "@render/core";
import type { LibrarySort } from "./view-prefs.svelte.js";

/**
 * Where the library lives, as the save status and the messages about saving call it (CONTEXT.md → Persistence).
 * Location ONLY — never dirty/auto-mirror mechanics, never "Save".
 */
export function bindingLocationLabel(binding: Binding, isDesktop = false): string {
  // "this browser" is the WEB answer for unbound, and it was shown on desktop too, where it is simply
  // false — the desktop resident store is a real folder under the OS app-data dir (resident-store.ts
  // → defaultLibraryRoot). Both phrases mean the same thing to a reader ("the default place, managed
  // for you"), which is why one word is the whole fix. `isDesktop` is a PARAMETER rather than an
  // isTauri() call so this module stays pure and platform-free; the caller knows which app it is.
  if (binding.kind === "unbound") return isDesktop ? "Archie’s own folder" : "this browser";
  const kind = binding.kind === "folder" ? "folder" : "file";
  return `${kind} “${binding.name ?? ""}”`;
}

/**
 * The Examples shelf's default open/closed state (Archie-2308): expanded when the user owns nothing yet
 * (so the playground is the first thing they see), auto-collapsed to its header line once they have
 * their own work to look at instead. A pure predicate over the COUNT (not the component's live $state)
 * so the shelf-collapse rule is independently testable; LibraryHome seeds a local $state from this once
 * — a later manual toggle is the user's call, not re-decided by this function on every render.
 */
export function examplesDefaultOpen(ownExhibitCount: number): boolean {
  return ownExhibitCount === 0;
}

/** Split a library's exhibits into the user's own (non-template) and the bundled Examples, preserving
 *  each subset's relative order (library order). Own exhibits + the New-exhibit cell lead the grid;
 *  Examples sit in their own shelf below (Archie-2308 item 4). */
export function partitionExhibits<T extends { slug: string }>(
  exhibits: ReadonlyArray<T>,
  isTemplate: (slug: string) => boolean,
): { own: T[]; examples: T[] } {
  const own: T[] = [];
  const examples: T[] = [];
  for (const e of exhibits) (isTemplate(e.slug) ? examples : own).push(e);
  return { own, examples };
}

/** A place on the library page: how far down, and the exhibit (or its media item on the wall) that was opened there. */
export interface LibraryPlace { top: number; slug: string; objectId?: string }

/** The exhibits in the order the person chose to SEE. A view: the stored library order, which is also the
 *  published order, changes only when the person keeps this one. Exhibits that compare equal keep library order. */
export function sortExhibits<T extends { title: string; changedAt?: string; objects: ReadonlyArray<unknown> }>(exhibits: ReadonlyArray<T>, sort: LibrarySort): ReadonlyArray<T> {
  if (sort === "recent") {
    const at = (e: T) => Date.parse(e.changedAt ?? "") || 0; // no date, or one that cannot be read, is the oldest
    return [...exhibits].sort((a, b) => at(b) - at(a));
  }
  if (sort === "name") return [...exhibits].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }));
  if (sort === "items") return [...exhibits].sort((a, b) => b.objects.length - a.objects.length);
  return exhibits;
}

/** The exhibits in an order that was on the screen before. One that came since is last. */
export function inOrderOf<T extends { slug: string }>(exhibits: ReadonlyArray<T>, slugs: ReadonlyArray<string>): ReadonlyArray<T> {
  const at = new Map(slugs.map((slug, i) => [slug, i])), place = (e: T) => at.get(e.slug) ?? slugs.length;
  return [...exhibits].sort((a, b) => place(a) - place(b));
}
