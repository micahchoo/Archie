<script lang="ts">
  // The Viewer's rights display (CONTEXT "Exhibit / Library rights & metadata"; Q5): the credit and the
  // licence of the current view-level, in full and always on screen (Gallery = library · exhibit chrome =
  // exhibit · Reader = object). IIIF makes `requiredStatement` a MUST-display. The Viewer reads
  // ALREADY-RESOLVED values (the opt-in cascade collapses at publish) — it never re-runs inheritance.
  import { DEFAULT_ATTRIBUTION_LABEL, isHttpUrl, licenseLabel, valueParts, valueText, type RightsFields } from "@render/core";
  import { wordsAround } from "../product-copy.js";
  import LinkedText from "./LinkedText.svelte";

  let { rights, tone = "paper" }: { rights: RightsFields | undefined; tone?: "paper" | "canvas" } = $props();
  const credit = $derived(rights?.requiredStatement);
  const licence = $derived(licenseLabel(rights?.rights));
  // Many credits end with the licence. Then those words are the link to its terms, and it is not said again.
  // A museum can give a credit with links of its own: these stay, and the licence is beside them.
  const said = $derived(licence && rights?.rights && isHttpUrl(rights.rights) && !valueParts(credit?.value ?? "").some((part) => part.href) ? wordsAround(valueText(credit?.value ?? ""), licence) : null);
</script>

{#snippet terms(name: string)}<a class="licence text-link" rel="license noopener noreferrer" target="_blank" href={rights!.rights}>{name}</a>{/snippet}

{#if credit?.value || rights?.rights}
  <span class="credit {tone}">
    {#if credit?.value}{#if credit.label && credit.label !== DEFAULT_ATTRIBUTION_LABEL}{credit.label}{": "}{/if}<bdi>{#if said}<LinkedText text={said[0]} />{@render terms(said[1])}<LinkedText text={said[2]} />{:else}<LinkedText text={credit.value} />{/if}</bdi>{/if}
    {#if credit?.value && rights?.rights && !said}{"\u00a0· "}{/if}
    {#if rights?.rights && !said}
      {#if isHttpUrl(rights.rights)}{@render terms(licence!)}{:else}{rights.rights}{/if}
    {/if}
  </span>
{/if}

<style>
  /* Quiet credit line — found, not announced. Recession comes ONLY from the ink token's own alpha, not
     from a second `opacity`: a credit is a MUST-display, and two dims take it below readable contrast. */
  .credit { display: block; font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.5; }
  .credit.paper { color: var(--ink-paper-secondary); }
  .credit.canvas { color: var(--ink-canvas-secondary); }
  .licence { overflow-wrap: anywhere; }
</style>
