<script lang="ts">
  // Text that somebody else wrote, with each web address in it as a link. An address breaks where the
  // line ends, so that it stays in its panel.
  import { getContext } from "svelte";
  import { CITE_GALLERY, type GalleryRef } from "../cite-context.js";
  import { useReader } from "../reader.svelte.js";

  let { text }: { text: string } = $props();
  const reader = useReader();
  const gallery = getContext<GalleryRef | undefined>(CITE_GALLERY);
  const slugs = $derived(new Set(gallery?.value?.exhibits.map((e) => e.slug)));
  // Every second part is an address. The mark that ends a sentence, or closes a bracket
  // that was open before it, is not part of it. A pair of brackets is: …/wiki/Mercury_(planet)
  const parts = $derived(text.split(/(https?:\/\/(?:\([^\s<>"()]*\)|[^\s<>"()])*(?:\([^\s<>"()]*\)|[^\s<>"().,;:!?\]]))/));
</script>

{#each parts as part, i (i)}{#if i % 2}{@const place = reader.placeOf(part, slugs)}{#if place}<a class="address text-link" href={reader.address(place)}>{part}</a>{:else}<a class="address text-link" href={part} target="_blank" rel="noopener noreferrer">{part}</a>{/if}{:else}{part}{/if}{/each}

<style>
  .address { overflow-wrap: anywhere; }
</style>
