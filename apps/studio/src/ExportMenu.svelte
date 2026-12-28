<script lang="ts">
  // "Export…" — the ARTIFACT half of the publish surface (Q-15).
  //
  // WHY THIS IS ITS OWN COMPONENT. The c367 wall answered two different questions in one column:
  // "where does my site live?" (a place that stays updated) and "give me a file of this shape" (an
  // artifact you hand someone). Those are different verbs with different follow-through, and
  // interleaving them is what made the wall unreadable. The site half is SetupFlow/PublishSheet; this
  // is everything you can walk away with as a file.
  //
  // THE COPIES ARE GROUPED BY WHAT THEY ARE FOR, not by format: a person knows if they give the copy away or keep
  // it, and a `.zip` beside an `.html` does not tell them which to take. The first question of Publish shows one
  // group (`purpose`); "Export…" shows both.
  //
  // This component only chooses; publish-flows does the work (downloadProjectZip / exportSelfContained /
  // writeToFolder / depositBag).
  import { DEPOSIT_HOLDS, FILES_LOSE } from "./export-surface.js";
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import { humanBytes } from "./archive-probe.js";
  import type { ArchiveProbe, QualityTier } from "./archive-probe.js";
  import { SINGLE_FILE_MAX_BYTES } from "./publish-flows.svelte.js";
  import QualityChoice from "./QualityChoice.svelte";

  /** Stated in the row rather than discovered on refusal — the cap is a fact about the format, and
   *  the author can plan around it. ONE definition (publish-flows), never a copied literal. */
  const SINGLE_FILE_CAP_MB = Math.round(SINGLE_FILE_MAX_BYTES / (1024 * 1024));

  let {
    purpose,
    probe = null,
    tier = "archival",
    onselecttier,
    canFolder = false,
    depositing = false,
    onzip,
    onsinglefile,
    onfolderviewer,
    ondeposit,
    onsave,
    onback,
  }: {
    /** The one group to show. Absent: both. */
    purpose?: "give" | "keep" | undefined;
    onselecttier?: (t: QualityTier) => void;
    /** What the library weighs, for the facts on each row. Null ⇒ facts are simply not shown; a row
     *  never invents a number. */
    probe?: ArchiveProbe | null;
    /** The quality of the copies to read. The working copy has no choice: it is always full quality. */
    tier?: QualityTier;
    /** Whether this browser can write to a folder at all (folder-backend's `folderSinkSupported`). */
    canFolder?: boolean;
    /** True while the deposit bag is being built (the only row with a long in-place action). */
    depositing?: boolean;
    onzip: () => void;
    /** Absent ⇒ the host cannot build one, so the row is not offered at all (never a broken button). */
    onsinglefile?: () => void;
    onfolderviewer: () => void;
    ondeposit?: () => void;
    /** Studio's own Save: the only copy that holds everything. */
    onsave?: () => void;
    onback: () => void;
  } = $props();

  /* WHY THE SINGLE-FILE ROW IS NEVER PRE-GREYED.
   *
   * The obvious move is to grey it once the library is past the export's cap. It was written that
   * way and the drive caught it: the only size a probe has is the PUBLISHED tree's
   * (`tiers.archival.publishedBytes`, which includes tiles and derivatives), while the guard measures
   * RAW ASSET BYTES on disk (`publish-flows` estimateLibraryBytes). The published figure is the
   * larger one, so the row greyed for a fixture the guard would have accepted — a refusal the author
   * could not act on and could not appeal.
   *
   * `probe.folder.mediaBytes` is closer but still not the same set (it counts media the guard skips).
   * Two measures that disagree is exactly how a greyed row comes to contradict the guard behind it,
   * so this row stays ENABLED and the export's own guard answers with its own number. Its refusal
   * names this row's sibling — "export the folder with the reader built in" — so the author lands on
   * the route that works rather than on a dead end (R6).
   *
   * The folder row IS greyed, and that is not the same call: `canFolder` is a capability
   * (`folderSinkSupported()`), not an estimate. It cannot be wrong about itself.
   */
  /** The working copy, at full quality: `zipBytes`, because a zip has no tiles and a website does. */
  const totalBytes = $derived(probe?.tiers?.archival?.zipBytes ?? null);
</script>

