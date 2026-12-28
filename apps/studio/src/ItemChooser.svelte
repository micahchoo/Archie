<script lang="ts">
  import CloseMatches from "@render/svelte/CloseMatches.svelte";
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface {dialog}
 * @composes {GalleryThumb, modality helper}
 * @variants {all items; filtered by title; no match}
 * @constraint {single-scrim invariant; one press chooses, so there is no confirm button}
 */
  import { onMount } from "svelte";
  import { foldForSearch, searchIn } from "@render/core";
  import type { ObjectMeta } from "./store.js";
  import GalleryThumb from "./GalleryThumb.svelte";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";

  let { slug, title, objects, currentId, use, onpick, onclose }: {
    slug: string;
    title: string;
    objects: ReadonlyArray<ObjectMeta>;
    /** The item that is shown now. It is marked, and the list starts there. */
    currentId: string;
    /** Item id → the sections that show it already, in words. */
    use: ReadonlyMap<string, string>;
    onpick: (objectId: string) => void;
    onclose: () => void;
  } = $props();

  let query = $state("");
  const names = $derived(objects.map((o) => foldForSearch(o.label)));
  const search = $derived(searchIn(names, query));
  const matches = $derived(objects.filter((_, i) => search.finds(names[i]!)));
  let field = $state<HTMLInputElement | null>(null);
  let list = $state<HTMLUListElement | null>(null);
  onMount(() => {
    const current = list?.querySelector<HTMLElement>("[aria-current]");
    current?.scrollIntoView({ block: "center" });
    (field ?? current)?.focus({ preventScroll: true });
  });
</script>

<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div class="canvas-dialog chooser" class:many={objects.length > 12} role="dialog" aria-modal="true" aria-label={title} tabindex="-1"
  use:scrimmed={{ onClose: onclose }} onkeydown={trapFocus}>
  <div class="head">
    <h2>{title}</h2>
    <button type="button" class="close-x" onclick={onclose} aria-label="Close"><Icon of={icon.close} /></button>
  </div>
  {#if objects.length > 12}
    <input class="find" type="search" bind:this={field} bind:value={query} placeholder="Search titles" aria-label="Search titles"
      onkeydown={(e) => { if (e.key === "Enter" && matches.length === 1) { e.preventDefault(); onpick(matches[0]!.id); } }} />
  {/if}
  <CloseMatches {search} {query} />
  <ul class="items" bind:this={list}>
    {#each matches as o (o.id)}
      <li>
        <button type="button" onclick={() => onpick(o.id)} aria-current={o.id === currentId ? "true" : undefined} title={o.label}>
          <GalleryThumb {slug} source={o.source} mediaType={o.mediaType} tileSource={o.tileSource} />
          <span class="name">{o.label}</span>
          <span class="use">{o.id === currentId ? "Shown now" : (use.get(o.id) ?? "")}</span>
        </button>
      </li>
    {/each}
  </ul>
  <p class="none" role="status">{matches.length === 0 ? `No title matches “${query.trim()}”.` : ""}</p>
</div>

<style>
  .chooser { --dialog-pad: var(--space-5); display: flex; flex-direction: column; gap: var(--space-3); width: min(52rem, calc(100vw - var(--space-6))); overflow: hidden; }
  .chooser.many { height: 44rem; } /* a search must not move the dialog */
  .find { box-sizing: border-box; width: 100%; padding: var(--space-2) var(--space-3); font-family: var(--font-ui); font-size: var(--text-note); color: var(--ink-canvas-primary); background: var(--surface-canvas); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); }
  .none:empty { position: absolute; } /* stays in the tree, so its text is announced, but takes no room */
  .items:empty { display: none; }
  .chooser > :global(.close-matches) { padding: 0; } /* the column has its own gaps, and none for an empty line */
  .chooser > :global(.close-matches:empty) { margin-bottom: calc(-1 * var(--space-3)); }
  .items { list-style: none; margin: 0 calc(-1 * var(--space-2)); padding: var(--space-1); min-height: 0; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(8.5rem, 1fr)); align-content: start; gap: var(--space-2); }
  .items button { box-sizing: border-box; width: 100%; height: 100%; display: flex; flex-direction: column; gap: 2px; padding: var(--space-2); text-align: left; cursor: pointer; background: none; border: none; border-radius: var(--radius-md); color: var(--ink-canvas-primary); transition: background 120ms ease; }
  .items button:hover { background: var(--surface-canvas-overlay); }
  .items button[aria-current] { background: var(--accent-muted); }
  .name { margin-top: var(--space-1); font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.3; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; }
  .use { font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-canvas-secondary); }
  .none { margin: 0; font-family: var(--font-ui); color: var(--ink-canvas-secondary); }
</style>
