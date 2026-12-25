<script lang="ts">
/**
 * @surface {dialog}
 * @composes {ViewerPreview, modality helper}
 * @constraint {single-scrim invariant; opened from the editor, never from inside Publish, which has its own preview phase}
 */
  import type { Filesystem } from "@render/core";
  import ViewerPreview from "./ViewerPreview.svelte";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";

  let { slug, previewtree, onclose }: {
    /** The exhibit the reader lands on. */
    slug: string;
    previewtree: () => Promise<{ fs: Filesystem }>;
    onclose: () => void;
  } = $props();
</script>

<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div class="canvas-dialog dialog" role="dialog" aria-modal="true" aria-label="Preview how it opens" tabindex="-1"
  use:scrimmed={{ onClose: onclose }} onkeydown={trapFocus}>
  <ViewerPreview {previewtree} target={`#/${slug}`}
    lede="This is your published site, opened at this exhibit, with your latest changes. Nothing has been published yet."
    backlabel="Close" onback={onclose} />
</div>

<style>
  .dialog { width: min(68rem, calc(100vw - var(--space-8))); max-height: calc(100vh - var(--space-8)); }
</style>
