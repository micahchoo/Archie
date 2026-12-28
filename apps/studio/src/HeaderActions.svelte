<script lang="ts">
/**
 * @surface chrome
 * @variants wide (in the row of the header), narrow (one button, with the same controls below it)
 * @constraint the controls stay mounted: the save status in them owns ⌘S, and says it when work is not safe
 */
  // The controls at the right of a header. On a phone they took two rows above every page.
  import type { Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { floating } from "./modality.svelte";

  let { children }: { children: Snippet } = $props();
  const narrow = new MediaQuery("(max-width: 600px)", false);
  let asked = $state(false);
  const open = $derived(asked && narrow.current);
  let button = $state<HTMLButtonElement>();
  function close() { asked = false; button?.focus(); }
  /** One of the controls was pressed: what it opens takes the screen. A menu in here stays, and so does its parent. */
  function onPress(e: MouseEvent) {
    const pressed = (e.target as HTMLElement).closest("button, a");
    if (open && pressed && !pressed.hasAttribute("aria-haspopup")) close(); // with the focus, which comes back here from a dialog
  }
</script>

{#if narrow.current}
  <button type="button" class="more" bind:this={button} aria-label="More" title="More" aria-expanded={open} onclick={() => (asked = !asked)}><span aria-hidden="true">⋯</span></button>
{/if}
{#if open}
  <div class="backdrop" role="presentation" onclick={close} use:floating={{ onClose: close }}></div>
{/if}
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (listens to its buttons, which have the keys) -->
<div class="actions" class:open onclick={onPress}>{@render children()}</div>

<style>
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); }
  .more { flex: none; width: 44px; height: 44px; margin-right: calc(-1 * var(--space-2)); padding: 0; cursor: pointer; font-size: 1.5rem; line-height: 1; color: var(--ink-canvas-primary); background: none; border: none; border-radius: var(--radius-sm); }
  .more[aria-expanded="true"] { background: var(--surface-canvas-overlay); }
  .backdrop { position: fixed; inset: 0; z-index: 60; }
  @media (max-width: 600px) {
    .actions.open { position: absolute; top: 3.5rem; right: var(--space-3); z-index: 61; box-sizing: border-box; width: min(20rem, calc(100vw - 2 * var(--space-3))); padding: var(--space-4); background: var(--surface-canvas-raised); border-radius: var(--radius-md); box-shadow: var(--shadow-lift-mid); }
    .actions.open, .actions.open > :global(.library-actions) { flex-direction: column; align-items: stretch; flex-wrap: nowrap; gap: var(--space-2); }
    .actions.open :global(button) { min-height: 44px; min-width: 44px; justify-content: center; }
    .actions:not(.open) { display: none; }
    /* Work that is not safe is said without a press, in a row of its own. */
    .actions:not(.open):has(:global(:is(.safety-state.failed, .safety-state.behind))) { display: flex; flex: 1 0 100%; order: 1; }
    .actions:not(.open) > :global(:not(.safety-state, .safety-state + .btn)) { display: none; }
  }
</style>
