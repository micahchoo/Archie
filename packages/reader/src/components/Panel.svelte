<script module lang="ts">
  import type { Steps } from "./CanvasStepper.svelte";

  /** A panel that the visitor has hidden, for the bar above the exhibit. */
  export interface HiddenPanel {
    /** What it is, for the words of the button that brings it back. */
    label: string;
    show: () => void;
    /** The way from item to item, or from section to section, which was in the panel. */
    readonly steps: Steps | null | undefined;
  }
</script>

<script lang="ts">
  // The one panel beside a picture, a recording or a narrative: what is written about it, then its facts. Stacked
  // (reader.svelte.ts) it stands below, at full width.
  import { tick, untrack, type Snippet } from "svelte";
  import ResizeDivider from "@render/svelte/ResizeDivider.svelte";
  import { loadAsideWidth, loadSessionCollapsed, saveAsideWidth, saveSessionCollapsed, scopedKey } from "../aside-persistence.js";
  import { useReader } from "../reader.svelte.js";

  let { slug, label, note, steps, el = $bindable(), hidden = $bindable(false), onhidden, children }: {
    slug: string;
    /** What the visitor hides or resizes, as the words after "Hide". */
    label: string;
    /** The open note. It is read here, so the panel comes back for it. */
    note: string | null;
    steps?: Steps | null | undefined;
    /** The scrolling element. */
    el?: HTMLElement | undefined;
    hidden?: boolean;
    /** Called when the panel is hidden, and with null when it is there. */
    onhidden?: ((panel: HiddenPanel | null) => void) | undefined;
    children: Snippet;
  } = $props();
  const reader = useReader();

  const WIDTH = "archie.panelWidth.v1";
  // svelte-ignore state_referenced_locally -- a mounted exhibit keeps its slug
  const key = scopedKey("archie.panelHidden.v1", reader.exhibitKey(slug));
  let width = $state<number | null>(loadAsideWidth(WIDTH));
  let collapsed = $state(loadSessionCollapsed(key));
  function setCollapsed(next: boolean) {
    collapsed = next;
    saveSessionCollapsed(key, next);
  }
  $effect.pre(() => { if (note !== null && untrack(() => collapsed)) setCollapsed(false); });
  // Stacked, there is no divider to bring it back, so a collapse chosen on a wide screen waits.
  $effect.pre(() => { hidden = collapsed && !reader.stacked; });
  /** The button that calls this goes away: the keyboard continues in the panel. */
  async function show() {
    setCollapsed(false);
    await tick();
    el?.focus({ preventScroll: true });
  }
  $effect(() => { const gone = hidden; untrack(() => onhidden?.(gone ? { label, show, get steps() { return steps; } } : null)); });
</script>

<!-- The divider belongs to the panel. The element around both has no box: they are laid out beside the picture. -->
<aside>
{#if !reader.stacked}
  <ResizeDivider side="right" {label} min={260} max={620} bind:width bind:collapsed
    oncommit={(s) => { saveAsideWidth(WIDTH, s.width); setCollapsed(s.collapsed); }} />
{/if}
<div class="panel" bind:this={el} tabindex="-1" class:collapsed={hidden} inert={hidden} style:--panel-w={width != null ? `${width}px` : null}>
  {@render children()}
</div>
</aside>

<style>
  aside { display: contents; }
  .panel {
    position: relative; flex: none; width: var(--panel-w, clamp(300px, 27cqw, 420px)); box-sizing: border-box; overflow: auto;
    padding: 0 var(--space-4) var(--space-5); --panel-head: 41px; --panel-inset: var(--space-4);
    background: var(--surface-paper); color: var(--ink-paper-primary); border-left: 1px solid var(--border-canvas);
    contain: paint; /* else Chromium, at an end between two pixels, keeps the wheel from the page while the picture moves */
  }
  @container reader (max-height: 480px) { .panel { padding-inline: var(--space-3); --panel-inset: var(--space-3); } }
  .panel:focus { outline: none; }
  /* `inert` takes it out of the tab order and away from a screen reader. The divider stays, to bring it back. */
  .panel.collapsed { width: 0; padding: 0; border-left: 0; overflow: hidden; }
</style>
