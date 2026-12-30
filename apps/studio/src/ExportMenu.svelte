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
  import DialogHead from "./DialogHead.svelte";
  import { backupKeeps, depositLacks } from "./pictures-kept.js";
  import { DEPOSIT_HOLDS, FILES_LOSE } from "./export-surface.js";
  import { depositLeavesOutText, stillHasThemText } from "./hidden-texts.js";
  import { humanBytes } from "./archive-probe.js";
  import type { ComponentProps } from "svelte";
  import type { ArchiveProbe, QualityTier } from "./archive-probe.js";
  import { SINGLE_FILE_MAX_BYTES, type ToKnow } from "./publish-flows.svelte.js";
  import { elsewhereText } from "./elsewhere-items.js";
  import PublishNotes from "./PublishNotes.svelte";
  import ExportPart from "./ExportPart.svelte";
  import type { ExportExhibit } from "./zip-export-opts.js";
  import SiteAddress from "./SiteAddress.svelte";
  import QualityChoice from "./QualityChoice.svelte";

  /** Stated in the row rather than discovered on refusal — the cap is a fact about the format, and
   *  the author can plan around it. ONE definition (publish-flows), never a copied literal. */
  const SINGLE_FILE_CAP_MB = Math.round(SINGLE_FILE_MAX_BYTES / (1024 * 1024));

  let {
    purpose,
    exhibits = [],
    only = null,
    about = null,
    onchoose,
    probe = null,
    tier = "archival",
    onselecttier,
    canFolder = false,
    address = $bindable(""),
    depositing = false,
    toKnow = null,
    onreview,
    onhidetoo,
    onzip,
    onvisitors,
    onsinglefile,
    onfolderviewer,
    ondeposit,
    onsave,
    onback,
    onclose,
  }: {
    /** The one group to show. Absent: both. */
    purpose?: "give" | "keep" | undefined;
    /** The exhibits of the library, the one that the copy is of (null: all), and the one that the window was opened from. */
    exhibits?: readonly ExportExhibit[];
    only?: string | null;
    about?: string | null;
    /** Absent: everything goes, and there is no choice. */
    onchoose?: ((slug: string | null) => void) | undefined;
    onselecttier?: (t: QualityTier) => void;
    /** What the copy weighs, for the facts on each row. Null ⇒ facts are simply not shown; a row
     *  never invents a number. */
    probe?: ArchiveProbe | null;
    /** The quality of the copies to read. The working copy has no choice: it is always full quality. */
    tier?: QualityTier;
    /** Whether this browser can write to a folder at all (folder-backend's `folderSinkSupported`). */
    canFolder?: boolean;
    /** Where the website in a folder will be, as it is typed. */
    address?: string;
    /** True while the deposit bag is being built (the only row with a long in-place action). */
    depositing?: boolean;
    /** What hidden items and undecided versions do to a copy. Null until it is known. */
    toKnow?: ToKnow | null;
    onreview?: ((slug: string) => void) | undefined;
    onhidetoo?: ComponentProps<typeof PublishNotes>["onhidetoo"];
    onzip: () => void;
    /** The zip that holds only what visitors see. Absent ⇒ no row, as for the single file. */
    onvisitors?: (() => void) | undefined;
    /** Absent ⇒ the host cannot build one, so the row is not offered at all (never a broken button). */
    onsinglefile?: () => void;
    onfolderviewer: () => void;
    ondeposit?: () => void;
    /** Studio's own Save: the only copy that holds everything. */
    onsave?: () => void;
    onback: () => void;
    onclose: () => void;
  } = $props();

  /* WHY THE SINGLE-FILE ROW IS NEVER PRE-GREYED.
   *
   * The export's guard measures the copy that goes out, packed, and only the copy itself tells that size. The probe has
   * an estimate for the published tree, with tiles and linked images that this file does not hold. A row that is greyed
   * by the one would refuse what the other accepts, and the author could not appeal.
   *
   * So this row stays ENABLED and the guard answers with its own number. Its refusal names this row's sibling, "the
   * folder with the reader built in", so the author lands on the route that works rather than on a dead end (R6).
   *
   * The folder row IS greyed, and that is not the same call: `canFolder` is a capability
   * (`folderSinkSupported()`), not an estimate. It cannot be wrong about itself.
   */
  /** The working copy, at full quality: `zipBytes`, because a zip has no tiles and a website does. */
  const workingBytes = $derived(toKnow?.hidden.items.length ? null : probe?.tiers?.archival?.zipBytes ?? null); // the probe leaves hidden items out
  const visitorsBytes = $derived(probe?.tiers?.[tier]?.zipBytes ?? null);
  /** For each file that the quality changes. Text holds a file at 4/3 of its size, and only a website has tiles. */
  const sizeOf = (t: QualityTier): string => {
    const { zipBytes, publishedBytes } = probe!.tiers[t];
    return "about " + [...(onsinglefile ? [`${humanBytes(zipBytes * 4 / 3)} as .html`] : []), `${humanBytes(publishedBytes)} as a website`, ...(onvisitors ? [`${humanBytes(zipBytes)} as .archie.zip`] : [])].join(", ");
  };
  const stillHasThem = $derived(toKnow && stillHasThemText(toKnow.hidden));
  const elsewhere = $derived(toKnow?.elsewhere ?? []);
  const keeps = $derived(backupKeeps(exhibits.flatMap((e) => e.objects ?? [])));
  const lacks = $derived(depositLacks(exhibits.flatMap((e) => (only !== null && e.slug !== only ? [] : e.objects ?? []))));
  const leftOut = $derived(toKnow && depositLeavesOutText(toKnow.hidden));
