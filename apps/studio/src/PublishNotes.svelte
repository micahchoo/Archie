<script lang="ts">
  // What the author has to know before any copy for visitors, whichever way it goes: which items stay here, what their
  // absence does to the rest, and what two people changed and nobody chose. None of it stops a publish.
  //
  // Prior art: WordPress lists its suggestions in the panel that asks "Ready to publish?", above the button
  // (PluginPrePublishPanel), and the button stays on.
  import { emptyExhibitsText, hiddenStayText, lostLinksText } from "./hidden-items.js";
  import type { ToKnow } from "./publish-flows.svelte.js";
  import { TO_REVIEW, twoVersionsText } from "./two-versions-text.js";

  let { toKnow, onreview }: {
    toKnow: ToKnow | null;
    /** Open Review for this exhibit. Absent: the sentence names Review, and there is no button. */
    onreview?: ((slug: string) => void) | undefined;
  } = $props();
  const lines = $derived(toKnow ? [hiddenStayText, lostLinksText, emptyExhibitsText].flatMap((say) => say(toKnow.hidden) ?? []) : []);
  const two = $derived(toKnow?.twoVersions);
</script>

{#if lines.length > 0 || two}
  <div class="know" role="status" data-to-know>
    {#each lines as line}<p>{line}</p>{/each}
    {#if two}
      {@const slug = two.undecided?.slug}
      <p>{twoVersionsText(two)}{#if onreview && slug !== undefined}{" "}<button type="button" class="text-link" onclick={() => onreview(slug)}>{TO_REVIEW}</button>{/if}</p>
    {/if}
  </div>
{/if}

<style>
  .know { display: flex; flex-direction: column; gap: var(--space-2); margin-bottom: var(--space-3); padding: var(--space-3) var(--space-4); background: var(--surface-canvas-overlay); border-left: 3px solid var(--ink-paper-muted); border-radius: var(--radius-sm); }
  p { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.6; color: var(--ink-paper-secondary); overflow-wrap: anywhere; }
  .text-link { font: inherit; }
</style>
