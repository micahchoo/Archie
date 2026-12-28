<script lang="ts">
/**
 * @surface gallery
 * @composes GalleryThumb
 * @variants by exhibit, what a search found
 * @constraint content-visibility: auto for virtualized off-screen tiles
 */
  // The all-images wall (SCALE-GALLERY Phase 3.2) — every Object across the Library on one virtualized
  // grid, the Studio twin of the Viewer Gallery wall (congruent shape, but Studio feeds OPFS thumbs, not
  // baked refs — and reads live, never the published index). Studio-LOCAL by design: a truly shared
  // component would force packages/ churn against the committed viewer wall; congruent shape > forced reuse
  // (spike-0004 §3). Clicking a tile opens that exhibit's editor at that object (onopenobject).
  import GalleryThumb from "./GalleryThumb.svelte";
  import type { GalleryImage } from "./gallery-data.js";

  let { images, why, onopenobject }: {
    images: ReadonlyArray<GalleryImage>;
    /** What a search found, best first: where it found each, when the title does not say it. Without it the wall is to
     *  look around in, and each exhibit has its heading. */
    why?: ((image: GalleryImage) => string | null) | undefined;
    /** Open the object in its exhibit's editor (App owns the cross-exhibit navigation). */
    onopenobject: (slug: string, objId: string) => void;
  } = $props();

  // The images come in library order, so those of one exhibit stand together.
  const groups = $derived.by(() => {
    if (why) return [{ slug: "", title: "", images }];
    const out: { slug: string; title: string; images: GalleryImage[] }[] = [];
    for (const im of images) {
      if (out.at(-1)?.slug !== im.exhibitSlug) out.push({ slug: im.exhibitSlug, title: im.exhibitTitle, images: [] });
      out.at(-1)!.images.push(im);
    }
    return out;
  });
</script>

<div class="groups">
{#each groups as g (g.slug)}
  <section>
    {#if !why}<h2>{g.title} <span class="n">{g.images.length}</span></h2>{/if}
    <ul class="wall">
      <!-- Key by slug+id: legacy composed ids repeat their ordinal tail across exhibits, and pre-migration
           libraries still carry exhibit-local "o<n>" ids that collide outright (Archie-9ea8). -->
      {#each g.images as im (im.exhibitSlug + "/" + im.objectId)}
        {@const found = why?.(im)}
        <li>
          <button class="tile" data-exhibit={im.exhibitSlug} data-object={im.objectId} onclick={() => onopenobject(im.exhibitSlug, im.objectId)}
            title={`${im.title} — ${im.exhibitTitle}`}>
            <GalleryThumb slug={im.exhibitSlug} source={im.source} mediaType={im.mediaType} tileSource={im.tileSource} alt="" />
            <span class="cap">
              <span class="t" dir="auto">{#each im.title.split(/(?<=[_.-])/) as part}{part}<wbr />{/each}</span>
              {#if why}<span class="ex">{im.exhibitTitle}</span>{/if}
              {#if found}<span class="why">{found}</span>{/if}
            </span>
          </button>
        </li>
      {/each}
    </ul>
  </section>
{/each}
</div>

<style>
  .groups { display: flex; flex-direction: column; gap: var(--space-8); }
  h2 { margin: 0 0 var(--space-3); font-family: var(--font-ui); font-size: var(--text-note); font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; }
  .n { font-weight: 400; font-variant-numeric: tabular-nums; color: var(--ink-canvas-secondary); }
  .wall { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: var(--space-5); }
  /* PERF: skip layout/paint/decode of off-screen tiles at Library scale (the 50+-object surface). Pairs
     with GalleryThumb's IntersectionObserver mint — content-visibility bounds paint, the observer bounds
     the blob-URL minting. `auto` remembers each tile's real height so the scrollbar never jumps. */
  .wall > li { content-visibility: auto; contain-intrinsic-size: auto 240px; }
  @media (max-width: 600px) { .wall { grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: var(--space-4) var(--space-3); } }
  .tile {
    display: flex; flex-direction: column; gap: var(--space-2); width: 100%; padding: 0; cursor: pointer; text-align: left;
    background: none; color: inherit; border: none; border-radius: var(--radius-sm);
  }
  .tile:hover .t { text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.18em; }
  .tile:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  .cap { display: flex; flex-direction: column; gap: 1px; }
  .cap { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.3; }
  .cap > span { overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; }
  .cap .t { -webkit-line-clamp: 3; line-clamp: 3; } /* a file name says at its end which one it is, so it wraps */
  .cap .ex, .cap .why { color: var(--ink-canvas-secondary); }
</style>
