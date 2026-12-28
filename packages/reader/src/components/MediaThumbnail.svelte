<script lang="ts">
  // Object thumbnail for an exhibit's items and for All images — one designed plate per IMPORTABLE media type, so an
  // audio/video/map object reads as the thing it is instead of a broken image. Extends NoteMedia's
  // av-cover language (video poster + ▶, audio waveform + ♪) up to object scale and adds the one type
  // NoteMedia has no equivalent for: a MAP (geo object, an `xyz` AObject.tileSource). Image is the real
  // picture; the others are intentional motifs on warm paper, distinct from the HONEST "couldn't load"
  // error fallback an actual broken image gets. Type is read off the object in lib/media-thumb.ts:
  // xyz tileSource ⇒ map, else mediaType — a `dzi` tileSource is a baked pyramid of an ordinary IMAGE
  // (publish-time tiling stamps it on photos), so it stays on the image path and shows its raster.
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import { thumbnailCandidates, type MediaType, type ThumbnailSource } from "@render/core";
  import { thumbKind } from "../lib/media-thumb.js";
  import { useReader } from "../reader.svelte.js";

  let { object, width = 480 }: {
    object: ThumbnailSource & { mediaType?: MediaType };
    /** Width to ask an image service for. A baked thumbnail has one size and ignores it. */
    width?: number;
  } = $props();

  const reader = useReader();
  const kind = $derived(thumbKind(object));
  // The ordered candidate chain (thumbnail-mitigations gap 2): a remote/IIIF derive can 404 (level-0
  // hosts, misclassified extensionless URLs), so each onerror steps to the next candidate; only past
  // the end does the plate show the honest "couldn't load" card. Zero extra requests when the first
  // candidate renders.
  const candidates = $derived(thumbnailCandidates(object, width).filter((url) => reader.resources.allows(url)));

  // Deterministic waveform bar heights (NoteMedia's av-cover motif, widened for the bigger plate) — a
  // drawn sound signature, not a real decode.
  const bars = Array.from({ length: 17 }, (_, b) => 22 + ((b * 53) % 72));

  // Both start again when the object changes: a library that is read again gives each picture a new address.
  let attempt = $derived.by(() => (void candidates, 0)); // image: index into the candidate chain; past the end ⇒ the honest fallback
  let posterFailed = $derived.by(() => (void candidates, false));
</script>