</script>

<DialogHead title={purpose === "give" ? "Give it to somebody" : purpose === "keep" ? "Keep a copy" : "Export a copy"} {onback} {onclose} />
<p class="lede">Archie makes the copy on this computer and sends it nowhere. None of these changes your website.</p>
  <p class="lede">{FILES_LOSE}{#if purpose !== "give" && onsave}{" "}A backup keeps it.{/if}</p>

{#if onchoose && exhibits.length > 1}<ExportPart {exhibits} {only} {about} {onchoose} />{/if}
{#if purpose !== "keep"}
  <div class="rows" data-purpose="give">
    {#if !purpose}<h3>To give to somebody</h3>{/if}
    <PublishNotes {toKnow} among {onreview} {onhidetoo} onleave={onclose} />
    {#if onsinglefile}
      <button type="button" class="x-btn" data-export="single-file" data-available="true" onclick={onsinglefile}>
        <span class="x-title">Send it to somebody to read: one <code>.html</code> file</span>
        <span class="x-desc">They double-click it, and it opens in their browser. They need no internet, no account and no Archie, and they can't change your library. Search finds the notes of one exhibit at a time. It can be up to about {SINGLE_FILE_CAP_MB} MB.</span>
        {#if elsewhere.length > 0}<span class="x-reason">{elsewhere.length === 1 ? "1 item does" : `${elsewhere.length} items do`} not show in it, because Archie has no file of {elsewhere.length === 1 ? "it" : "them"}.</span>{/if}
      </button>
    {/if}
    <button type="button" class="x-btn" class:unavailable={!canFolder} data-export="folder-viewer"
      data-available={canFolder} disabled={!canFolder} onclick={onfolderviewer}>
      <span class="x-title">Make it a website: a folder with the reader built in</span>
      <span class="x-desc">The finished website as files, with no size limit. For a person who has a web host: it does not open with a double-click.</span>
      {#if !canFolder}
        <span class="x-reason">Not available in this browser: writing to a folder needs the desktop app or Chrome.</span>
      {/if}
    </button>
    {#if canFolder}<div class="of-folder"><SiteAddress bind:value={address} /></div>{/if}
    {#if onvisitors}
      <button type="button" class="x-btn" data-export="visitors" onclick={onvisitors}>
        <span class="x-title">Put it in a web page you already have: one <code>.archie.zip</code> file for visitors</span>
        <span class="x-desc">For a blog, a course page or a website. You upload the file, and the next screens give you the code for the page, and a link. It holds only what visitors see.</span>
        {#if visitorsBytes !== null}<span class="x-facts">about {humanBytes(visitorsBytes)}</span>{/if}
      </button>
    {/if}
    {#if probe && onselecttier}<QualityChoice {probe} {tier} {sizeOf} {onselecttier} />{/if}
    <button type="button" class="x-btn" data-export="zip" onclick={onzip}>
      <span class="x-title">Work on it together: a working copy, one <code>.archie.zip</code> file</span>
      <span class="x-desc">They open it in Archie, add notes, and send it back. Then choose “Add a colleague’s copy…” in the Library menu: their work comes in, and yours stays. So you can both work in the meantime. It is at full quality, and it holds earlier versions and deleted notes too, so it is not for visitors.{#if stillHasThem}{" "}{stillHasThem}{/if}</span>
      {#if workingBytes !== null}<span class="x-facts">about {humanBytes(workingBytes)}</span>{/if}
    </button>
  </div>
{/if}

{#if purpose !== "give" && (onsave || ondeposit)}
  <div class="rows" data-purpose="keep">
    {#if !purpose}<h3>To keep</h3>{:else if elsewhere.length > 0}<p class="lede" data-elsewhere>{elsewhereText(elsewhere)}</p>{/if}
    {#if onsave}
      <button type="button" class="x-btn" data-export="save" onclick={onsave}>
        <span class="x-title">A backup: save the whole library</span>
        <span class="x-desc">Your whole library, with all the private data in your files.{keeps && ` ${keeps}`} This is the same as Save. For a second copy, copy the saved file or folder to another disk.</span>
      </button>
    {/if}
    {#if ondeposit}
      <button type="button" class="x-btn" data-export="deposit" disabled={depositing} onclick={ondeposit}>
        <span class="x-title">{depositing ? "Building the deposit copy…" : "A deposit copy for an archive"}</span>
        <span class="x-desc">For a library or an archive that keeps your work for many years. Each file has a checksum, a number that shows later that the file did not change. The layout is BagIt, which many archives ask for. {DEPOSIT_HOLDS}{lacks && ` ${lacks}`}{#if leftOut}{" "}{leftOut}{/if}</span>
      </button>
    {/if}
  </div>
{/if}

<style>
  /* Tokens match Publish.svelte's paper surface — this component draws inside that scrim. */
  .rows { display: flex; flex-direction: column; gap: var(--space-3); }
  .rows + .rows { margin-top: var(--space-5); }
  h3 { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 600; color: var(--ink-paper-muted); margin: 0; }
  .x-btn { display: flex; flex-direction: column; gap: var(--space-1); text-align: left; cursor: pointer; padding: var(--space-3) var(--space-4); background: transparent; border: 1px solid var(--border-paper); border-radius: var(--radius-md); }
  .x-btn:hover:not(:disabled) { background: var(--surface-paper-hover); }
  .x-btn:disabled { cursor: default; opacity: 1; }
  /* Unavailable stays VISIBLE and QUIET — muted, never red, never shouting (spec LD5). The reason is
     the row's own sentence, so an author who cannot take a route still learns what it was. */
  .of-folder { padding: 0 var(--space-4) var(--space-3); }
  .unavailable > :not(.x-reason) { opacity: 0.6; }
  .x-title { font-family: var(--font-ui); font-size: var(--text-note); color: var(--ink-paper-primary); }
  .x-desc { font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.5; color: var(--ink-paper-secondary); }
  .x-facts { font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-paper-muted); }
  .x-reason { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.45; color: var(--ink-paper-primary); }
</style>
