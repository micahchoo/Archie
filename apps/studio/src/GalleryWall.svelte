<script lang="ts">
/**
 * @surface gallery
 * @composes GalleryThumb
 * @variants by exhibit, what a search found; several being chosen
 * @constraint content-visibility: auto for virtualized off-screen tiles
 */
  // The all-images wall (SCALE-GALLERY Phase 3.2) — every Object across the Library on one virtualized
  // grid, the Studio twin of the Viewer Gallery wall (congruent shape, but Studio feeds OPFS thumbs, not
  // baked refs — and reads live, never the published index). Studio-LOCAL by design: a truly shared
  // component would force packages/ churn against the committed viewer wall; congruent shape > forced reuse
  // (spike-0004 §3). Clicking a tile opens that exhibit's editor at that object (onopenobject).
  import { untrack } from "svelte";
  import GalleryThumb from "./GalleryThumb.svelte";
  import type { GalleryImage } from "./gallery-data.js";
  import { IS_HIDDEN } from "./hidden-items.js";
  import { itemKey } from "./library-items.js";
  import type { ClickMods } from "./library-selection.js";

  let { images, why, onopenobject, chosen, onchoose }: {
    images: ReadonlyArray<GalleryImage>;
    /** What a search found, best first: where it found each, when the title does not say it. Without it the wall is to
     *  look around in, and each exhibit has its heading. */
    why?: ((image: GalleryImage) => string | null) | undefined;
    /** Open the object in its exhibit's editor (App owns the cross-exhibit navigation). */
    onopenobject: (slug: string, objId: string) => void;
    /** While several are chosen: these are, by itemKey, and a press on a picture chooses it. */
    chosen?: ReadonlySet<string> | undefined;
    /** Without `chosen`, a press with Ctrl or Shift begins it. Not given: these cannot be chosen. */
    onchoose?: ((key: string, mods: ClickMods) => void) | undefined;
  } = $props();

  // When many come back at once (a filter that is taken off), the first screens are drawn before the others: two thousand
  // tiles take about 100 ms, and until then the menu would look stuck. The first time all are drawn, because the way
  // back from an item looks for its tile.
  const FIRST = 240;
  let whole = $state.raw(untrack(() => images)); // the last list that was drawn to its end
  const drawn = $derived(images.length - whole.length > FIRST ? images.slice(0, FIRST) : images);
  $effect(() => {
    const now = images;
    if (drawn === now) { whole = now; return; }
    let after: ReturnType<typeof setTimeout>;
    const frame = requestAnimationFrame(() => { after = setTimeout(() => { whole = now; }); });
    return () => { cancelAnimationFrame(frame); clearTimeout(after); };
  });

  // The images come in library order, so those of one exhibit stand together.
  const groups = $derived.by(() => {
    if (why) return [{ slug: "", title: "", images: drawn }];
    const out: { slug: string; title: string; images: GalleryImage[] }[] = [];
    for (const im of drawn) {
      if (out.at(-1)?.slug !== im.exhibitSlug) out.push({ slug: im.exhibitSlug, title: im.exhibitTitle, images: [] });
      out.at(-1)!.images.push(im);
    }
    return out;
  });

  function press(im: GalleryImage, e: MouseEvent) {
    const mods = { meta: e.metaKey || e.ctrlKey, shift: e.shiftKey };
    if (onchoose && (chosen || mods.meta || mods.shift)) onchoose(itemKey(im.exhibitSlug, im.objectId), mods);
    else onopenobject(im.exhibitSlug, im.objectId);
  }
</script>

<div class="groups">
{#each groups as g (g.slug)}
  <section>
    {#if !why}<h2><bdi>{g.title}</bdi> <span class="n">{g.images.length}</span></h2>{/if}
    <ul class="wall">
      <!-- Key by slug+id: legacy composed ids repeat their ordinal tail across exhibits, and pre-migration
           libraries still carry exhibit-local "o<n>" ids that collide outright (Archie-9ea8). -->
      {#each g.images as im (itemKey(im.exhibitSlug, im.objectId))}
        {@const found = why?.(im)}
        {@const on = chosen?.has(itemKey(im.exhibitSlug, im.objectId))}
        <li>
          <button class="tile" class:selected={on} aria-pressed={on} data-exhibit={im.exhibitSlug} data-object={im.objectId} onclick={(e) => press(im, e)}
            title={`${im.title} — ${im.exhibitTitle}`}>
            {#if chosen}<span class="checkbox" class:checked={on} aria-hidden="true"></span>{/if}
            {#key im.source}<GalleryThumb slug={im.exhibitSlug} source={im.source} mediaType={im.mediaType} tileSource={im.tileSource} alt="" />{/key}
            <span class="cap">
              <span class="t" dir="auto">{#each im.title.split(/(?<=[_.-])/) as part}{part}<wbr />{/each}</span>
              {#if im.hidden}<span class="ex">{IS_HIDDEN}</span>{/if}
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
  .wall > li { content-visibility: auto; contain-intrinsic-size: auto 240px; overflow-clip-margin: 6px; } /* a ring is drawn outside its tile */
  @media (max-width: 600px) { .wall { grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: var(--space-4) var(--space-3); } }
  .tile {
    position: relative; display: flex; flex-direction: column; gap: var(--space-2); width: 100%; padding: 0; cursor: pointer; text-align: left;
    background: none; color: inherit; border: none; border-radius: var(--radius-sm);
  }
  .tile:hover .t { text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.18em; }
  .tile.selected { outline: 3px solid var(--accent); outline-offset: 2px; }
  .checkbox { position: absolute; top: var(--space-2); left: var(--space-2); z-index: 1; width: 1.15rem; height: 1.15rem; border-radius: var(--radius-sm); border: 2px solid var(--border-canvas-emphasis); background: var(--surface-canvas-raised); }
  .checkbox.checked { background: var(--accent); border-color: var(--accent); }
  .checkbox.checked::after { content: ""; position: absolute; inset: 0; color: var(--ink-on-accent); background: currentColor; mask: var(--icon-check) center / 90% no-repeat; }
  .cap { display: flex; flex-direction: column; gap: 1px; }
  .cap { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.3; }
  .cap > span { overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; }
  .cap .t { -webkit-line-clamp: 3; line-clamp: 3; } /* a file name says at its end which one it is, so it wraps */
  .cap .ex, .cap .why { color: var(--ink-canvas-secondary); }
</style>
