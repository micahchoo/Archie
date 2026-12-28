<script lang="ts">
  // Text that somebody else wrote, with each web address in it as a link. An address breaks where the
  // line ends, so that it stays in its panel.
  import { getContext } from "svelte";
  import { WEB_ADDRESS } from "@render/core";
  import { CITE_GALLERY, type GalleryRef } from "../cite-context.js";
  import { useReader } from "../reader.svelte.js";

  const ADDRESSES = new RegExp(`(${WEB_ADDRESS.source})`);

  let { text }: { text: string } = $props();
  const reader = useReader();
  const gallery = getContext<GalleryRef | undefined>(CITE_GALLERY);
  const slugs = $derived(new Set(gallery?.value?.exhibits.map((e) => e.slug)));
  // Every second part is an address.
  const parts = $derived(text.split(ADDRESSES));
</script>

{#each parts as part, i (i)}{#if i % 2}{@const place = reader.placeOf(part, slugs)}{#if place}<a class="address text-link" href={reader.address(place)}>{part}</a>{:else}<a class="address text-link" href={part} target="_blank" rel="noopener noreferrer">{part}</a>{/if}{:else}{part}{/if}{/each}

<style>
  .address { overflow-wrap: anywhere; }
</style>
