<script lang="ts">
/**
 * @surface scrimmed
 * @composes standalone
 * @variants open
 * @constraint modal — focus trap + Esc, on the shared dismissal ladder
 */
  // Whether it costs something and who sees the pictures (LICENSE; nothing leaves before an act of the person). Then what
  // Archie reports about itself: the storage it uses, and imports that were slow for a reason. It is not named
  // Settings, because nothing here can be set. The one act is to remove media that nothing uses. Nothing here
  // edits authored content either: rights and metadata stay on the library and exhibit screens.
  import DialogHead from "./DialogHead.svelte";
  import { scrimmed, trapFocus } from "./modality.svelte";
  import { storageQuota, formatBytes, refreshQuota } from "./storage-quota.svelte.js";
  import type { Snippet } from "svelte";

  let {
    onclose,
    /** The row for the media that nothing uses. Absent where Archie removes none. */
    unusedMedia,
    /** What the app counted at runtime. Both worker paths swallow their failures by design, so this number is the only
     *  sign that the imports are slow for a reason. */
    diagnostics,
  }: {
    onclose: () => void;
    unusedMedia?: Snippet | undefined;
    diagnostics: () => { bakeFallbacks: number };
  } = $props();

  const slow = $derived(diagnostics().bakeFallbacks); // read once: it moves only when an import runs
  void refreshQuota(); // the figure is the size now, not at the last save
</script>

<div class="canvas-scrim" role="presentation" onclick={onclose}></div>
<div class="dialog canvas-dialog" role="dialog" aria-modal="true" aria-label="About this app" tabindex="-1"
  use:scrimmed={{ onClose: onclose }} onkeydown={trapFocus}>
  <DialogHead title="About this app" {onclose} />
  <p>Archie is free, and its code is open. Your pictures stay on your computer until you send or publish them.</p>

  <div class="rows">
    <!-- No limit beside it: the limit a browser reports is not the real one
         (docs/research/browser-storage-quota.md). No row when there is no figure, as in the desktop app. -->
    {#if storageQuota.usage !== null}
      <div class="row readonly">
        <div class="r-label">
          <span class="r-title">Stored on this device</span>
          <span class="r-desc">Everything Archie keeps in this browser.</span>
        </div>
        <span class="r-value">{formatBytes(storageQuota.usage)}</span>
      </div>
    {/if}
    {@render unusedMedia?.()}
    {#if slow > 0}
      <div class="row readonly">
        <div class="r-label">
          <span class="r-title">Pictures added the slow way</span>
          <span class="r-desc">They are complete, but Archie needed longer for them than it should. Please report this number.</span>
        </div>
        <span class="r-value">{slow}</span>
      </div>
    {/if}
  </div>
</div>

<style>
  .dialog { width: min(38rem, calc(100vw - var(--space-6))); }

  p { margin: 0 0 var(--space-4); font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.5; color: var(--ink-paper-primary); }
  .rows { margin-block: var(--space-2) var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); }

  .row { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-5); }
  .r-label { display: flex; flex-direction: column; gap: var(--space-1); }
  .r-title { font-family: var(--font-ui); font-size: var(--text-note); color: var(--ink-paper-primary); }
  .r-desc { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.5; color: var(--ink-paper-secondary); }
  .r-value { font-variant-numeric: tabular-nums; font-size: var(--text-note); color: var(--ink-paper-secondary); white-space: nowrap; }

</style>