<div class="thumb {kind}">
  {#if kind === "image"}
    {#if attempt >= candidates.length}
      <span class="broken">Couldn’t load this image</span>
    {:else}
      <img class="picture" src={candidates[attempt]} alt="" loading="lazy" decoding="async" onerror={() => (attempt += 1)} />
    {/if}
  {:else if kind === "video"}
    <!-- The baked poster, or a drawn frame of film. Never the recording: `preload="metadata"` was measured
         pulling 1648 KB of a 1 MB file for each card, and without a preload a <video> is an empty box. -->
    {#if object.thumbnail && !posterFailed && reader.resources.allows(object.thumbnail)}
      <img class="picture" src={object.thumbnail} alt="" loading="lazy" decoding="async" onerror={() => (posterFailed = true)} />
    {:else}
      <svg class="film" viewBox="0 0 48 36" aria-hidden="true">
        <path fill-rule="evenodd" d="M3 0h42a3 3 0 0 1 3 3v30a3 3 0 0 1-3 3H3a3 3 0 0 1-3-3V3a3 3 0 0 1 3-3zM4 4v4h4V4zm0 8v4h4v-4zm0 8v4h4v-4zm0 8v4h4v-4zM40 4v4h4V4zm0 8v4h4v-4zm0 8v4h4v-4zm0 8v4h4v-4zM19 10v16l13-8z" />
      </svg>
    {/if}
    <span class="badge"><span class="glyph" aria-hidden="true"><Icon of={icon.play} /></span>Video</span>
  {:else if kind === "sound"}
    <span class="wave" aria-hidden="true">{#each bars as h}<span style={`height:${h}%`}></span>{/each}</span>
    <span class="badge"><span class="glyph" aria-hidden="true"><Icon of={icon.music} /></span>Audio</span>
  {:else}
    <!-- map: a faint graticule (coordinate grid) with a located pin — "a place", on warm paper. -->
    <span class="graticule" aria-hidden="true"></span>
    <svg class="pin" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2.5c-3.6 0-6.5 2.8-6.5 6.4 0 4.6 6.5 12.6 6.5 12.6s6.5-8 6.5-12.6c0-3.6-2.9-6.4-6.5-6.4z" />
      <circle cx="12" cy="9" r="2.7" />
    </svg>
    <span class="badge"><span class="glyph" aria-hidden="true"><Icon of={icon.mapPin} /></span>Map</span>
  {/if}
</div>

<style>
  /* The plate fills the card's image area; a quiet fill is the ground every motif sits on. */
  .thumb {
    position: relative; width: 100%; aspect-ratio: 4 / 3;
    display: flex; align-items: center; justify-content: center; overflow: hidden; border-radius: var(--radius);
    background: var(--surface-canvas-overlay); color: var(--ink-canvas-secondary);
  }
  /* A picture has its own edge, and stands on its name. */
  .thumb:has(.picture) { background: none; }
  /* The work rests WHOLE (contain) — don't crop a portrait or a wide landscape (matches the prior grid). */
  .picture { width: 100%; height: 100%; object-fit: contain; object-position: left bottom; display: block; }
  /* Honest error (a real file failed) — quiet, distinct from the intentional type motifs below. */
  .broken { font-family: var(--font-ui); font-size: var(--text-ui-sm); font-style: italic; color: var(--ink-canvas-muted); padding: var(--space-4); text-align: center; }

  /* Audio — a soft warm-line waveform (the av-cover motif), centred on the cream. */
  .wave { display: flex; align-items: center; gap: 4px; height: 56%; }
  .wave span { width: 4px; border-radius: var(--radius-sm); background: var(--accent-3); display: block; }

  /* Film — one frame of it, for a recording without a poster. */
  .film { width: 34%; max-width: 88px; height: auto; fill: var(--accent-3); }

  /* Map — a faint coordinate graticule + a single located pin. The grid reads "a place with coordinates",
     the pin reads "here"; both quiet, the curator's-study map drawer, not a loud icon. */
  .graticule {
    position: absolute; inset: 0;
    background-image:
      repeating-linear-gradient(0deg, transparent 0 19px, var(--border-canvas-emphasis) 19px 20px),
      repeating-linear-gradient(90deg, transparent 0 19px, var(--border-canvas-emphasis) 19px 20px);
    opacity: 0.6;
  }
  .pin { position: relative; width: 34%; max-width: 64px; height: auto; }
  .pin path { fill: var(--accent-3); }
  .pin circle { fill: var(--surface-canvas); }

  /* Type badge — a quiet warm-paper chip naming the kind, so the visitor knows what a plate is before
     opening it (wayfinding). Glyph + word: the NoteMedia glyph, plus a tracked-mono label at plate scale. */
  .badge {
    position: absolute; bottom: var(--space-2); right: var(--space-2);
    display: inline-flex; align-items: center; gap: 5px;
    padding: 3px var(--space-2); border-radius: var(--radius-sm);
    font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500;
    background: var(--surface-canvas-raised); color: var(--ink-canvas-secondary);
    /* KEPT (Archie-1244): this badge is absolutely positioned OVER image pixels it cannot
       predict, so its solid fill can coincide with the photo's own tones. Same category as
       App.svelte's sticky .rail-pos and ExhibitOverview's .selection-tray — the lift survives
       where a surface sits over content it does not control, not merely because it is a card. */
    box-shadow: var(--shadow-lift-low);
  }
  .badge .glyph { font-size: 0.85rem; color: var(--accent-3); }
</style>
