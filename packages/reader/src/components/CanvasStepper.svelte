<script module lang="ts">
  import type { NavUnit } from "../product-copy.js";

  export interface Steps {
    unit: NavUnit;
    index: number;
    total: number;
    /** What each arrow leads to. Undefined at an end, where the arrow is disabled. */
    prevLabel: string | undefined;
    nextLabel: string | undefined;
    onstep: (delta: -1 | 1) => void;
    /** Where each arrow leads, when that is a place of its own: the arrows are links then. */
    hrefOf?: (delta: -1 | 1) => string | undefined;
    /** The arrow that led here from a view that is gone. It takes the keyboard back. */
    held?: -1 | 1 | undefined;
  }
</script>

<script lang="ts">
  // Previous / position / next (Archie-01a6), for items, for the sections of a narrative and for notes. The noun is
  // data. The host decides whether there is anything to step.
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import { onMount } from "svelte";
  import { inPlace } from "../lib/in-place.js";
  import { navPosition, navRegionName, navStepName } from "../product-copy.js";

  let { unit, index, total, prevLabel, nextLabel, onstep, hrefOf, held }: Steps = $props();

  let nav = $state<HTMLElement>();
  onMount(() => { if (held) nav!.querySelectorAll<HTMLElement>(".cn-step")[held < 0 ? 0 : 1]!.focus({ preventScroll: true }); });

  // `aria-disabled`, not `disabled`: a button that turns itself off loses the focus, and then the keyboard
  // has no place on the page and Escape reaches nobody. A link without an address keeps it by its `tabindex`.
  const atEnd = (delta: -1 | 1) => (delta < 0 ? prevLabel : nextLabel) === undefined;
  const step = (delta: -1 | 1) => { if (!atEnd(delta)) onstep(delta); };
</script>

{#snippet arrow(delta: -1 | 1)}
  {@const name = navStepName(unit, delta < 0 ? "prev" : "next", delta < 0 ? prevLabel : nextLabel)}
  {@const of = delta < 0 ? icon.chevronLeft : icon.chevronRight}
  {#if hrefOf}
    <a class="cn-step" role={atEnd(delta) ? "link" : undefined} tabindex="0" href={hrefOf(delta)} aria-disabled={atEnd(delta)} aria-label={name} title={name} onclick={inPlace(() => step(delta))}><Icon {of} /></a>
  {:else}
    <button type="button" class="cn-step" aria-disabled={atEnd(delta)} aria-label={name} title={name} onclick={() => step(delta)}><Icon {of} /></button>
  {/if}
{/snippet}
<nav class="canvas-nav" bind:this={nav} aria-label={navRegionName(unit)}>
  {@render arrow(-1)}
  <span class="cn-pos" data-widest={navPosition(total - 1, total, unit)}>{navPosition(index, total, unit)}</span>
  {@render arrow(1)}
</nav>

<style>
  .canvas-nav { flex: none; margin-left: auto; display: inline-flex; align-items: center; margin-right: calc(-1 * var(--space-2)); }
  .cn-step {
    display: inline-flex; align-items: center; justify-content: center;
    min-width: 28px; min-height: 28px; /* a real touch target, not a glyph's ink box (Fitts) */
    background: none; border: none; padding: 0; cursor: pointer;
    font-size: var(--text-note); line-height: 1; color: var(--ink-canvas-secondary);
    border-radius: var(--radius-sm); transition: color 160ms ease;
  }
  .cn-step:hover:not([aria-disabled="true"]) { color: var(--accent-2); }
  .cn-step[aria-disabled="true"] { opacity: 0.32; cursor: default; }
  .cn-step:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 1px; }
  .cn-pos {
    font-family: var(--font-ui); font-variant-numeric: tabular-nums;
    font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary);
    white-space: nowrap; text-align: center;
  }
  /* As wide as its last position, so that "9 of 12" and "10 of 12" leave the arrows where they are. */
  .cn-pos::before { content: attr(data-widest); display: block; height: 0; visibility: hidden; }
</style>
