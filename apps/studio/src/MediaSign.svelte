<script lang="ts">
  // A recording has no picture. Its place says what it is, with the sign and the word of the visitor's page
  // (packages/reader: MediaThumbnail). Hidden from a screen reader: the button around it has the word in its name.
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import { mediaWord } from "./media-word.js";

  let { mediaType }: { mediaType?: string | undefined } = $props();
  const word = $derived(mediaWord(mediaType));
</script>

{#if word}<span class="sign" aria-hidden="true"><span class="mark"><Icon of={mediaType === "video" ? icon.play : icon.music} /></span><span class="word">{word}</span></span>{/if}

<style>
  .sign { display: flex; flex-direction: column; align-items: center; gap: 2px; line-height: 1.1; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
  .mark { font-size: 1.75em; color: var(--accent-2); }
</style>
