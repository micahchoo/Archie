<script lang="ts">
  // The item's name and the way to the next one; then, always in view, how many notes there are and the way through.
  import type { Snippet } from "svelte";
  import { arrive } from "../lib/focus.js";
  import type { NoteSurface } from "../note-surface.svelte.js";
  import CanvasStepper, { type Steps } from "./CanvasStepper.svelte";

  let { title, items, controls, marks, notes, surface, arriving = false }: {
    /** Absent: the host shows it, over the recording. */
    title?: string | undefined;
    /** Where the item is among its siblings. Null: it has none. */
    items?: Steps | null | undefined;
    controls: Snippet;
    /** Beside the number of notes: what can be done with their marks. */
    marks?: Snippet | undefined;
    notes: number;
    surface: NoteSurface;
    /** The visitor opened the item from a page that is gone: the keyboard continues at its name. */
    arriving?: boolean;
  } = $props();
</script>

<header class="panel-title">
  {#if title}<h1 dir="auto" use:arrive={arriving}>{title}</h1>{/if}
  {#if items}<CanvasStepper {...items} />{/if}
</header>
{@render controls()}
<div class="notes-head">
  <!-- The position of an open note has the number too. -->
  <h2 class:unseen={surface.place}>{notes === 0 ? "No notes on this item" : `${notes} ${notes === 1 ? "note" : "notes"}`}</h2>
  {@render marks?.()}
  {#if surface.place}<CanvasStepper unit="note" {...surface.place} onstep={surface.step} />{/if}
</div>

<style>
  .panel-title { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 var(--space-3); padding: var(--space-3) 0 var(--space-2); }
  h1 { min-width: 0; margin: 0; font-family: var(--font-heading); word-spacing: 0.08em; font-size: var(--text-lede); font-weight: 400; line-height: 1.35; overflow-wrap: anywhere; }
  h2 { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; color: var(--ink-paper-secondary); }
  .unseen { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  h1:focus:not(:focus-visible) { outline: none; }
  h1:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; }
  .notes-head {
    position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: var(--space-3);
    min-height: 40px; margin: 0 calc(-1 * var(--panel-inset)); padding: 0 var(--panel-inset);
    background: var(--surface-paper); border-bottom: 1px solid var(--border-paper);
  }
  @container reader (max-height: 480px) { .panel-title { padding-top: var(--space-1); padding-bottom: 0; } }
</style>
