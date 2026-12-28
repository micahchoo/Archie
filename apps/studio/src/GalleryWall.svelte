<script lang="ts">
/**
 * @surface gallery
 * @composes GalleryThumb
 * @variants populated, empty (with query, without query)
 * @constraint content-visibility: auto for virtualized off-screen tiles
 */
  // The all-images wall (SCALE-GALLERY Phase 3.2) — every Object across the Library on one virtualized
  // grid, the Studio twin of the Viewer Gallery wall (congruent shape, but Studio feeds OPFS thumbs, not
  // baked refs — and reads live, never the published index). Studio-LOCAL by design: a truly shared
  // component would force packages/ churn against the committed viewer wall; congruent shape > forced reuse
  // (spike-0004 §3). Clicking a tile opens that exhibit's editor at that object (onopenobject).
  import GalleryThumb from "./GalleryThumb.svelte";
  import type { GalleryImage } from "./gallery-data.js";

  let { images, query = "", onopenobject }: {
    images: ReadonlyArray<GalleryImage>;
    /** The active search text — only so the empty state reads correctly (filtered-empty vs no-media). */
    query?: string;
    /** Open the object in its exhibit's editor (App owns the cross-exhibit navigation). */
    onopenobject: (slug: string, objId: string) => void;
  } = $props();
</script>

{#if images.length === 0}
  <p class="wall-empty">{query.trim() ? "No images match your search." : "No images in this library yet."}</p>
{:else}
  <ul class="wall">
    <!-- Key by slug+id: legacy composed ids repeat their ordinal tail across exhibits, and pre-migration
         libraries still carry exhibit-local "o<n>" ids that collide outright (Archie-9ea8). -->
    {#each images as im (im.exhibitSlug + "/" + im.objectId)}
      <li>
        <button class="tile" data-exhibit={im.exhibitSlug} data-object={im.objectId} onclick={() => onopenobject(im.exhibitSlug, im.objectId)}
          title={`${im.title} — ${im.exhibitTitle}`}>
          <GalleryThumb slug={im.exhibitSlug} source={im.source} mediaType={im.mediaType} tileSource={im.tileSource} alt={im.title} />
          <span class="cap">
            <span class="t">{im.title}</span>
            <span class="ex">{im.exhibitTitle}</span>
          </span>
        </button>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .wall { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: var(--space-5); }
  /* PERF: skip layout/paint/decode of off-screen tiles at Library scale (the 50+-object surface). Pairs
     with GalleryThumb's IntersectionObserver mint — content-visibility bounds paint, the observer bounds
     the blob-URL minting. `auto` remembers each tile's real height so the scrollbar never jumps. */
  .wall > li { content-visibility: auto; contain-intrinsic-size: auto 240px; }
  @media (max-width: 600px) { .wall { grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: var(--space-4) var(--space-3); } }
  .tile {
    display: flex; flex-direction: column; gap: var(--space-2); width: 100%; padding: 2px; cursor: pointer; text-align: left;
    background: none; color: inherit; border: none; border-radius: var(--radius-sm);
  }
  .tile:hover .t { text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.18em; }
  .tile:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--accent); }
  .cap { display: flex; flex-direction: column; gap: 1px; }
  .cap .t { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.3; color: var(--ink-canvas-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cap .ex { font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .wall-empty { margin: var(--space-8) 0; font-family: var(--font-ui); font-size: var(--text-note); color: var(--ink-canvas-secondary); text-align: center; }
</style>
