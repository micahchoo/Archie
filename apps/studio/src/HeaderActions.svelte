<script module lang="ts">
  import { getContext, setContext } from "svelte";
  const FOLDED = Symbol("the header's controls are behind one button");
  /** For what is in a header: its controls are the rows of a menu now. */
  export const inHeaderMenu = (): (() => boolean) => getContext<(() => boolean) | undefined>(FOLDED) ?? (() => false);
</script>

<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface chrome
 * @variants wide (in the row of the header), narrow (one button, with the same controls below it; the save status stays beside it, on a phone only when work is not safe)
 * @constraint the controls stay mounted: the save status in them owns ⌘S, and says it when work is not safe
 */
  // The controls at the right of a header. On a phone they took two rows above every page.
  import type { Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { floating } from "./modality.svelte";

  let { narrowAt = 600, children }: {
    /** The width of the window, in px, from which there is room for the controls. */
    narrowAt?: number;
    children: Snippet;
  } = $props();
  // svelte-ignore state_referenced_locally -- a header keeps its form
  const narrow = new MediaQuery(`(max-width: ${narrowAt}px)`, false);
  setContext(FOLDED, () => narrow.current);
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
  <button type="button" class="more" bind:this={button} aria-label="More" title="More" aria-expanded={open} onclick={() => (asked = !asked)}><Icon of={icon.ellipsis} /></button>
{/if}
{#if open}
  <div class="backdrop" role="presentation" onclick={close} use:floating={{ onClose: close }}></div>
{/if}
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (listens to its buttons, which have the keys) -->
<div class="actions" class:narrow={narrow.current} class:open onclick={onPress}>{@render children()}</div>

<style>
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); }
  .more { flex: none; width: 44px; height: 44px; margin-right: calc(-1 * var(--space-2)); padding: 0; cursor: pointer; font-size: 1.5rem; line-height: 1; color: var(--ink-canvas-primary); background: none; border: none; border-radius: var(--radius-sm); }
  .more[aria-expanded="true"] { background: var(--surface-canvas-overlay); }
  .backdrop { position: fixed; inset: 0; z-index: 60; }
  .narrow.open { position: absolute; top: 3.5rem; right: var(--space-3); z-index: 61; box-sizing: border-box; width: min(20rem, calc(100vw - 2 * var(--space-3))); max-height: calc(100dvh - 4rem); overflow-y: auto; padding: var(--space-1); background: var(--surface-canvas-raised); border-radius: var(--radius-md); box-shadow: var(--shadow-lift-mid); }
  .narrow.open, .narrow.open > :global(.library-actions) { flex-direction: column; align-items: stretch; flex-wrap: nowrap; gap: 0; }
  .narrow.open > :global(.save-state) { width: auto; flex-wrap: wrap; justify-content: flex-start; gap: 0; }
  .narrow.open > :global(.save-state .safety-state) { padding: var(--space-2) var(--space-3); white-space: normal; }
  /* The rows of Menu.svelte. */
  .narrow.open :global(button) { width: 100%; min-height: 44px; padding: var(--space-2) var(--space-3); text-align: left; font-family: var(--font-ui); font-size: var(--text-note); font-weight: 400; color: var(--ink-canvas-primary); background: none; border: 0; }
  .narrow.open :global(button:hover:not(:disabled)) { background: var(--surface-canvas-overlay); }
  .narrow:not(.open) > :global(:not(.save-state)) { display: none; }
  @media (max-width: 760px) { /* no room beside the links; the exhibit header wraps here too */
    .narrow:not(.open) { display: none; }
    /* Work that is not safe is said without a press, in a row of its own. */
    .narrow:not(.open):has(:global(:is(.safety-state.failed, .safety-state.behind))) { display: flex; flex: 1 0 100%; order: 3; } /* under the links, which stay in place */
    .narrow:not(.open) > :global(.save-state) { width: 100%; justify-content: flex-start; }
  }
</style>
