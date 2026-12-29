<script lang="ts">
  // Text that somebody else wrote, with each web address in it as a link. An address breaks where the
  // line ends, so that it stays in its panel. A museum can give a value with HTML: then its words and its links.
  import { getContext } from "svelte";
  import { valueParts, WEB_ADDRESS } from "@render/core";
  import { CITE_GALLERY, type GalleryRef } from "../cite-context.js";
  import { useReader } from "../reader.svelte.js";

  const ADDRESSES = new RegExp(`(${WEB_ADDRESS.source})`);

  let { text }: { text: string } = $props();
  const reader = useReader();
  const gallery = getContext<GalleryRef | undefined>(CITE_GALLERY);
  const slugs = $derived(new Set(gallery?.value?.exhibits.map((e) => e.slug)));
  const parts = $derived(valueParts(text).flatMap(({ text, href }) => (href ? [{ text, href }]
    : text.split(ADDRESSES).map((part, i) => ({ text: part, href: i % 2 ? part : undefined })))));
</script>

{#each parts as part, i (i)}{#if part.href}{@const place = reader.placeOf(part.href, slugs)}<a class="address text-link" href={place ? reader.address(place) : part.href} target={place ? undefined : "_blank"} rel={place ? undefined : "noopener noreferrer"}>{part.text}</a>{:else}{part.text}{/if}{/each}

<style>
  .address { overflow-wrap: anywhere; }
</style>
