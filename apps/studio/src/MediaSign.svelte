<script lang="ts">
  // A sound has no picture, and a film may have none here. Its place says what it is, with the sign and the word of the visitor's page
  // (packages/reader: MediaThumbnail). Hidden from a screen reader: the button around it has the word in its name.
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import { mediaWord } from "./media-word.js";

  let { mediaType, onPicture = false }: {
    mediaType?: string | undefined;
    /** There is a picture under it: only the mark, in a corner, because words cannot be read on a picture. */
    onPicture?: boolean;
  } = $props();
  const word = $derived(mediaWord(mediaType));
</script>

{#if word && onPicture}<span class="on-picture" aria-hidden="true"><Icon of={mediaType === "video" ? icon.play : icon.music} /></span>
{:else if word}<span class="sign" aria-hidden="true"><span class="mark"><Icon of={mediaType === "video" ? icon.play : icon.music} /></span><span class="word">{word}</span></span>{/if}

<style>
  .sign { display: flex; flex-direction: column; align-items: center; gap: 2px; line-height: 1.1; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
  .mark { font-size: 1.75em; color: var(--accent-2); }
  .on-picture { position: absolute; inset: auto auto 6px 6px; display: flex; padding: 0.3em; font-size: 0.9rem; line-height: 1; color: #fff; background: rgb(0 0 0 / 0.65); border-radius: var(--radius-sm); }
</style>
