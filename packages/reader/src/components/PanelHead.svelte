<script lang="ts">
  // Always in view, how many notes there are and the way through; then the item's name and the way to the next one.
  // Both ways stay in one place while the visitor steps, whatever the length of a name or a note: a person who presses
  // again does not look. So nothing that can scroll away is over the notes' bar, and a long name goes around the items' steps.
  import type { Snippet } from "svelte";
  import { arrive } from "../lib/focus.js";
  import type { NoteSurface } from "../note-surface.svelte.js";
  import CanvasStepper, { type Steps } from "./CanvasStepper.svelte";

  let { title, items, controls, marks, notes, elsewhere, surface, arriving = false }: {
    /** Absent: the host shows it, over the recording. */
    title?: string | undefined;
    /** Where the item is among its siblings. Null: it has none. */
    items?: Steps | null | undefined;
    controls: Snippet;
    /** Beside the number of notes: what can be done with their marks. */
    marks?: Snippet | undefined;
    notes: number;
    /** The item has notes that the chosen reading does not show: how the page then says that there are none. */
    elsewhere: string | null;
    surface: NoteSurface;
    /** The visitor opened the item from a page that is gone: the keyboard continues at its name. */
    arriving?: boolean;
  } = $props();
  const count = $derived(notes === 0 ? (elsewhere ?? "No notes on this item") : `${notes} ${notes === 1 ? "note" : "notes"}`);
  let stepsWidth = $state(0);
</script>

<div class="notes-head">
  <!-- The position of an open note has the number too. The heading comes after the item's name, for a screen reader. -->
  {#if !surface.place}<span class="count" aria-hidden="true">{count}</span>{/if}
  {@render marks?.()}
  {#if surface.place}<CanvasStepper unit="note" {...surface.place} onstep={surface.step} />{/if}
</div>
<header class="panel-title" style:--steps={`${stepsWidth}px`}>
  {#if title}<h1 dir="auto" use:arrive={arriving}>{title}</h1>{/if}
  {#if items}<div class="steps" bind:offsetWidth={stepsWidth}><CanvasStepper {...items} /></div>{/if}
</header>
<h2>{count}</h2>
{@render controls()}

<style>
  .panel-title { position: relative; min-height: 28px; padding: var(--space-3) 0 var(--space-2); }
  .steps { position: absolute; top: var(--space-3); right: 0; }
  h1::before { content: ""; float: right; width: calc(var(--steps) + var(--space-3)); height: 28px; }
  @media (pointer: coarse) { .steps { margin-top: -8px; } h1::before { height: 36px; } } /* a button for a finger is 44 px */
  h1 { margin: 0; font-family: var(--font-heading); word-spacing: 0.08em; font-size: var(--text-lede); font-weight: 400; line-height: 1.35; overflow-wrap: anywhere; }
  .count { font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; color: var(--ink-paper-secondary); }
  h2 { margin: 0; position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  h1:focus:not(:focus-visible) { outline: none; }
  h1:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; }
  .notes-head {
    position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: var(--space-3);
    min-height: 40px; margin: 0 calc(-1 * var(--panel-inset)); padding: 0 var(--panel-inset);
    background: var(--surface-paper); border-bottom: 1px solid var(--border-paper);
  }
  @container reader (max-height: 480px) { .panel-title { padding-top: var(--space-1); padding-bottom: 0; } .steps { top: var(--space-1); } }
</style>
