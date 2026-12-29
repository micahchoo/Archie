<script lang="ts">
  // On paper, over the words of a section: its picture, and the name of its item. Nobody sees it on the screen, and nobody
  // who does not print loads a picture for it: an image that is `lazy` and not shown waits. Chromium and Firefox ask for
  // such images when they print, and wait for them, Chromium for two seconds. Safari does not ask (WebKit bug 224547), so
  // `printing` does.
  // A picture that did not come takes no room: the height is that of the images, and not of a frame.
  import { formatClock, parseMediaFragment, placeIn, type AObject } from "@render/core";
  import { useReader } from "../reader.svelte.js";
  import { storyPicture, type Placed } from "../story-picture.js";
  let { slug, object, start, printing }: { slug: string; object: AObject; start: string | null | undefined; printing: boolean } = $props();
  const reader = useReader();
  const picture = $derived(storyPicture(object, start, reader.thumbWidths.width(slug), (url) => reader.resources.allows(url)));
  const at = $derived(parseMediaFragment(start ?? "").time?.start);
  const kind = $derived(object.mediaType === "sound" ? "Audio" : object.mediaType === "video" ? "Video" : object.tileSource?.kind === "xyz" ? "Map" : "");
  const name = $derived([kind, object.label, at === undefined ? "" : formatClock(at)].filter(Boolean).join(" · "));

  /** The place in the frame, as margins: they count from its width, so the height of the image makes the height of the frame. */
  function cut({ x, y, w, h }: Placed["at"], shape: number): string {
    const pc = (n: number) => `${Math.round(n * 1e4) / 100}%`;
    return `width:${pc(w)};margin:${pc(y / shape)} 0 ${pc((1 - y - h) / shape)} ${pc(x)}`;
  }
</script>

<figure>
  {#if picture}
    {@const { shape, small, sharp } = picture}
    <div style:--shape={shape}>
      {#each small ? [small, ...sharp] : sharp as { url, at } (url)}
        {@const tile = at.w < 1 || at.h < 1}
        <img src={url} alt="" loading={printing ? "eager" : "lazy"} decoding="sync" class:tile style={tile ? placeIn(at) : shape ? cut(at, shape) : undefined} />
      {/each}
    </div>
  {/if}
  <figcaption dir="auto">{name}</figcaption>
</figure>

<style>
  figure { display: none; }
  @media print {
    figure { display: block; margin: var(--space-2) 0; break-inside: avoid; }
    div { position: relative; display: grid; width: min(100%, 95mm * var(--shape, 100)); overflow: hidden; }
    img { grid-area: 1 / 1; align-self: start; height: auto; max-width: none; }
    img:not([style]) { max-width: 100%; max-height: 95mm; }
    .tile { position: absolute; }
    figcaption { font-family: var(--font-ui); font-size: var(--text-ui-sm); }
  }
</style>
