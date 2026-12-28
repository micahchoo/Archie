<script lang="ts">
  // The gallery as the page carries it before the app runs: the app's own Gallery in the app's own frame,
  // so that nothing moves when the app takes over. Rendered at build time only.
  import { routeToHash, type ExhibitsJson, type ImageIndex, type ViewerRoute } from "@render/core";
  import { memoryHost } from "@render/reader/memory-host";
  import { createReader, provideReader } from "@render/reader/reader";
  import { DENSITY_KEY, densityMetrics } from "@render/reader/grid-density";
  import Gallery from "@render/reader/Gallery.svelte";
  import { HOME } from "../home-library.js";

  let { id, gallery, imageIndex, base }: { id: string; gallery: ExhibitsJson; imageIndex: ImageIndex; base: string } = $props();
  // Without JavaScript only an exhibit's own page can open.
  const address = (to: ViewerRoute | string) => (typeof to === "string" ? to : to.view === "exhibit" ? `${base}${to.slug}/` : routeToHash(to));
  provideReader({ ...createReader(memoryHost("", () => {}, ""), HOME), address });
</script>

<div class="reader">
  <div class="scroller" {id} data-density-key={DENSITY_KEY} data-wide={densityMetrics("comfortable").minCol}>
    <div class="bar"></div>
    <Gallery {gallery} {imageIndex} opening />
  </div>
</div>

<style>
  .reader { container: reader / size; height: 100dvh; } /* what the gallery's own rules measure, as in ViewerShell */
  .scroller { height: 100%; overflow: auto; }
  /* The place of the app's top bar. */
  .bar { box-sizing: border-box; height: 48px; background: var(--surface-paper); border-bottom: 1px solid var(--border-paper); }
  @media (max-height: 480px) { .bar { height: 36px; } }
</style>
