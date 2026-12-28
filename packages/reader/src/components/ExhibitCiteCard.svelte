<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import { useReader } from "../reader.svelte.js";
  const { address, library: { publishedAssetUrl } } = useReader();
  // A rich preview of a cited exhibit (the "mini version of the image/media/map" — dogfood feedback).
  // Cover + title + summary come from the gallery index (exhibits.json), already in memory — no fetch.
  // Links via the hash router (#/<slug>) so a click routes in-app (ViewerShell follows it).
  // Falls back to the cite's own label when the slug isn't in the gallery (cross-library / pre-load).
  import { cssImage, type ExhibitsJson } from "@render/core";

  let { slug, label, entry }: { slug: string; label: string; entry?: ExhibitsJson["exhibits"][number] } = $props();
  const title = $derived(entry?.title ?? label);
  const cover = $derived(publishedAssetUrl(entry?.cover));
  const desc = $derived(entry?.description);
</script>

<a class="cite-card" href={address({ view: "exhibit", slug })} title={`Open “${title}”`}>
  <span class="cc-cover" style:background-image={cover && cssImage(cover)} aria-hidden="true"></span>
  <span class="cc-body">
    <span class="cc-title">{title}</span>
    {#if desc}<span class="cc-desc">{desc}</span>{/if}
    <span class="cc-go">Open exhibit <Icon of={icon.arrowRight} /></span>
  </span>
</a>

<style>
  /* Raised warm-paper card, the Gallery card idiom shrunk to a horizontal mini form (cover left, text
     right). text-decoration:none + its own specificity override the prose link underline; the cite-card
     class also opts OUT of the prose ¶ link-scent (see the :not(.cite-card) selectors in the readers). */
  .cite-card {
    display: flex; gap: var(--space-4); align-items: stretch; text-decoration: none;
    margin: var(--space-3) 0; padding: var(--space-3);
    background: var(--surface-canvas-raised); color: var(--ink-paper-primary);
    border-radius: var(--radius-md);
    transition: background 160ms ease;
  }
  .cite-card:hover { background: var(--surface-canvas-overlay); }
  .cc-cover {
    flex: 0 0 auto; width: 84px; align-self: stretch; min-height: 60px;
    background-color: var(--surface-canvas); background-size: cover; background-position: center;
    border-radius: var(--radius-sm);
  }
  .cc-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .cc-title { font-family: var(--font-ui); font-size: var(--text-note); font-weight: 600; line-height: 1.3; color: var(--ink-paper-primary); }
  .cc-desc {
    font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.45; color: var(--ink-paper-secondary);
    overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical;
  }
  .cc-go { margin-top: auto; font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--accent-2); }
</style>
