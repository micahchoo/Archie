<script lang="ts">
  // The media items of the exhibit in one row, to choose which one to annotate. Navigation only: adding media
  // is in the "Exhibit" panel. The stepper stands outside the scrolling row, so it covers no picture and the way
  // back to the open item is always there. Collapsed, the row keeps small pictures and gives its height to the image.
  import { roveIndex } from "./roving.js";

  let { items, currentId, collapsed, thumbFor, countOf, onopen, onstep, oncollapse }: {
    items: readonly { id: string; label: string; source: string }[];
    currentId: string;
    collapsed: boolean;
    thumbFor: (item: { id: string; source: string }) => string;
    countOf: (id: string) => number;
    onopen: (id: string) => void;
    onstep: (dir: -1 | 1) => void;
    oncollapse: (collapsed: boolean) => void;
  } = $props();

  const at = $derived(items.findIndex((o) => o.id === currentId));
  const notes = (id: string) => { const n = countOf(id); return n === 0 ? "" : n === 1 ? "1 note" : `${n} notes`; };

  let row = $state<HTMLElement | null>(null);
  let rowWidth = $state(0);
  function showCurrent() {
    const tile = row?.querySelector(".obj.on")?.getBoundingClientRect();
    if (!row || !tile) return;
    // Not scrollIntoView: that scrolls the page too where the parts stack, away from the section at work.
    const box = row.getBoundingClientRect();
    row.scrollBy({ left: tile.left + tile.width / 2 - box.left - box.width / 2 });
  }
  // A narrative jump, [ and ], and a click in the overview all change the item without a click here.
  $effect(() => {
    void [currentId, collapsed, rowWidth];
    showCurrent();
  });

  // One tile is in the Tab order (docs/research/a11y-interactions.md §2). Arrows move the focus; Enter opens.
  let focusId = $state<string | null>(null);
  $effect(() => {
    focusId = at >= 0 ? currentId : (items[0]?.id ?? null);
  });
  function onkeydown(e: KeyboardEvent) {
    const next = roveIndex(items.findIndex((o) => o.id === focusId), items.length, e.key);
    if (next === null) return;
    e.preventDefault();
    focusId = items[next]!.id;
    row?.querySelector<HTMLElement>(`[data-obj-id="${CSS.escape(focusId)}"]`)?.focus();
  }
</script>

<div class="rail-region" class:collapsed>
  {#if items.length > 1}
    <div class="stepper" role="group" aria-label="Step through the items">
      <button type="button" class="step" disabled={at <= 0} onclick={() => onstep(-1)} aria-label="Previous item" title="Previous item ( [ )"><span aria-hidden="true">‹</span></button>
      <button type="button" class="pos" onclick={showCurrent} title="Show the open item in the filmstrip"><span aria-live="polite">{at + 1} of {items.length}</span></button>
      <button type="button" class="step" disabled={at >= items.length - 1} onclick={() => onstep(1)} aria-label="Next item" title="Next item ( ] )"><span aria-hidden="true">›</span></button>
    </div>
  {/if}
  <nav class="objects" aria-label="Exhibit objects" bind:this={row} bind:clientWidth={rowWidth}
    onwheel={(e) => { const el = e.currentTarget as HTMLElement; if (el.scrollWidth <= el.clientWidth || e.deltaY === 0) return; el.scrollBy({ left: e.deltaY, behavior: "instant" }); e.preventDefault(); }}>
    {#if items.length === 0}
      <span class="no-objects">No media yet — add one from the “Exhibit” panel.</span>
    {/if}
    {#each items as o (o.id)}
      <button type="button" class="obj" class:on={o.id === currentId} data-obj-id={o.id}
        onclick={() => onopen(o.id)}
        {onkeydown}
        onfocus={() => (focusId = o.id)}
        tabindex={o.id === focusId ? 0 : -1}
        aria-current={o.id === currentId ? "true" : undefined}
        title={o.label}>
        <span class="obj-thumb" style={`background-image:url(${thumbFor(o)})`}></span>
        <span class="obj-meta">
          <span class="obj-label">{o.label}</span>
          {#if notes(o.id)}<span class="obj-count">{notes(o.id)}</span>{/if}
        </span>
      </button>
    {/each}
  </nav>
  {#if items.length > 0}
    <button type="button" class="step rail-collapse" onclick={() => oncollapse(!collapsed)}
      aria-label={collapsed ? "Expand the object filmstrip" : "Collapse the object filmstrip"}
      title={collapsed ? "Expand the filmstrip" : "Collapse the filmstrip"}><span class="chev" aria-hidden="true">‹</span></button>
  {/if}
</div>

<style>
  .rail-region { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-1) var(--space-5); background: var(--surface-canvas-raised); border-bottom: 1px solid var(--border-canvas); }
  /* The same quiet arrows as the Viewer's stepper (CanvasStepper.svelte). */
  .stepper { flex: none; display: flex; align-items: center; }
  .step, .pos { min-width: 28px; min-height: 28px; padding: 0; background: none; border: none; border-radius: var(--radius-sm); cursor: pointer; color: var(--ink-canvas-secondary); transition: color 160ms ease; }
  .step { flex: none; font-size: 1.05rem; line-height: 1; }
  .step:hover:not(:disabled), .pos:hover { color: var(--accent-2); }
  .step:disabled { opacity: 0.32; cursor: default; }
  .step:focus-visible, .pos:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 1px; }
  .pos { font-family: var(--font-ui); font-size: var(--text-ui-sm); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .chev { display: inline-block; rotate: 90deg; transition: rotate 160ms ease; }
  .collapsed .chev { rotate: -90deg; }

  .objects { display: flex; gap: var(--space-1); flex: 1; min-width: 0; overflow-x: auto; scroll-behavior: smooth; scrollbar-width: thin; }
  .no-objects { font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
  /* Fixed sizes: a tile off the screen is not laid out, so only a known width puts a far item in the middle. */
  .obj {
    --tile-w: 10.5rem; --thumb-w: 72px; --thumb-h: 54px;
    display: flex; align-items: center; gap: var(--space-2); flex: none; box-sizing: border-box;
    width: var(--tile-w); height: calc(var(--thumb-h) + 2 * var(--space-1)); padding: var(--space-1);
    content-visibility: auto; contain-intrinsic-size: var(--tile-w) calc(var(--thumb-h) + 2 * var(--space-1));
    cursor: pointer; text-align: left; background: none; color: var(--ink-canvas-secondary);
    border: none; border-radius: var(--radius-sm); transition: background 160ms ease;
  }
  .obj:hover { background: var(--surface-canvas-overlay); }
  .obj.on { background: var(--accent-muted); box-shadow: inset 0 0 0 2px var(--accent); color: var(--ink-canvas-primary); }
  .obj:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
  .obj-thumb { flex: none; width: var(--thumb-w); height: var(--thumb-h); border-radius: var(--radius-sm); background-color: var(--surface-canvas); background-size: cover; background-position: center; }
  .obj-meta { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; font-family: var(--font-ui); font-size: var(--text-ui-md); line-height: 1.2; }
  .obj-label { overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  .obj-count { font-size: var(--text-ui-xs); color: var(--ink-canvas-secondary); white-space: nowrap; }
  .collapsed .obj { --tile-w: 32px; --thumb-w: 24px; --thumb-h: 24px; }
  .collapsed .obj-meta { display: none; }
  @media (prefers-reduced-motion: reduce) { .objects { scroll-behavior: auto; } .chev { transition: none; } }
</style>
