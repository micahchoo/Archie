<script lang="ts">
  // What is known about the item, under its notes: the description, the credit, and the rest behind one line.
  import { metadataRows, type RightsFields } from "@render/core";
  import Credit from "./Credit.svelte";
  import Facts from "./Facts.svelte";

  let { what, summary, rights, exhibitRights, open = $bindable(false) }: {
    /** "image", "recording", "map": the word for the item. */
    what: string;
    summary?: string | undefined;
    rights?: RightsFields | undefined;
    exhibitRights?: RightsFields | undefined;
    open?: boolean;
  } = $props();
  const own = $derived(metadataRows(rights));
</script>

<section class="item-facts">
  {#if summary}<p class="summary" dir="auto">{summary}</p>{/if}
  <!-- Outside the fold: a credit is a IIIF requiredStatement, which must be displayed. -->
  <p class="credit-row"><Credit {rights} {exhibitRights} objectLevelLabel={`This ${what}`} tone="paper" /></p>
  <Facts heading={own.length > 0 ? `About this ${what}` : "About this exhibit"} groups={[{ name: `This ${what}`, rows: own }, { name: "Exhibit", rows: metadataRows(exhibitRights) }]} bind:open />
</section>

<style>
  .item-facts { padding-top: var(--space-4); }
  p { margin: 0 0 var(--space-3); }
  .summary { font-family: var(--font-body); font-size: var(--text-note); line-height: 1.55; color: var(--ink-paper-primary); }
</style>
