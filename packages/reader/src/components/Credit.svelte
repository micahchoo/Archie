<script lang="ts">
  // The Viewer's rights display (CONTEXT "Exhibit / Library rights & metadata"; Q5): the credit and the
  // licence of the current view-level, in full and always on screen (Gallery = library · exhibit chrome =
  // exhibit · Reader = object). IIIF makes `requiredStatement` a MUST-display. The Viewer reads
  // ALREADY-RESOLVED values (the opt-in cascade collapses at publish) — it never re-runs inheritance.
  // TWO LEVELS, both always on screen (Archie-36e6). A single-object exhibit routes straight past the
  // grid to a reader, so before this the exhibit's credit and licence were rendered NOWHERE in the SPA
  // — and the object credit sitting next to the gap made the page look complete. Passing `exhibitRights`
  // names the levels and stacks them; passing only `rights` keeps the single quiet line (the gallery and
  // exhibit chrome, where there is one level).
  import { DEFAULT_ATTRIBUTION_LABEL, licenseLabel, isExactEcho, type RightsFields } from "@render/core";
  import LinkedText from "./LinkedText.svelte";

  let {
    rights,
    exhibitRights,
    objectLevelLabel = "This item",
    tone = "paper",
  }: {
    rights: RightsFields | undefined;
    /** The EXHIBIT's already-resolved rights. Present only where a reader shows an object inside an
     *  exhibit — its presence is what switches this component into the two-level stack. */
    exhibitRights?: RightsFields | undefined;
    /** What to call the narrower level on screen ("This folio", "This recording"). */
    objectLevelLabel?: string;
    tone?: "paper" | "canvas";
  } = $props();

  const says = (r: RightsFields | undefined) => !!(r?.requiredStatement?.value || r?.rights);
  const hasExhibit = $derived(says(exhibitRights));

  // THE ECHO RULE. On an exact folded match the OBJECT line yields to the EXHIBIT line: the broader
  // MUST-display slot wins and the narrower row stands down, the same shape as metadataRows rule 3
  // (whose comparison this reuses rather than duplicating). The licence is on the same line, so it
  // must agree too — a same-sentence/different-licence pair is differing authored data, and hiding
  // that would be the silent drop this ticket exists to fix. A NEAR-match keeps both, by rule.
  const echoesExhibit = $derived(
    hasExhibit && isExactEcho(rights?.requiredStatement?.value ?? "", exhibitRights?.requiredStatement?.value ?? "")
      && (rights?.rights ?? "") === (exhibitRights?.rights ?? ""),
  );
  const showObject = $derived(says(rights) && !echoesExhibit);
  /** Name the levels only when both are on screen — a lone line needs no disambiguation. */
  const named = $derived(hasExhibit && showObject);
</script>

{#snippet line(r: RightsFields | undefined, level: "exhibit" | "object", name: string)}
  {@const credit = r?.requiredStatement}
  <span class="line" data-level={level}>
    {#if named}<span class="lvl">{name}</span>{/if}
    {#if credit?.value}{#if credit.label && credit.label !== DEFAULT_ATTRIBUTION_LABEL}{credit.label}{": "}{/if}<bdi><LinkedText text={credit.value} /></bdi>{/if}
    {#if credit?.value && r?.rights}{"\u00a0· "}{/if}
    {#if r?.rights}
      {#if /^https?:/i.test(r.rights)}<a class="licence text-link" rel="license noopener noreferrer" target="_blank" href={r.rights}>{licenseLabel(r.rights)}</a>{:else}{r.rights}{/if}
    {/if}
  </span>
{/snippet}

{#if hasExhibit || showObject}
  <span class="credit {tone}">
    {#if hasExhibit}{@render line(exhibitRights, "exhibit", "Exhibit")}{/if}
    {#if showObject}{@render line(rights, "object", objectLevelLabel)}{/if}
  </span>
{/if}

<style>
  /* Quiet credit line — found, not announced. Recession comes ONLY from the ink token's own alpha, not
     from a second `opacity`: a credit is a MUST-display, and two dims take it below readable contrast. */
  .credit { display: flex; flex-direction: column; gap: 2px; font-family: var(--font-ui), monospace; font-size: 0.72rem; letter-spacing: 0.06em; line-height: 1.5; }
  .credit.paper { color: var(--ink-paper-secondary); }
  .credit.canvas { color: var(--ink-canvas-secondary); }
  /* The level's word is the only thing that tells two credits apart that may read alike. */
  .lvl { margin-right: var(--space-2); font-weight: 600; }
  .licence { overflow-wrap: anywhere; }
</style>
