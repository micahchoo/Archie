<script lang="ts">
  // THE WEB WAY — "where should your website be?" (Q-15). One question; the quality is one line below it that
  // states the choice Archie made (QualityChoice).
  //
  // The probe's recommendation arrives PRE-SELECTED, and an unavailable destination is drawn with its own reason
  // rather than dropped or swapped (`export-surface.ts`'s header records the defect that decided it). The refusal
  // is quiet and muted, never red caps.
  import { namedExhibits } from "./exhibit-names.js";
  import DialogHead from "./DialogHead.svelte";
  import type { Snippet } from "svelte";
  import type { ArchiveProbe, DestinationId, QualityTier } from "./archive-probe.js";
  import { humanBytes } from "./archive-probe.js";
  import { FILES_LOSE, SITE_DESTINATIONS } from "./export-surface.js";
  import type { DestinationRow } from "./export-surface.js";
  import SiteAddress from "./SiteAddress.svelte";
  import QualityChoice from "./QualityChoice.svelte";
  import Spinner from "./Spinner.svelte";

  let {
    probe = null,
    probing = false,
    videoTell = "",
    probeDone = 0,
    probeTotal = 0,
    rows = [],
    names = [],
    destination = null,
    address = $bindable(""),
    tier = "archival",
    canPublishHere = false,
    unscaledSelectors = [],
    notes,
    onselectdestination,
    onselecttier,
    onconfirm,
    onpreview,
    onback,
    onclose,
  }: {
    probe?: ArchiveProbe | null;
    probing?: boolean;
    /** The honest video measure-and-tell (Archie-7e6f H4): non-empty when the library has video and
     *  no transcode is reachable on this platform — quoted under the destination list so the
     *  web-tier numbers are not mistaken for what this machine can actually produce. */
    videoTell?: string;
    probeDone?: number;
    probeTotal?: number;
    /** Every destination row for the current tier (`rowsFor`), also while the library is being measured — including unavailable ones, which are
     *  drawn quiet with their reason. This component filters to SITE destinations; the zip is an
     *  artifact and lives in the export menu. */
    rows?: DestinationRow[];
    /** Of the exhibits that go. */
    names?: readonly string[];
    destination?: DestinationId | null;
    /** Where a site that goes to a folder will be, as it is typed. */
    address?: string;
    tier?: QualityTier;
    canPublishHere?: boolean;
    unscaledSelectors?: { exhibitSlug: string; reason: string }[];
    /** What to know before the site is made. GitHub has a screen of its own for it, so it is not here then. */
    notes?: Snippet;
    onselectdestination: (id: DestinationId) => void;
    onselecttier: (t: QualityTier) => void;
    /** Commit: go to the chosen destination's own flow (GitHub wizard / folder picker / …). */
    onconfirm: () => void;
    onpreview?: () => void;
    onback: () => void;
    onclose: () => void;
  } = $props();

  const siteRows = $derived(rows.filter((r) => SITE_DESTINATIONS.includes(r.id)));
  /** Nothing fits anywhere. A menu of refusals is worse than one honest sentence, so the probe's own
   *  blockers replace the list — each of them names a number. (Carried from the wall unchanged.) */
  const deadEnd = $derived(!!probe && !probe.recommendation && siteRows.every((r) => !r.available));
  /** The button says what comes next. Only GitHub has more to ask; the others write a folder at once. */
  const primaryLabel = $derived(destination === "github-pages" || !destination ? "Next" : "Choose a folder…");
</script>