<header>
  <p class="eyebrow">{purpose ? "Publish" : "Export"}</p>
  <h2>{purpose === "give" ? "Give it to somebody" : purpose === "keep" ? "Keep a copy" : "Export a copy"}</h2>
  <p class="lede">Archie makes the copy on this computer and sends it nowhere. None of these changes your website.</p>
  <p class="lede">{FILES_LOSE}{#if purpose !== "give" && onsave}{" "}A backup keeps everything.{/if}</p>
</header>

{#if purpose !== "keep"}
  <div class="rows" data-purpose="give">
    {#if !purpose}<h3>To give to somebody</h3>{/if}
    {#if onsinglefile}
      <button type="button" class="x-btn" data-export="single-file" data-available="true" onclick={onsinglefile}>
        <span class="x-title">To read: one <code>.html</code> file</span>
        <span class="x-desc">They double-click it, and it opens in their browser. They need no internet, no account and no Archie, and they can't change your library. Search finds the notes of one exhibit at a time. For a library of up to about {SINGLE_FILE_CAP_MB} MB.</span>
      </button>
    {/if}
    <button type="button" class="x-btn" class:unavailable={!canFolder} data-export="folder-viewer"
      data-available={canFolder} disabled={!canFolder} onclick={onfolderviewer}>
      <span class="x-title">To put online themselves: a folder with the reader built in</span>
      <span class="x-desc">The finished website as files, with no size limit. For a person who has a web host: it can't be opened with a double-click.</span>
      {#if !canFolder}
        <span class="x-reason">Not available in this browser — writing to a folder needs the desktop app or Chrome.</span>
      {/if}
    </button>
    {#if probe && onselecttier}<QualityChoice {probe} {tier} {onselecttier} />{/if}
    <button type="button" class="x-btn" data-export="zip" onclick={onzip}>
      <span class="x-title">To work on with you: a working copy, one <code>.archie.zip</code> file</span>
      <span class="x-desc">They open it in Archie, add notes, and send it back. Their copy then takes the place of your library, so do not change yours in the meantime. It is at full quality, and it holds earlier versions and deleted notes too.</span>
      {#if totalBytes !== null}<span class="x-facts">about {humanBytes(totalBytes)}</span>{/if}
    </button>
  </div>
{/if}

{#if purpose !== "give" && (onsave || ondeposit)}
  <div class="rows" data-purpose="keep">
    {#if !purpose}<h3>To keep</h3>{/if}
    {#if onsave}
      <button type="button" class="x-btn" data-export="save" onclick={onsave}>
        <span class="x-title">A backup of everything: save the library</span>
        <span class="x-desc">Your whole library, with your original photos and all the private data in them. This is the same as Save. For a second copy, copy the saved file or folder to another disk.</span>
      </button>
    {/if}
    {#if ondeposit}
      <button type="button" class="x-btn" data-export="deposit" disabled={depositing} onclick={ondeposit}>
        <span class="x-title">{depositing ? "Building the deposit copy…" : "A deposit copy for an archive"}</span>
        <span class="x-desc">For a library or an archive that keeps your work for many years. Each file has a checksum, a number that shows later that the file did not change. The layout is BagIt, which many archives ask for. {DEPOSIT_HOLDS}</span>
      </button>
    {/if}
  </div>
{/if}

<div class="actions">
  <button type="button" class="btn btn-ghost" onclick={onback}><Icon of={icon.arrowLeft} /> Back</button>
</div>

<style>
  /* Tokens match Publish.svelte's paper surface — this component draws inside that scrim. */
  .rows { display: flex; flex-direction: column; gap: var(--space-3); }
  .rows + .rows { margin-top: var(--space-5); }
  h3 { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 600; color: var(--ink-paper-muted); margin: 0; }
  .x-btn { display: flex; flex-direction: column; gap: var(--space-1); text-align: left; cursor: pointer; padding: var(--space-3) var(--space-4); background: transparent; border: 1px solid var(--border-paper); border-radius: var(--radius-md); }
  .x-btn:hover:not(:disabled) { background: var(--surface-paper-hover); }
  .x-btn:disabled { cursor: default; }
  /* Unavailable stays VISIBLE and QUIET — muted, never red, never shouting (spec LD5). The reason is
     the row's own sentence, so an author who cannot take a route still learns what it was. */
  .x-btn.unavailable { opacity: 0.6; }
  .x-title { font-family: var(--font-ui); font-size: var(--text-note); color: var(--ink-paper-primary); }
  .x-desc { font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.5; color: var(--ink-paper-secondary); }
  .x-facts { font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-paper-muted); }
  .x-reason { font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.45; color: var(--ink-paper-muted); }
</style>
