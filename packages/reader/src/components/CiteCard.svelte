<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import { useReader } from "../reader.svelte.js";
  const { address, library: { publishedAssetUrl } } = useReader();
  // A typed cite preview for the non-exhibit ladder rungs (object / section / note / region) — ADR-0018 Phase 4.
  // Sibling to ExhibitCiteCard (which keeps the exhibit cover card). Links via the slug-qualified hash
  // router so a click routes in-app (ViewerShell follows it): object → #/<slug>/o/<id>,
  // section → #/<slug>/s/<id>, note → #/<slug>/a/<id>, region → #/<slug>/a/<id>?xywh=…. Carries the load-bearing `cite-card` class
  // so it opts OUT of the prose ¶ link-scent (the readers' :not(.cite-card) selectors) like ExhibitCiteCard.
  // A region cite shows only its kind badge.
  import { cssImage, routeToHash, type ClassifiedCite, type ExhibitsJson } from "@render/core";

  let { cite, label, entry }: {
    cite: ClassifiedCite;
    label: string;
    entry?: ExhibitsJson["exhibits"][number];
  } = $props();

  const href = $derived(address(routeToHash({ ...cite, view: "exhibit", slug: cite.slug ?? "" })));
  const kindLabel = $derived(cite.kind === "object" ? "Item" : cite.kind === "section" ? "Section" : cite.kind === "region" ? "Detail" : "Note");
  const go = $derived(cite.kind === "object" ? "Open item" : cite.kind === "section" ? "Open section" : cite.kind === "region" ? "Open detail" : "Open note");
  const img = $derived(cite.kind === "region" ? undefined : publishedAssetUrl(entry?.cover));
</script>

<a class="cite-card cite-card--{cite.kind}" {href} title={`Open ${label}`}>
  <span class="cc-cover" class:cc-crop={cite.kind === "region"} style:background-image={img && cssImage(img)} aria-hidden="true">
    <span class="cc-kind">{kindLabel}</span>
  </span>
  <span class="cc-body">
    <span class="cc-title">{label}</span>
    <span class="cc-from">in {entry?.title ?? cite.slug}</span>
    <span class="cc-go">{go} <Icon of={icon.arrowRight} /></span>
  </span>
</a>

<style>
  /* Mirrors ExhibitCiteCard's mini-card idiom (warm-paper raised card, cover left / text right). */
  .cite-card {
    display: flex; gap: var(--space-4); align-items: stretch; text-decoration: none;
    margin: var(--space-3) 0; padding: var(--space-3);
    background: var(--surface-canvas-raised); color: var(--ink-paper-primary);
    border-radius: var(--radius-md);
    transition: background 160ms ease;
  }
  .cite-card:hover { background: var(--surface-canvas-overlay); }
  .cc-cover {
    position: relative; flex: 0 0 auto; width: 84px; align-self: stretch; min-height: 60px;
    background-color: var(--surface-canvas); background-size: cover; background-position: center;
    border-radius: var(--radius-sm); display: flex; align-items: flex-end; justify-content: flex-start;
  }
  /* A region card's cover box is wider, and currently empty but for the badge. */
  .cc-crop { background-size: contain; background-repeat: no-repeat; width: 120px; }
  .cc-kind {
    font-family: var(--font-ui); font-size: var(--text-ui-xs); padding: 1px 5px; margin: 4px; border-radius: var(--radius-sm);
    background: var(--accent-2); color: var(--surface-canvas-raised);
  }
  .cc-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .cc-title { font-family: var(--font-ui); font-size: var(--text-note); font-weight: 600; line-height: 1.3; color: var(--ink-paper-primary); }
  .cc-from { font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-paper-secondary); }
  .cc-go { margin-top: auto; font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--accent-2); }
</style>
