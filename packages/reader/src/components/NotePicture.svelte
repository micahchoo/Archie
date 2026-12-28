<script lang="ts">
  // The part of an item that a note is about, with its mark. Another kind of item, and a note about the whole of one,
  // shows the item's own plate.
  import { pictureOf, placeIn, thumbnailCandidates } from "@render/core";
  import { thumbKind } from "../lib/media-thumb.js";
  import type { NoteRow } from "../note-page.js";
  import { useReader } from "../reader.svelte.js";
  import MediaThumbnail from "./MediaThumbnail.svelte";

  let { row, width }: { row: NoteRow; width: number } = $props();

  const { resources } = useReader();
  const src = $derived(thumbKind(row.object) === "image" ? thumbnailCandidates(row.object, width).find((url) => resources.allows(url)) : undefined);
  const part = $derived(row.box && row.object.width && row.object.height && src ? pictureOf(row.box, row.object.width, row.object.height, 4 / 3) : null);
  let failed = $state(false); // the plate then tries the item's other pictures, or says what is wrong
</script>

<span class="note-picture" aria-hidden="true">
  {#if part && !failed}
    <img {src} alt="" loading="lazy" decoding="async" draggable="false" style={placeIn(part.image)} onerror={() => (failed = true)} />
    {#if part.mark}<span class="mark" style={placeIn(part.mark)}></span>{/if}
  {:else}<MediaThumbnail object={row.object} {width} />{/if}
</span>

<style>
  .note-picture { position: relative; display: block; width: 92px; aspect-ratio: 4 / 3; overflow: hidden; }
  .note-picture :global(.badge) { display: none; } /* the row names the item */
  .note-picture :global(.broken) { padding: 0; }
  img { position: absolute; max-width: none; }
  /* Dark in light, so that it is seen on any picture. */
  .mark { position: absolute; box-sizing: border-box; border: 1.5px solid #fff; outline: 1px solid rgba(0, 0, 0, 0.65); }
</style>
