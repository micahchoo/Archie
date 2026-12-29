<script lang="ts">
/**
 * @surface {dialog}
 * @composes {ViewerPreview, modality helper}
 * @constraint {single-scrim invariant; opened from the header of any screen, never from inside Publish, which has its own preview phase}
 */
  import type { ComponentProps } from "svelte";
  import type { Filesystem } from "@render/core";
  import { sectionsAboutHidden, sectionsStayText } from "./hidden-texts.js";
  import ViewerPreview from "./ViewerPreview.svelte";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";

  let { slug, exhibits, previewtree, building, onclose }: {
    /** The exhibit the reader lands on. Null: the library's front page. */
    slug: string | null;
    /** All that are in the preview. A visitor does not see that an item is missing, so the line above it says so. */
    exhibits: Parameters<typeof sectionsAboutHidden>[0];
    previewtree: (first: string | null) => Promise<{ fs: Filesystem }>;
    building?: ComponentProps<typeof ViewerPreview>["building"];
    onclose: () => void;
  } = $props();
</script>

<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div class="canvas-dialog dialog" role="dialog" aria-modal="true" aria-label="Preview" tabindex="-1"
  use:scrimmed={{ onClose: onclose }} onkeydown={trapFocus}>
  <ViewerPreview previewtree={() => previewtree(slug)} {building} target={slug ? `#/${slug}` : "#/"}
    lede={["With your latest changes. Nothing is published.", sectionsStayText({ sections: sectionsAboutHidden(exhibits) })].filter(Boolean).join(" ")} {onclose} />
</div>
