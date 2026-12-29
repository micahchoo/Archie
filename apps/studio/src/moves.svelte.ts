// The acts "another address" and "move to another exhibit" as the open page knows them (ADR-0031): if one runs, and where
// a thing is that has moved. How it is done is move-acts.ts, which loads at the first move.
import { isBundledExample, type ClientId } from "@render/core";
import type { Wait } from "./copy-wait.js";
import type { createBindingStore } from "./binding-store.svelte.js";
import type { LibraryStore } from "./library-meta.svelte.js";
import type { Place } from "./place.js";
import type { ItemPlace } from "./removal.js";
import type { EndedMove } from "./stopped-move.js";
import type { ExhibitMeta } from "./store.js";
import type { Act } from "./undo-line.svelte.js";
import type { LibrarySpace } from "./unused-media.js";

type Folder = Pick<ReturnType<typeof createBindingStore>, "markExhibitRemoved" | "markObjectRemoved" | "markAssetsDirty" | "markExhibitDirty" | "autosaveToFolder" | "namesInFolder">;

export interface MovesDeps {
  lib: LibraryStore;
  author: () => ClientId;
  state: LibrarySpace["state"];
  folder: () => Folder;
  /** Nothing goes into the history of the browser until the returned function is called. */
  pause(): () => void;
  /** Take the words of the field in use, and store all that is on the screen. False: something is not stored. */
  store(): Promise<boolean>;
  /** Forget what is read of the open exhibit. */
  forget(): void;
  /** These exhibits have another address, old to new, and the library on the screen has it already. */
  follow(renamed: ReadonlyMap<string, string>): void;
  /** Read again what is on the screen. */
  reopen(): Promise<void>;
  /** `again`: an Undo that did not work. The line of the library has the act still. */
  offer(act: Act, again: boolean): void;
  /** After an Undo: bring these items into view. */
  show(items: readonly ItemPlace[]): void;
  /** Null: there is nothing to say any more. */
  tell(message: string | null, ok: boolean): void;
  create(title: string): Promise<string>;
  remove(slug: string): Promise<unknown>;
}

/** Tell a linked folder what a move changed. */
export function tellFolder(folder: Folder, { changed, filled, left }: EndedMove): void {
  // The removals first: to write an exhibit again takes back an earlier removal of it.
  for (const { slug, objId, assetName, originalName, history } of left) {
    if (objId === undefined) folder.markExhibitRemoved(slug); else folder.markObjectRemoved(slug, objId, assetName, originalName, history);
  }
  for (const slug of changed) folder.markExhibitDirty(slug);
  for (const slug of filled) folder.markAssetsDirty(slug);
}

type Acts = ReturnType<typeof import("./move-acts.js").moveActs>;

export function createMoves(deps: MovesDeps) {
  let running = $state(false);
  const went = new Map<string, string>();
  const exhibits = () => deps.lib.meta.exhibits;
  const exhibitAt = (slug: string) => exhibits().find((e) => e.slug === slug);
  const page = { went, get running() { return running; }, set running(is) { running = is; } };

  /** Resolves to null, or to why nothing moved, for the person. */
  async function withActs(act: (acts: Acts) => Promise<string | null>): Promise<string | null> {
    const parts = await import("./move-acts.js").catch(() => null);
    return parts ? act(parts.moveActs(deps, page)) : "A part of Archie did not load. Reload the page, then try again.";
  }

  return {
    get running(): boolean { return running; },

    /** The same place, when its exhibit or its item has another address now: an old entry in the history, or a bookmark. */
    placeNow<P extends Place>(place: P): P {
      if (place.kind === "library") return place;
      let { slug } = place;
      for (let i = 0; i < went.size && !exhibitAt(slug) && went.has(slug); i++) slug = went.get(slug)!;
      slug = exhibitAt(slug)?.slug ?? exhibits().find((e) => e.id === `ex-${slug}`)?.slug ?? slug; // an earlier visit
      const holds = (e: ExhibitMeta | undefined) => place.kind === "editor" && e?.objects.some((o) => o.id === place.objectId);
      if (place.kind === "editor" && !holds(exhibitAt(slug))) slug = (exhibits().find((e) => holds(e) && !isBundledExample(e)) ?? exhibits().find(holds))?.slug ?? slug; // a copy of an example has its ids
      return slug === place.slug ? place : { ...place, slug };
    },
    /** Another library took the place of this one. */
    forget(): void { went.clear(); },

    /** Give an exhibit another address. It waits for a copy of the library that is being made. Resolves to null, or to why it has the old one still. */
    rename: (slug: string, to: string, wait: Wait = { tell: () => {} }) => withActs((acts) => acts.rename(slug, to, wait)),
    /** Move items to an exhibit that is there, or to a new one. It waits as `rename` does. Resolves to null, or to why they are where they were. */
    moveItems: (places: readonly ItemPlace[], to: { slug: string } | { title: string }, wait: Wait = { tell: () => {} }) => withActs((acts) => acts.moveItems(places, to, wait)),
  };
}
