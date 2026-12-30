<script lang="ts">
  /**
   * @surface paper
   * @composes text-signs
   * @variants the line at a field; short: beside other controls
   * @constraint takes one line, and its examples lie over the page: they take no room from the text
   */
  // A field for text is plain, so it says which signs make a heading, a list or a link.
  import { untrack } from "svelte";
  import { nextModalityId, registerFloater } from "./modality.svelte";
  import { TEXT_SIGNS } from "./text-signs.js";
  let { short = false }: { short?: boolean } = $props();
  const uid = $props.id();
  let open = $state(false);
  let examples = $state<HTMLElement | null>(null);
  // Known to Studio as a menu is, so the Back of a phone closes the examples and not what is under them.
  $effect(() => { if (open) return untrack(() => registerFloater({ id: nextModalityId(), close: () => examples?.hidePopover() })); });
  /** The author goes on in the text, or in a window that a key has opened: the examples must not lie over it. */
  let signs: HTMLElement;
  function onfocusin(e: FocusEvent) { if (open && !signs.contains(e.target as Node)) examples?.hidePopover(); }
</script>

<svelte:window {onfocusin} />

<!-- svelte-ignore a11y_no_static_element_interactions (the browser closes the examples at Esc, and the note behind them stays) -->
<div class="signs" bind:this={signs} onkeydown={(e) => { if (e.key === "Escape" && examples?.matches(":popover-open")) e.stopPropagation(); }}>
  <button type="button" popovertarget="{uid}-signs" aria-expanded={open} title="Signs that make a heading, a list or a link"><b>Format</b> <span aria-hidden="true"><code>## heading</code>{#if !short} <code>- list</code> <code>[link](…)</code>{/if}</span></button>
  <div bind:this={examples} popover id="{uid}-signs" role="dialog" aria-labelledby="{uid}-name" onbeforetoggle={(e) => (open = e.newState === "open")}>
    <p id="{uid}-name">Type these signs in the text. Visitors see the format.</p>
    <dl>{#each TEXT_SIGNS as { typed, makes } (typed)}<div><dt><code>{typed}</code></dt><dd>{makes}</dd></div>{/each}</dl>
    <button type="button" class="btn btn-ghost" popovertarget="{uid}-signs" popovertargetaction="hide">Close</button>
  </div>
</div>

<style>
  .signs { display: contents; }
  .signs > button { min-height: 28px; padding: 0; cursor: pointer; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; text-align: start; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--accent-2); background: none; border: none; }
  code { font-family: var(--font-mono); }
  b { font-weight: inherit; text-decoration: underline; text-underline-offset: 0.2em; }
  .signs > button span { margin-inline-start: var(--space-1); color: var(--ink-paper-secondary); }
  .signs > button code { font-size: 0.8rem; margin-inline-end: var(--space-2); }
  [popover] { box-sizing: border-box; width: min(26rem, calc(100vw - 2 * var(--space-4))); max-height: calc(100vh - 2 * var(--space-4)); overflow: auto; margin: auto; padding: var(--space-4); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-primary); background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-md); box-shadow: var(--shadow-lift-mid); }
  p { margin: 0 0 var(--space-3); }
  dl { margin: 0 0 var(--space-3); }
  dl div { display: grid; grid-template-columns: 10.5rem minmax(0, 1fr); gap: var(--space-3); padding: var(--space-1) 0; }
  dt { white-space: pre-wrap; }
  dd { margin: 0; }
  @media (pointer: coarse) { .signs > button { min-height: 44px; } }
</style>
