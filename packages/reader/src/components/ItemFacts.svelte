<script lang="ts">
  // What is known about the item, under its notes: the description, the credit, and the rest behind one line. The
  // exhibit's own credit and facts are on its About page, and not here under each item.
  import { metadataRows, type RightsFields } from "@render/core";
  import Credit from "./Credit.svelte";
  import LinkedText from "./LinkedText.svelte";
  import Facts from "./Facts.svelte";

  let { what, summary, rights, open = $bindable(false) }: {
    /** "image", "recording", "map": the word for the item. */
    what: string;
    summary?: string | undefined;
    rights?: RightsFields | undefined;
    open?: boolean;
  } = $props();
</script>

<section class="item-facts">
  {#if summary}<p class="summary" dir="auto"><LinkedText text={summary} /></p>{/if}
  <!-- Outside the fold: a credit is a IIIF requiredStatement, which must be displayed. -->
  <p class="credit-row"><Credit {rights} tone="paper" /></p>
  <Facts heading={`About this ${what}`} rows={metadataRows(rights)} bind:open />
</section>

<style>
  .item-facts { padding-top: var(--space-4); }
  p { margin: 0 0 var(--space-3); }
  .summary { white-space: pre-line; font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.55; color: var(--ink-paper-primary); }
</style>
