<script lang="ts">
  // The exhibit's items in a column beside the open one, where there is room: to see what is near, and to go to any of
  // them. The host decides what a click does.
  import MediaThumbnail from "./MediaThumbnail.svelte";
  import type { AObject } from "@render/core";
  import { inPlace } from "../lib/in-place.js";
  import { shortNames } from "@render/core/short-names";

  let { objects, currentId, thumbWidth, waiting = false, hrefOf, onjump }: {
    objects: readonly AObject[];
    currentId: string | null;
    /** Width to ask an image service for. The host picks it, because it knows what is already cached. */
    thumbWidth: number;
    /** Hold every thumbnail back and draw an empty plate of the same size in its place. */
    waiting?: boolean;
    hrefOf: (id: string) => string;
    onjump: (id: string) => void;
  } = $props();

  const short = $derived(shortNames(objects.map((o) => o.label)));

  // V27 — the strip was N consecutive tab stops (measured: twelve), so a keyboard reader crossing an
  // exhibit had to Tab through every thumbnail to reach whatever follows. This repo already RATIFIED the
  // answer for this exact component: roving tabindex (docs/research/a11y-interactions.md, adopted in
  // Studio as Archie-f260). One frame is in the page tab sequence; arrows move between frames.
  //
  // The rove cursor follows the CURRENT object when there is one, so tabbing in lands on where the reader
  // actually is rather than always at the first frame.
  let roveId = $state<string | null>(null);
  const roveIndex = $derived.by(() => {
    const byRove = roveId ? objects.findIndex((o) => o.id === roveId) : -1;
    if (byRove >= 0) return byRove;
    const byCurrent = objects.findIndex((o) => o.id === currentId);
    return byCurrent >= 0 ? byCurrent : 0;
  });

  let frameEls: HTMLElement[] = [];
  let strip = $state<HTMLElement>();
  // The column opens at the item on screen and follows it. Not `scrollIntoView`, which also scrolls a page
  // that shows the Viewer in a frame.
  $effect(() => {
    const frame = strip && frameEls[objects.findIndex((o) => o.id === currentId)];
    if (!frame) return;
    const row = strip!.getBoundingClientRect(), box = frame.getBoundingClientRect();
    if (box.top - box.height >= row.top && box.bottom + box.height <= row.bottom) return; // its neighbours are in view too
    strip!.scrollTop += (box.top + box.bottom - row.top - row.bottom) / 2;
  });
  function focusFrame(i: number) {
    const clamped = Math.max(0, Math.min(objects.length - 1, i));
    roveId = objects[clamped]?.id ?? null;
    frameEls[clamped]?.focus();
  }
  function onFrameKey(e: KeyboardEvent, i: number) {
    // Left and Right step the open item itself (ExhibitView), so they are left alone here.
    const go = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: objects.length - 1 }[e.key];
    if (go === undefined) return;
    e.preventDefault();
    focusFrame(go);
  }
</script>

<nav class="item-column" bind:this={strip} aria-label="All items"><ul>
  {#each objects as o, i (o.id)}
    {@const [start, end] = short(o.label)}
    <li>
      <!-- The position is in the name: the pages of a manuscript look and sound alike (V28). -->
      <a class="frame" href={hrefOf(o.id)} class:current={o.id === currentId}
        bind:this={frameEls[i]}
        tabindex={i === roveIndex ? 0 : -1}
        onkeydown={(e) => onFrameKey(e, i)}
        onfocus={() => (roveId = o.id)}
        onclick={inPlace(() => onjump(o.id))} title={o.label}
        aria-label={`${o.label} — item ${i + 1} of ${objects.length}`}
        aria-current={o.id === currentId ? "true" : undefined}>
        <span class="plate">{#if waiting}<span class="blank"></span>{:else}<MediaThumbnail object={o} width={thumbWidth} />{/if}</span>
        <span class="name" dir="auto"><span class="start">{start}</span>{#if end}<span class="end">{end}</span>{/if}</span>
      </a>
    </li>
  {/each}
</ul></nav>

<style>
  .item-column { flex: none; width: 112px; box-sizing: border-box; margin: 0; padding: var(--space-2); overflow-y: auto; scrollbar-width: thin; background: var(--surface-canvas); border-right: 1px solid var(--border-canvas); }
  ul { margin: 0; padding: 0; list-style: none; }
  li { content-visibility: auto; contain-intrinsic-size: auto 96px; }
  .frame { display: block; padding: 4px; text-decoration: none; font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-canvas-secondary); }
  .plate { display: block; overflow: hidden; }
  /* The box and ground of MediaThumbnail's `.thumb`, so nothing moves when the thumbnail comes. */
  .blank { display: block; width: 100%; aspect-ratio: 4 / 3; background: var(--surface-canvas-overlay); }
  .name { display: flex; margin-top: 2px; white-space: pre; }
  .start { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .end { flex: none; }
  .frame:hover { color: var(--ink-canvas-primary); }
  .frame.current { color: var(--ink-canvas-primary); font-weight: 600; }
  .frame.current .plate { outline: 2px solid var(--accent); outline-offset: 1px; }
  .frame:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
  @media print { .item-column { display: none; } }
</style>
