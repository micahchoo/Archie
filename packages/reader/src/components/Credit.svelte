<script lang="ts">
  // The Viewer's rights display (CONTEXT "Exhibit / Library rights & metadata"; Q5): the credit and the
  // licence of the current view-level, in full and always on screen (Gallery = library · exhibit chrome =
  // exhibit · Reader = object). IIIF makes `requiredStatement` a MUST-display. The Viewer reads
  // ALREADY-RESOLVED values (the opt-in cascade collapses at publish) — it never re-runs inheritance.
  import { DEFAULT_ATTRIBUTION_LABEL, isHttpUrl, licenseLabel, type RightsFields } from "@render/core";
  import LinkedText from "./LinkedText.svelte";

  let { rights, tone = "paper" }: { rights: RightsFields | undefined; tone?: "paper" | "canvas" } = $props();
  const credit = $derived(rights?.requiredStatement);
</script>

{#if credit?.value || rights?.rights}
  <span class="credit {tone}">
    {#if credit?.value}{#if credit.label && credit.label !== DEFAULT_ATTRIBUTION_LABEL}{credit.label}{": "}{/if}<bdi><LinkedText text={credit.value} /></bdi>{/if}
    {#if credit?.value && rights?.rights}{"\u00a0· "}{/if}
    {#if rights?.rights}
      {#if isHttpUrl(rights.rights)}<a class="licence text-link" rel="license noopener noreferrer" target="_blank" href={rights.rights}>{licenseLabel(rights.rights)}</a>{:else}{rights.rights}{/if}
    {/if}
  </span>
{/if}

<style>
  /* Quiet credit line — found, not announced. Recession comes ONLY from the ink token's own alpha, not
     from a second `opacity`: a credit is a MUST-display, and two dims take it below readable contrast. */
  .credit { display: block; font-family: var(--font-ui), monospace; font-size: 0.72rem; letter-spacing: 0.06em; line-height: 1.5; }
  .credit.paper { color: var(--ink-paper-secondary); }
  .credit.canvas { color: var(--ink-canvas-secondary); }
  .licence { overflow-wrap: anywhere; }
</style>
