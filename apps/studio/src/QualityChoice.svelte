<script lang="ts">
  // The quality of the pictures and recordings, as one line that states the choice that is made. Archie makes it
  // from the size of the library, so most people only read it. The two choices are behind the line.
  import { humanBytes, type ArchiveProbe, type QualityTier } from "./archive-probe.js";
  import { TIER_BLURB, TIER_LABEL, webIsSmaller } from "./export-surface.js";

  let { probe, tier, unscaledSelectors = [], sizeOf = (t) => humanBytes(probe.tiers[t].publishedBytes), onselecttier }: {
    probe: ArchiveProbe;
    tier: QualityTier;
    /** Notes that the last build at the smaller size could not move exactly. */
    unscaledSelectors?: { exhibitSlug: string; reason: string }[];
    /** The size of what comes out. A website, if nothing else is said. */
    sizeOf?: (t: QualityTier) => string;
    onselecttier: (t: QualityTier) => void;
  } = $props();
</script>

{#if tier === "archival" && !webIsSmaller(probe)}
  <p class="quality" data-quality={tier}>{TIER_LABEL[tier]}.</p>
{:else}
<details class="quality" data-quality={tier}>
  <summary>{TIER_LABEL[tier]}. <span class="change">Change</span></summary>
  <fieldset>
    <legend class="sr-only">Quality</legend>
    {#each ["archival", "web"] as const as t}
      <label class:chosen={tier === t}>
        <input type="radio" name="quality" value={t} checked={tier === t} onchange={() => onselecttier(t)} />
        <span class="words">
          <span class="name">{TIER_LABEL[t]} <span class="size">{sizeOf(t)}</span></span>
          <span class="blurb">{TIER_BLURB[t]}</span>
        </span>
      </label>
    {/each}
  </fieldset>
</details>
{/if}
{#if unscaledSelectors.length > 0 && tier === "web"}
  <!-- Beside the control that causes it, and only while that choice is made (Archie-4b0a). -->
  <div class="misplaced" role="status">
    <p><strong>{unscaledSelectors.length} {unscaledSelectors.length === 1 ? "note lands" : "notes land"} in the wrong place in the smaller pictures.</strong> Archie can't resize their shape exactly. Full quality places them correctly.</p>
    <ul>
      {#each unscaledSelectors.slice(0, 5) as u}<li><code>/{u.exhibitSlug}</code> · {u.reason}</li>{/each}
      {#if unscaledSelectors.length > 5}<li>…and {unscaledSelectors.length - 5} more</li>{/if}
    </ul>
  </div>
{/if}

<style>
  .quality, .misplaced { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.55; color: var(--ink-paper-secondary); }
  .change { text-decoration: underline; text-underline-offset: 3px; color: var(--accent-2); }
  fieldset { display: flex; flex-direction: column; gap: var(--space-2); border: none; margin: var(--space-2) 0; padding: 0; min-width: 0; }
  label { display: flex; gap: var(--space-3); align-items: flex-start; cursor: pointer; padding: var(--space-2) var(--space-3); border: 1px solid var(--border-paper); border-radius: var(--radius-md); }
  label:hover { background: var(--surface-paper-hover); }
  label.chosen { border-color: var(--accent); }
  input { margin-top: 0.28rem; flex: none; }
  .words { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
  .name { color: var(--ink-paper-primary); }
  .size { font-size: var(--text-ui-xs); color: var(--ink-paper-muted); }
  .blurb { font-size: var(--text-ui-xs); }
  .misplaced { padding: var(--space-3) var(--space-4); background: var(--surface-canvas-overlay); border-left: 3px solid var(--semantic-warning); border-radius: var(--radius-sm); }
  .misplaced p { margin: 0; }
  .misplaced ul { margin: var(--space-1) 0 0; padding-left: var(--space-4); }
</style>
