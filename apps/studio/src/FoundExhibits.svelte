<script lang="ts">
/**
 * @surface gallery
 * @composes CloseMatches
 * @variants some exhibits found, none, nothing found at all
 */
  // Above the cards that a search leaves: how many they are, or why there are none.
  import CloseMatches from "@render/svelte/CloseMatches.svelte";
  import type { LibraryFinds } from "./library-finds.svelte.js";
  let { finds, onclear, ontry }: { finds: LibraryFinds; onclear: () => void; ontry: (query: string) => void } = $props();
  const nothing = $derived(finds.itemsFound.length === 0 && finds.shownNotes.length + finds.shownSections.length === 0 && !finds.lookingInNotes);
</script>

<CloseMatches search={finds.found} query={finds.query} texts={finds.texts} count={finds.countFor} {ontry} />
{#if finds.shownExhibits.length > 0}<h2 id="found-exhibits" tabindex="-1">Exhibits ({finds.shownExhibits.length})</h2>
{:else if nothing}<p>{finds.notFound("of this library", `, file names${finds.notesFailed ? "" : ", notes"}${finds.narrativesRead ? " and narratives" : ""}`)}</p>{/if}
<!-- The search stays while an exhibit is open, and an empty page was read as "they are gone". Not above what was found. -->
{#if finds.shownExhibits.length === 0 && finds.ownCount > 0 && nothing}
  {@const one = finds.ownCount === 1}
  <p>Your {one ? "exhibit is" : `${finds.ownCount.toLocaleString()} exhibits are`} still here. The search “{finds.query.trim()}” hides {one ? "it" : "them"}. <button type="button" class="text-link" onclick={onclear}>Clear the search</button></p>
{/if}

<style>
  h2 { margin: 0 0 var(--space-3); font-family: var(--font-ui); font-size: var(--text-note); font-weight: 600; scroll-margin-top: 6rem; }
  p { margin: var(--space-2) 0 0; font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.5; color: var(--ink-canvas-secondary); }
</style>