<DialogHead title="Where should your website be?" {onback} {onclose} />
{#if probe}
  <p class="lede">{probe.folder.mediaFiles.toLocaleString()} {probe.folder.mediaFiles === 1 ? "item" : "items"} in {namedExhibits(names)}. The site is {humanBytes(probe.tiers[tier].publishedBytes)}, in {probe.tiers[tier].publishedFiles.toLocaleString()} files. Nothing is sent yet.</p>
{:else if probing}
  <p class="lede probe-status" role="status">
    <Spinner size={16} />
    Sizing your library{#if probeTotal > 0}{" — "}{probeDone.toLocaleString()} of {probeTotal.toLocaleString()} items{/if}…
  </p>
{/if}

{#if deadEnd && probe}
  <div class="blocker" role="alert">
    <p class="b-head">There's no route out for a library this size yet</p>
    {#each probe.blockers as b}<p class="b-sub">{b}</p>{/each}
  </div>
{:else if probe || probing}
  {#if videoTell}<p class="note">{videoTell}</p>{/if}
  <fieldset class="dests">
    <legend class="sr-only">Destination</legend>
    <!-- The line is there before its words are, so the rows keep their place when the numbers arrive. -->
    <p class="rec-why">{probe?.recommendation?.why ?? ""}</p>
    {#each siteRows as row (row.id)}
      <!-- A greyed row is a REAL, VISIBLE row carrying its real reason. It is never dropped and
           never replaced by another destination. Quiet, not red: an author who cannot take this
           route still learns what it was and what it would need. -->
      <label class="dest" class:unavailable={!!row.reason && !row.available} class:chosen={destination === row.id}
        data-destination={row.id} data-available={row.available}>
        <input type="radio" name="destination" value={row.id} checked={destination === row.id}
          disabled={!row.available} onchange={() => onselectdestination(row.id)} />
        <span class="d-main">
          <span class="d-title">
            {row.label}
            {#if row.recommended}<span class="d-rec">Recommended</span>{/if}
          </span>
          <span class="d-blurb">{row.blurb}</span>
          <!-- Facts on an available row; the reason on an unavailable one. Never both — the wall
               showed reason AND blurb AND facts on every row, which is how one screen grew to
               fifteen blocks. -->
          {#if row.available}
            {#if row.facts}<span class="d-facts">{row.facts}</span>{/if}
          {:else if row.reason}
            <span class="d-reason">{row.reason}</span>
          {/if}
        </span>
      </label>
    {/each}
  </fieldset>
  {#if destination === "folder" || destination === "object-storage"}<SiteAddress bind:value={address} />{/if}
  <p class="note">{FILES_LOSE}</p>
  {#if probe}<div class="quality-line"><QualityChoice {probe} {tier} {unscaledSelectors} {onselecttier} /></div>{/if}
{:else}
  <!-- No probe seam at all (a host that did not wire one). A stated absence, not a fake menu. -->
  <p class="note">Archie couldn't size your library, so it can't say which place fits. Close this and try again, or go back and make a file instead.</p>
{/if}

{#if onpreview}
  <button type="button" class="x-link" onclick={onpreview}>Preview as reader: see the site first, without sending it</button>
{/if}

{#if destination && destination !== "github-pages"}{@render notes?.()}{/if}
<div class="actions">
  {#if (probe || probing) && !deadEnd}
    <button class="btn btn-primary" disabled={!canPublishHere} onclick={onconfirm}>{primaryLabel}</button>
  {/if}
</div>

<style>
  .dests {
    display: flex; flex-direction: column; gap: var(--space-2);
    border: none; margin: 0 0 var(--space-4); padding: 0; min-width: 0;
  }
  .dests legend {
    font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 600; color: var(--ink-paper-muted); padding: 0; margin-bottom: var(--space-2);
  }
  .rec-why { min-height: 1.55em; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.55; color: var(--ink-paper-secondary); margin: 0 0 var(--space-2); }
  .dest {
    display: flex; gap: var(--space-3); align-items: flex-start; cursor: pointer;
    padding: var(--space-3) var(--space-4);
    background: var(--surface-paper-card); border: 1px solid transparent; border-radius: var(--radius-md);
    box-shadow: var(--shadow-lift-low);
    transition: background 160ms ease, border-color 160ms ease, box-shadow 160ms ease;
  }
  .dest:hover:not(.unavailable) { background: var(--surface-paper-hover); }
  .dest.chosen { border-color: var(--accent); box-shadow: var(--shadow-lift-mid); }
  /* GREYED WITH ITS REASON. Dimmed and not selectable — but still drawn with its reason, because the
     reason is the entire point of leaving it on screen. */
  .dest.unavailable { cursor: not-allowed; box-shadow: none; background: transparent; }
  /* The reason is what a person needs to read, so it is not dimmed with the rest. */
  .unavailable :is(input, .d-title, .d-blurb) { opacity: 0.62; }
  .dest input { margin-top: 0.28rem; flex: none; }
  .d-main { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
  .d-title { font-family: var(--font-ui); font-size: var(--text-lede); font-weight: 400; color: var(--ink-paper-primary); display: flex; align-items: baseline; gap: var(--space-2); flex-wrap: wrap; }
  .d-rec { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 600; color: var(--accent-2); }
  /* The refusal is QUIET (spec LD5). The wall drew it `--semantic-error` red, which made the two
     things an author could NOT do the loudest text on the screen — see the screenshot that opened
     this redesign. */
  .d-reason { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.5; color: var(--ink-paper-primary); }
  .d-blurb { font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.5; color: var(--ink-paper-secondary); }
  .d-facts { font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-paper-muted); }
  .probe-status { display: flex; align-items: center; gap: var(--space-2); }
  .note { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.55; color: var(--ink-paper-secondary); }
  .blocker { border: 1px solid var(--border-paper); border-radius: var(--radius-md); padding: var(--space-3) var(--space-4); margin-bottom: var(--space-4); }
  .b-head { font-family: var(--font-ui); font-size: var(--text-note); margin: 0 0 var(--space-1); color: var(--ink-paper-primary); }
  .b-sub { font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.5; margin: 0; color: var(--ink-paper-secondary); }
  .quality-line { margin-bottom: var(--space-3); }
  .x-link { font-family: var(--font-ui); font-size: var(--text-ui-sm); text-align: left; cursor: pointer; padding: var(--space-2) 0; background: transparent; border: 0; color: var(--ink-paper-secondary); text-decoration: underline; text-underline-offset: 3px; }
  .x-link:hover { color: var(--ink-paper-primary); }
</style>
