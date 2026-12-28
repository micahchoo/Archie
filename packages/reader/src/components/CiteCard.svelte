<script lang="ts">
  import { getContext } from "svelte";
  import { useReader } from "../reader.svelte.js";
  import { citedItem } from "../cite-cards.js";
  import { CITE_EXHIBIT, CITE_GALLERY, type GalleryRef, type OpenExhibit } from "../cite-context.js";
  import MediaThumbnail from "./MediaThumbnail.svelte";
  const { address, library: { publishedAssetUrl } } = useReader();
  // A typed cite preview for the non-exhibit ladder rungs (object / section / note / region) — ADR-0018 Phase 4.
  // Sibling to ExhibitCiteCard (which keeps the exhibit cover card). Links via the slug-qualified hash
  // router so a click routes in-app (ViewerShell follows it): object → #/<slug>/o/<id>,
  // section → #/<slug>/s/<id>, note → #/<slug>/a/<id>, region → #/<slug>/a/<id>?xywh=…. Carries the load-bearing `cite-card` class
  // so it opts OUT of the prose ¶ link-scent (the readers' :not(.cite-card) selectors) like ExhibitCiteCard.
  // Its picture is the one of the item it leads to, and it has none where that is not known (citedItem).
  import { routeToHash, type ClassifiedCite, type ExhibitsJson } from "@render/core";

  let { cite, label, entry }: {
    cite: ClassifiedCite;
    label: string;
    entry?: ExhibitsJson["exhibits"][number];
  } = $props();

  const href = $derived(address(routeToHash({ ...cite, view: "exhibit", slug: cite.slug ?? "" })));
  const kindLabel = $derived(cite.kind === "object" ? "Item" : cite.kind === "section" ? "Section" : cite.kind === "region" ? "Detail" : "Note");
  const gallery = getContext<GalleryRef | undefined>(CITE_GALLERY), open = getContext<OpenExhibit | undefined>(CITE_EXHIBIT);
  const item = $derived(citedItem(cite, gallery?.images?.images ?? [], open));
  const picture = $derived(publishedAssetUrl(item?.thumbnail) ?? "");
</script>

<a class="cite-card cite-card--{cite.kind}" {href} title={`Open ${label}`}>
  {#if item}<span class="cc-cover" aria-hidden="true"><MediaThumbnail object={{ ...item, thumbnail: picture, source: picture }} width={240} /></span>{/if}
  <span class="cc-body">
    <span class="cc-title">{label}</span>
    <span class="cc-from">{kindLabel} in {entry?.title ?? cite.slug}</span>
  </span>
</a>

<style>
  /* Mirrors ExhibitCiteCard's mini-card idiom (warm-paper raised card, cover left / text right). */
  .cite-card {
    display: flex; gap: var(--space-4); align-items: center; text-decoration: none;
    margin: var(--space-3) 0; padding: var(--space-3);
    background: var(--surface-canvas-raised); color: var(--ink-paper-primary);
    border-radius: var(--radius-md);
    transition: background 160ms ease;
  }
  .cite-card:hover { background: var(--surface-canvas-overlay); }
  .cc-cover { flex: none; width: 84px; }
  .cc-cover :global(.picture) { object-fit: cover; object-position: center; }
  .cc-cover :global(.badge) { display: none; } /* it would cover half of so small a picture */
  .cc-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .cc-title { font-family: var(--font-ui); font-size: var(--text-note); font-weight: 600; line-height: 1.3; color: var(--ink-paper-primary); }
  .cc-from { font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-paper-secondary); }
</style>
