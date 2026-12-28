<script lang="ts">
  // The gallery as the page carries it before the app runs: the app's own Gallery in the app's own frame,
  // so that nothing moves when the app takes over. Rendered at build time only.
  import { setContext } from "svelte";
  import { routeToHash, type ExhibitsJson, type ImageIndex, type ViewerRoute } from "@render/core";
  import { VIEWER_ADDRESS } from "../viewer-address-context.js";
  import { DENSITY_KEY, densityMetrics } from "../grid-density.js";
  import Gallery from "./Gallery.svelte";

  let { id, gallery, imageIndex, base }: { id: string; gallery: ExhibitsJson; imageIndex: ImageIndex; base: string } = $props();
  // Without JavaScript only an exhibit's own page can open.
  setContext(VIEWER_ADDRESS, (to: ViewerRoute) => (to.view === "exhibit" ? `${base}${to.slug}/` : routeToHash(to)));
</script>

<div {id} data-density-key={DENSITY_KEY} data-wide={densityMetrics("comfortable").minCol}>
  <div class="bar"></div>
  <Gallery {gallery} {imageIndex} opening />
</div>

<style>
  div:not(.bar) { height: 100dvh; overflow: auto; }
  /* The place of the app's top bar. */
  .bar { height: 53px; background: var(--surface-paper); border-bottom: 1px solid var(--border-paper); }
</style>
