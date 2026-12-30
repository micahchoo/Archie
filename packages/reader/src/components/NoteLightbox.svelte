<script lang="ts">
  // Note lightbox — a clicked note tile opens here: a modal carousel of
  // ALL the note's media (image / audio / video) with the note's text beside them. ← → / Esc navigate;
  // backdrop or × close. Audio/video play natively (consistent with MediaPlayer).
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import ProseCites from "./ProseCites.svelte";
  import Status from "@render/svelte/Status.svelte";
  import { dialog } from "../lib/dialog-a11y.js";
  import { whyNotLoaded, type NoteMediaItem } from "@render/core";
  import { useReader } from "../reader.svelte.js";
  import { notInFile } from "../status-copy.js";

  const reader = useReader();

  let {
    media = [],
    text = "",
    index = 0,
    onclose,
  }: {
    media: NoteMediaItem[];
    text?: string;
    index?: number;
    onclose: () => void;
  } = $props();

  // svelte-ignore state_referenced_locally -- initial-capture is the contract: `index` says where the
  // lightbox OPENS; prev/next own `i` from then on.
  let i = $state(index);
  let failed = $state<string | null>(null); // the address that did not load
  const many = $derived(media.length > 1);
  const cur = $derived(media[i]);
  function prev() { if (media.length) i = (i - 1 + media.length) % media.length; }
  function next() { if (media.length) i = (i + 1) % media.length; }
  // Arrow-stepping stays on the window (it's a carousel-wide accelerator); ESC + focus-trap + return-focus
  // are owned by the `use:dialog` action below (Q-5), so ESC is NOT bound here (no double-close).
  function onkey(e: KeyboardEvent) {
    if (e.key === "ArrowLeft") prev();
    else if (e.key === "ArrowRight") next();
  }
</script>

<svelte:window onkeydown={reader.keys(onkey)} />

<div class="lb-scrim" role="presentation" onclick={onclose}></div>
<!-- Dialog a11y (Q-5): `use:dialog` traps Tab inside the lightbox, focuses the close button on open,
     binds ESC, and returns focus to the trigger (the tile that opened it) on close. -->
<!-- The dialog names itself after what it is SHOWING when the author described it (V66) — "Note" alone
     told a screen-reader user nothing about which of the note's images they had just opened. -->
