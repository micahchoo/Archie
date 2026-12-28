<script lang="ts">
  // The item's name and the way to the next one; then, always in view, how many notes there are and the way through.
  import type { Snippet } from "svelte";
  import type { NoteSurface } from "../note-surface.svelte.js";
  import CanvasStepper, { type Steps } from "./CanvasStepper.svelte";

  let { title, items, controls, notes, surface }: {
    /** Absent: the host shows it, over the recording. */
    title?: string | undefined;
    /** Where the item is among its siblings. Null: it has none. */
    items?: Steps | null | undefined;
    controls: Snippet;
    notes: number;
    surface: NoteSurface;
  } = $props();
</script>

<header class="panel-title">
  {#if title}<h1>{title}</h1>{/if}
  {#if items}<CanvasStepper {...items} />{/if}
</header>
{@render controls()}
<div class="notes-head">
  <h2>{notes === 0 ? "No notes on this item" : `${notes} ${notes === 1 ? "note" : "notes"}`}</h2>
  {#if surface.place}<CanvasStepper unit="note" {...surface.place} onstep={surface.step} />{/if}
</div>

<style>
  .panel-title { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 var(--space-3); padding: var(--space-3) 0 var(--space-2); }
  h1 { min-width: 0; margin: 0; font-family: var(--font-body); font-size: 1.125rem; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; }
  h2 { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; color: var(--ink-paper-secondary); }
  .notes-head {
    position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: var(--space-3);
    min-height: 40px; margin: 0 calc(-1 * var(--panel-inset)); padding: 0 var(--panel-inset);
    background: var(--surface-paper); border-bottom: 1px solid var(--border-paper);
  }
  @container reader (max-height: 480px) { .panel-title { padding-top: var(--space-1); padding-bottom: 0; } }
</style>
