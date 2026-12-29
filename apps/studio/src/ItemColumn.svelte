<script lang="ts">
  // The exhibit's items in a column beside the open one, in the place and with the words of the visitor's page: to see
  // what is near, and to go to any of them. Here it also takes new ones.
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import MediaSign from "./MediaSign.svelte";
  import { isAsset } from "./asset-store.js";
  import { shortNames } from "@render/core/short-names";
  import { roveIndex } from "./roving.js";

  let { items, currentId, thumbFor, countOf, onopen, onadd }: {
    items: readonly { id: string; label: string; source: string; mediaType?: string }[];
    currentId: string;
    thumbFor: (item: { id: string; source: string }) => string;
    countOf: (id: string) => number;
    onopen: (id: string) => void;
    onadd: () => void;
  } = $props();

  const short = $derived(shortNames(items.map((o) => o.label)));
  /** A film that is stored here has a picture. One on another site has only its own address, and a sound has none. */
  const pictureOf = (o: (typeof items)[number]) => (!o.mediaType || o.mediaType === "image" || (o.mediaType === "video" && isAsset(o.source)) ? thumbFor(o) : "");
  const notes = (id: string) => { const n = countOf(id); return n === 0 ? "" : n === 1 ? "1 note" : `${n} notes`; };

  let list = $state<HTMLElement | null>(null);
  // The column follows the open item. Not `scrollIntoView`, which can scroll the page too.
  $effect(() => {
    const open = list?.querySelector(`[data-obj-id="${CSS.escape(currentId)}"]`);
    if (!list || !open) return;
    const column = list.getBoundingClientRect(), box = open.getBoundingClientRect();
    if (box.top - box.height >= column.top && box.bottom + box.height <= column.bottom) return; // its neighbours are in view too
    list.scrollTop += (box.top + box.bottom - column.top - column.bottom) / 2;
  });

  // One item is in the Tab order (docs/research/a11y-interactions.md §2). Arrows move the focus; Enter opens.
  let focusId = $state<string | null>(null);
  $effect(() => { focusId = items.some((o) => o.id === currentId) ? currentId : (items[0]?.id ?? null); });
  function onkeydown(e: KeyboardEvent) {
    const next = roveIndex(items.findIndex((o) => o.id === focusId), items.length, e.key);
    if (next === null) return;
    e.preventDefault();
    focusId = items[next]!.id;
    list?.querySelector<HTMLElement>(`[data-obj-id="${CSS.escape(focusId)}"]`)?.focus();
  }
</script>

<nav class="item-column" aria-label="All items">
  <ul bind:this={list}>
    {#each items as o, i (o.id)}
      {@const picture = pictureOf(o)}
      {@const [start, end] = short(o.label)}
      <li>
        <!-- The position is in the name: the pages of a manuscript look and sound alike. -->
        <button type="button" class="item" class:on={o.id === currentId} data-obj-id={o.id}
          onclick={() => onopen(o.id)} {onkeydown} onfocus={() => (focusId = o.id)}
          tabindex={o.id === focusId ? 0 : -1}
          aria-label={`${o.label} — item ${i + 1} of ${items.length}${notes(o.id) && `, ${notes(o.id)}`}`}
          aria-current={o.id === currentId ? "true" : undefined}
          title={o.label}>
          <span class="thumb" style={picture ? `background-image:url(${picture})` : undefined}><MediaSign mediaType={o.mediaType} onPicture={!!picture} /></span>
          <span class="name" dir="auto"><span class="start">{start}</span>{#if end}<span class="end">{end}</span>{/if}</span>
          {#if notes(o.id)}<span class="count">{notes(o.id)}</span>{/if}
        </button>
      </li>
    {/each}
  </ul>
  <button type="button" class="add" onclick={onadd}><Icon of={icon.plus} /> Add media</button>
</nav>

<style>
  .item-column { flex: none; width: 112px; box-sizing: border-box; display: flex; flex-direction: column; background: var(--surface-canvas); border-right: 1px solid var(--border-canvas); }
  ul { flex: 1; min-height: 0; margin: 0; padding: var(--space-2); list-style: none; overflow-y: auto; scrollbar-width: thin; }
  li { content-visibility: auto; contain-intrinsic-size: auto 104px; }
  .item { display: block; width: 100%; padding: 4px; border: none; background: none; cursor: pointer; text-align: left; font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.3; color: var(--ink-canvas-secondary); }
  .thumb { position: relative; display: flex; align-items: center; justify-content: center; aspect-ratio: 4 / 3; background: var(--surface-canvas-overlay) center / cover; }
  .name { display: flex; margin-top: 4px; white-space: pre; }
  .start { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .end { flex: none; }
  .count { font-size: var(--text-ui-xs); }
  .item:hover { color: var(--ink-canvas-primary); }
  .item.on { color: var(--ink-canvas-primary); font-weight: 600; }
  .item.on .thumb { outline: 2px solid var(--accent); outline-offset: 1px; }
  .item.on .count { font-weight: 400; }
  .item:focus-visible, .add:focus-visible { outline-offset: -2px; }
  .add { flex: none; min-height: 40px; padding: 0 var(--space-1); cursor: pointer; background: none; border: none; border-top: 1px solid var(--border-canvas); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
  .add:hover { color: var(--accent-2); }
</style>