<div class="lb" role="dialog" aria-modal={reader.modal} aria-label={cur?.alt ? `Note: ${cur.alt}` : "Note"} use:dialog={{ onclose }}>
  <button class="lb-close" onclick={onclose} aria-label="Close"><Icon of={icon.close} /></button>

  {#if cur}
    <div class="lb-stage">
      {#if many}<button class="nav prev" onclick={prev} aria-label="Previous"><Icon of={icon.chevronLeft} /></button>{/if}

      {#if !reader.resources.allows(cur.url)}
        <p>{notInFile(cur.kind === "image" ? "image" : "recording")}</p>
      {:else if failed === cur.url}
        <div class="failed"><Status error text={whyNotLoaded(cur.kind === "image" ? "image" : "recording", cur.url, cur.kind === "image" ? "img-src" : "media-src") ?? `This ${cur.kind === "image" ? "image" : "recording"} couldn’t be loaded. The file may be missing, or the site that holds it may not answer.`} action={{ label: "Try again", run: () => (failed = null) }} /></div>
      {:else if cur.kind === "image"}
        <!-- The author's description, on the element it describes. alt="" here would assert "decorative",
             which is false for an image the author chose to embed and then wrote a caption for. -->
        <img src={cur.url} alt={cur.alt ?? ""} onerror={() => (failed = cur.url)} />
      {:else if cur.kind === "video"}
        <!-- svelte-ignore a11y_media_has_caption -->
        <video src={cur.url} controls autoplay onerror={() => (failed = cur.url)}></video>
      {:else}
        <div class="audio-stage">
          <span class="now">Audio</span>
          <audio src={cur.url} controls autoplay onerror={() => (failed = cur.url)}></audio>
        </div>
      {/if}

      {#if many}<button class="nav next" onclick={next} aria-label="Next"><Icon of={icon.chevronRight} /></button>{/if}
      {#if many}<span class="counter">{i + 1} / {media.length}</span>{/if}
    </div>
  {/if}

  {#if text}
    <div class="lb-text prose-body" dir="auto"><ProseCites {text} /></div>
  {/if}
</div>

<style>
  .lb-scrim { position: fixed; inset: 0; background: var(--scrim-dim); z-index: 60; }
  .lb {
    position: fixed; z-index: 61; top: 50%; left: 50%; transform: translate(-50%, -50%);
    display: flex; flex-direction: column; gap: var(--space-4);
    width: min(92cqw, 1100px); max-height: 92cqh; box-sizing: border-box; padding: var(--space-4);
  }
  .lb-close {
    /* A row of its own, on a plate of its own: seen on every ground, and never on the picture or a player. */
    flex: none; align-self: flex-end; display: flex; align-items: center; justify-content: center;
    width: 44px; height: 44px; padding: 0; border: none; border-radius: 50%; cursor: pointer;
    background: var(--surface-canvas-raised); color: var(--ink-canvas-primary); font-size: 1.5rem; line-height: 1;
  }
  .lb-close:hover { background: var(--surface-canvas-overlay); }
  .lb-close:focus-visible { outline: 2px solid var(--surface-canvas-raised); outline-offset: 3px; }

  .lb-stage { position: relative; display: flex; align-items: center; justify-content: center; min-height: 0; flex: 1; }
  .lb-stage img, .lb-stage video { max-width: 100%; max-height: calc(72cqh - 60px); object-fit: contain; border-radius: var(--radius-md); background: var(--surface-canvas-raised); box-shadow: var(--shadow-lift-mid); }

  .failed { width: min(40rem, 100%); border-radius: var(--radius-md); overflow: hidden; }

  .audio-stage { display: flex; flex-direction: column; align-items: center; gap: var(--space-4); width: min(40rem, 80cqw); }
  .audio-stage .now { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 600; color: var(--ink-canvas-secondary); opacity: 0.6; }
  .audio-stage audio { width: 100%; }

  .nav {
    position: absolute; top: 50%; transform: translateY(-50%); z-index: 62;
    width: 44px; height: 44px; border-radius: 50%; cursor: pointer;
    background: var(--surface-canvas-raised); color: var(--ink-canvas-secondary);
    border: 1px solid var(--border-canvas);
    font-family: var(--font-ui); font-size: 1.5rem; line-height: 1;
    box-shadow: var(--shadow-lift-low);
    transition: color 160ms ease, box-shadow 160ms ease;
  }
  .nav:hover { color: var(--ink-canvas-primary); box-shadow: var(--shadow-lift-mid); }
  .nav.prev { left: var(--space-3); }
  .nav.next { right: var(--space-3); }
  .counter {
    position: absolute; bottom: var(--space-3); left: 50%; transform: translateX(-50%);
    font-family: var(--font-ui); font-variant-numeric: tabular-nums; font-size: var(--text-ui-xs);
    color: var(--ink-canvas-secondary); 
    background: var(--surface-canvas-raised); padding: 3px 12px; border-radius: var(--radius-sm);
    box-shadow: var(--shadow-lift-low);
  }

  .lb-text {
    flex-shrink: 0; max-height: 24cqh; overflow: auto;
    font-family: var(--font-reading); font-size: var(--text-note); line-height: 1.65; color: var(--ink-canvas-primary);
    background: var(--surface-canvas-raised); border-left: 3px solid var(--accent);
    border-radius: var(--radius-md); box-shadow: var(--shadow-lift-low); padding: var(--space-3) var(--space-4);
  }
  .lb-text :global(strong) { font-weight: 700; }
</style>
