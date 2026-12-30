<script lang="ts">
  // An open note, at full length, in its place in the list. The one component that shows what a note says: on a
  // picture, on a recording and in a narrative.
  import ProseCites from "./ProseCites.svelte";
  import NoteMedia from "./NoteMedia.svelte";
  import type { W3CAnnotation } from "@render/core";
  import type { NoteSurface } from "../note-surface.svelte.js";
  import { noteSurfaceName } from "../product-copy.js";
  import { focusedIn } from "../lib/focus.js";
  import { useReader } from "../reader.svelte.js";

  let { note, surface, name }: {
    note: W3CAnnotation;
    surface: NoteSurface;
    /** What it is a note on, for its accessible name. */
    name: string;
  } = $props();
  const words = $derived(surface.wordsOf(note));
  const reader = useReader();

  // Whoever opened the note on the picture has the keyboard there, far from the words. It comes to the words, and
  // goes back when the note closes. Whoever opened it in the list stays where they are. Not a dialog: the picture
  // beside it stays in use.
  let root = $state<HTMLElement>();
  $effect(() => {
    const el = root!;
    const from = focusedIn(el);
    if (!from?.closest(".openseadragon-container")) return;
    el.focus({ preventScroll: true });
    return () => {
      const now = focusedIn(reader.root ?? el); // the note itself has left the page by now
      const stranded = now === document.body || now === null || el.contains(now);
      if (from.isConnected && stranded) from.focus({ preventScroll: true });
    };
  });
</script>

<div class="open-note" bind:this={root} tabindex="-1" role="region" aria-label={noteSurfaceName(name)}>
  {#each words.parts as part, i (i)}
    {#if part.text}<div class="note-body prose-body" dir="auto"><ProseCites text={part.text} /></div>{/if}
    <NoteMedia media={part.media} onopen={(index) => surface.media(note, part.from + index)} />
  {/each}
  {#if words.geo}<p class="geo" title="Longitude / latitude">{words.geo}</p>{/if}
  {#if words.tags.length}
    <p class="tags">{#each words.tags as t (t)}<button type="button" class="tag-btn" dir="auto" onclick={() => surface.openFinder(t)}>#{t}</button>{/each}</p>
  {/if}
  {#if words.writer}<p class="author">Note by <bdi>{words.writer}</bdi></p>{/if}
  {#if words.editor && words.editor !== words.writer}<p class="author">Last edited by <bdi>{words.editor}</bdi></p>{/if}
</div>

<style>
  .open-note { padding: 0 var(--space-2) var(--space-4) calc(28px + var(--space-3) + var(--space-2)); color: var(--ink-paper-primary); }
  .open-note:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
  .note-body { font-family: var(--font-reading); font-size: var(--text-note); line-height: 1.6; }
  .note-body:not(:first-child) { margin-top: var(--space-3); }
  .note-body :global(strong) { font-weight: 600; }
  /* Caps images splitNoteMedia could not classify and left in the prose; the rest are NoteMedia tiles. */
  .note-body :global(img) { display: block; max-width: 100%; max-height: 180px; height: auto; margin-top: var(--space-2); }
  .geo, .author { margin: var(--space-2) 0 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  .tags { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); margin: var(--space-2) 0 0; }
  .tag-btn { min-height: 24px; padding: 0; border: none; background: none; cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--accent-2-paper); }
  .tag-btn:hover { text-decoration: underline; }
</style>
