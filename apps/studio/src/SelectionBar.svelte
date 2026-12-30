<script lang="ts">
/**
 * @surface canvas
 * @variants library, items of an exhibit; nothing chosen (no acts), a warning
 * @constraint a row of the CollectionBar, never over the pictures
 */
  // How many are chosen, and what can be done with them. The acts come with the first one that is chosen.
  import type { Snippet } from "svelte";
  let { label, count, hidden = 0, all, allChosen, onall, onclear, warning = null, children }: {
    label: string;
    count: number;
    /** How many of them are not on the screen, because the search or the menu changed since. */
    hidden?: number;
    /** How many "Select all" takes: what is on the screen, which a search makes fewer. */
    all: number;
    allChosen: boolean;
    onall: () => void;
    onclear: () => void;
    warning?: string | null;
    children: Snippet;
  } = $props();

  // The acts leave when nothing is chosen any more, as after Clear, or Escape in "Position". The keyboard stays in the bar.
  let first: HTMLButtonElement, acts = $state<HTMLElement>();
  let wasInActs = false;
  $effect.pre(() => { wasInActs = count === 0 && !!acts?.parentElement?.contains(document.activeElement); });
  $effect(() => { if (count === 0 && wasInActs) first.focus(); });
</script>

<div class="selection" role="toolbar" aria-label={label}>
  {#if warning}<p role="alert">{warning}</p>{/if}
  <span class="n" aria-live="polite">{count} selected{#if hidden > 0}<span class="hidden">, {hidden} not shown</span>{/if}</span>
  <button type="button" bind:this={first} onclick={onall} disabled={allChosen}>Select all ({all})</button>
  {#if count > 0}
    <button type="button" onclick={onclear}>Clear</button>
    <span class="acts" bind:this={acts}>{@render children()}</span>
  {/if}
</div>

<style>
  .selection { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); min-height: 2rem; padding: var(--space-1) 0 var(--space-2); }
  p { flex-basis: 100%; margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; overflow-wrap: anywhere; }
  .n { min-width: 6rem; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; font-variant-numeric: tabular-nums; }
  .hidden { font-weight: 400; }
  .acts { margin-left: auto; display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
  .selection :global(button:not([role="menuitem"])) {
    height: 2rem; font-family: var(--font-ui); font-size: var(--text-ui-sm); cursor: pointer; padding: 0 var(--space-3); color: var(--ink-canvas-primary);
    background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas); border-radius: var(--radius-sm);
    transition: color 160ms ease, border-color 160ms ease, background 160ms ease;
  }
  .selection :global(button:not([role="menuitem"]):hover:not(:disabled)) { border-color: var(--border-canvas-emphasis); background: var(--surface-canvas-overlay); }
  .selection :global(button.danger) { color: var(--semantic-error); }
  .selection :global(button.danger:hover:not(:disabled)), .selection :global(button.danger.confirming) { color: var(--ink-on-accent); background: var(--semantic-error); border-color: transparent; }
  @media (max-width: 49rem) {
    .selection { gap: var(--space-2); }
    .n { min-width: 5rem; }
    .acts { margin-left: 0; gap: var(--space-1); }
    .selection :global(button:not([role="menuitem"])) { padding: 0 6px; }
  }
</style>
