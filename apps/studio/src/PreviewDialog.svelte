<script lang="ts">
/**
 * @surface {dialog}
 * @composes {ViewerPreview, modality helper}
 * @constraint {single-scrim invariant; opened from the header of any screen, never from inside Publish, which has its own preview phase}
 */
  import type { ComponentProps } from "svelte";
  import type { Filesystem } from "@render/core";
  import ViewerPreview from "./ViewerPreview.svelte";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";

  let { slug, previewtree, building, onclose }: {
    /** The exhibit the reader lands on. Null: the library's front page. */
    slug: string | null;
    previewtree: (first: string | null) => Promise<{ fs: Filesystem }>;
    building?: ComponentProps<typeof ViewerPreview>["building"];
    onclose: () => void;
  } = $props();
</script>

<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div class="canvas-dialog dialog" role="dialog" aria-modal="true" aria-label="Preview" tabindex="-1"
  use:scrimmed={{ onClose: onclose }} onkeydown={trapFocus}>
  <ViewerPreview previewtree={() => previewtree(slug)} {building} target={slug ? `#/${slug}` : "#/"}
    lede="With your latest changes. Nothing is published." {onclose} />
</div>
