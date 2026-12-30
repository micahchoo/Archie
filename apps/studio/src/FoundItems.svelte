<script lang="ts">
/**
 * @surface gallery
 * @composes CloseMatches, GalleryWall, FoundNotes
 * @variants items, notes and sections; items only, also while several are being chosen
 */
  // Below the cards that a search leaves: the items, the notes and the sections that have the words.
  import CloseMatches from "@render/svelte/CloseMatches.svelte";
  import GalleryWall from "./GalleryWall.svelte";
  import type { LibraryFinds } from "./library-finds.svelte.js";
  import type { ClickMods } from "./library-selection.js";
  let { finds, ontry, onopenobject, onopensection, chosen, onchoose }: {
    finds: LibraryFinds;
    ontry: (query: string) => void;
    onopenobject: (slug: string, objId: string, noteId?: string) => void;
    onopensection: (slug: string, sectionId: string) => void;
    chosen: ReadonlySet<string> | undefined;
    onchoose: ((key: string, mods: ClickMods) => void) | undefined;
  } = $props();
</script>

{#if finds.onlyItems}<CloseMatches search={finds.found} query={finds.query} texts={finds.texts} count={finds.countFor} {ontry} />{/if}
{#if finds.itemsFound.length === 0 && finds.onlyItems && (finds.only === "all" || finds.wallImages.length > 0)}<p>{finds.notFound(finds.only === "all" ? "of your items" : "of these items")}</p>{/if}
{#if finds.itemsFound.length > 0}
  <h2 id="found-items" tabindex="-1">Items ({finds.itemsFound.length})</h2>
  <GalleryWall images={finds.foundImages} why={finds.whyItemFound} {onopenobject} {chosen} {onchoose} />
  {#if finds.foundImages.length < finds.itemsFound.length}
    <button type="button" class="all-found" onclick={finds.showAllItems}>Show all {finds.itemsFound.length} items</button>
  {/if}
{/if}
{#if finds.FoundNotes && !finds.onlyItems}
  {#if finds.shownNotes.length > 0}
    <h2 id="found-notes" tabindex="-1">Notes ({finds.shownNotes.length})</h2>
    <finds.FoundNotes notes={finds.foundNotes} itemAt={finds.itemIn} query={finds.query} {onopenobject} />
    {#if finds.foundNotes.length < finds.shownNotes.length}
      <button type="button" class="all-found" onclick={finds.showAllNotes}>Show all {finds.shownNotes.length} notes</button>
    {/if}
  {/if}
  {#if finds.shownSections.length > 0}
    <h2 id="found-sections" tabindex="-1">Sections ({finds.shownSections.length})</h2>
    <finds.FoundNotes sections={finds.foundSections} itemAt={finds.itemIn} query={finds.query} {onopensection} />
    {#if finds.foundSections.length < finds.shownSections.length}
      <button type="button" class="all-found" onclick={finds.showAllSections}>Show all {finds.shownSections.length} sections</button>
    {/if}
  {/if}
{/if}
<p class="aside" role="status">{finds.lookingInNotes ? "Looking in the notes…" : finds.notesFailed ? "The notes could not be read, so they are not searched." : ""}</p>

<style>
  h2 { margin: 0 0 var(--space-3); font-family: var(--font-ui); font-size: var(--text-note); font-weight: 600; scroll-margin-top: 6rem; }
  :global(.grid:not(:empty)) ~ h2, h2 ~ h2 { margin-top: var(--space-10); }
  p { margin: var(--space-2) 0 0; font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.5; color: var(--ink-canvas-secondary); }
  .aside:not(:empty) { margin-top: var(--space-6); }
  .all-found { display: block; margin: var(--space-5) 0 0; min-height: 2rem; padding: 0 var(--space-3); cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-primary); background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); }
  .all-found:hover { background: var(--surface-canvas-overlay); }
</style>
