<script lang="ts">
/**
 * @surface scrimmed
 * @composes standalone
 * @variants open
 * @constraint modal — focus trap + Esc, on the shared dismissal ladder
 */
  // What Archie reports about itself: the storage it uses and what it decided at runtime. It is not named
  // Settings, because nothing here can be changed. Nothing here edits authored content either: rights and
  // metadata stay on the library and exhibit screens.
  import { scrimmed, trapFocus } from "./modality.svelte";
  import { storageQuota, formatBytes, refreshQuota } from "./storage-quota.svelte.js";

  let {
    onclose,
    /** Diagnostics: READ-ONLY. These are what the app decided at runtime, not knobs.
     *  A slider over `POOL_MAX` invites an author to tune something whose correct value is a
     *  hardware fact, and .claude/rules/perf-measure-the-flow.md is the record of what happens
     *  when a pool is sized against the wrong model. */
    diagnostics,
  }: {
    onclose: () => void;
    diagnostics: () => {
      /** Workers this machine will actually use for the ingest bake. */
      bakeWorkers: number;
      /** How many bakes fell back to the main thread. Non-zero is the ONLY visible sign of a
       *  silent degradation — both worker paths swallow their failures by design. */
      bakeFallbacks: number;
      /** Whether the publish-time DZI slice pool can run here at all. */
      tilePoolAvailable: boolean;
      /** Deep Zoom tile edge, in px. */
      dziTileSize: number;
    };
  } = $props();

  // Read once per open, not per render: these are runtime facts that only move when work runs, and a
  // live-polling readout would be a spinner pretending to be information.
  const d = $derived(diagnostics());
  void refreshQuota(); // the figure is the size now, not at the last save
</script>

<div class="scrim" role="presentation" onclick={onclose}></div>
<div class="dialog" role="dialog" aria-modal="true" aria-label="About this app" tabindex="-1"
  use:scrimmed={{ onClose: onclose }} onkeydown={trapFocus}>
  <h2>About this app</h2>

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

    <div class="row readonly">
      <div class="r-label">
        <span class="r-title">Import workers</span>
        <span class="r-desc">How many images Archie prepares at once when you add them.</span>
      </div>
      <span class="r-value">{d.bakeWorkers}</span>
    </div>

    <div class="row readonly">
      <div class="r-label">
        <span class="r-title">Fell back to the slow path</span>
        <span class="r-desc">
          When a worker can't start, Archie still finishes the import — just slower, and without
          saying so. This is the count since the app opened. Anything other than zero is worth
          reporting.
        </span>
      </div>
      <span class="r-value" class:warn={d.bakeFallbacks > 0}>{d.bakeFallbacks}</span>
    </div>

    <div class="row readonly">
      <div class="r-label">
        <span class="r-title">Publish tiling</span>
        <span class="r-desc">Large images are cut into {d.dziTileSize} px tiles so the viewer loads only what's on screen.</span>
      </div>
      <span class="r-value">{d.tilePoolAvailable ? "In parallel" : "One at a time"}</span>
    </div>
  </div>

  <div class="actions">
    <button type="button" class="ghost" onclick={onclose}>Close</button>
  </div>
</div>

<style>
  .scrim { position: fixed; inset: 0; background: rgba(26, 60, 35, 0.28); z-index: 100; }
  .dialog {
    position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%); z-index: 101;
    width: min(38rem, calc(100vw - var(--space-6))); display: flex; flex-direction: column;
    gap: var(--space-5); padding: var(--space-6);
    background: var(--surface-paper-card); border-radius: var(--radius-lg);
    box-shadow: 0 24px 60px rgba(26, 60, 35, 0.22);
    /* The Publish surface shipped without these and could not be scrolled at all once a fourth card
       crossed the viewport — fixed + transform-centred means overflow leaves BOTH edges unreachable.
       Any new dialog gets them from the start. */
    max-height: calc(100vh - var(--space-8)); overflow-y: auto; overscroll-behavior: contain;
  }
  h2 { font-family: var(--font-display); font-size: 1.5rem; margin: 0; color: var(--ink-paper-primary); }

  .rows { display: flex; flex-direction: column; gap: var(--space-3); }

  .row { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-5); }
  .r-label { display: flex; flex-direction: column; gap: var(--space-1); }
  .r-title { font-family: var(--font-body); font-size: 0.98rem; color: var(--ink-paper-primary); }
  .r-desc { font-family: var(--font-body); font-size: 0.85rem; line-height: 1.5; color: var(--ink-paper-secondary); }
  .r-value { font-variant-numeric: tabular-nums; font-size: 0.98rem; color: var(--ink-paper-secondary); white-space: nowrap; }
  .r-value.warn { color: var(--ink-paper-primary); font-weight: 600; }

  .actions { display: flex; justify-content: flex-end; gap: var(--space-3); }
  .ghost {
    background: none; border: 1px solid var(--border-paper); cursor: pointer;
    padding: var(--space-2) var(--space-4); border-radius: var(--radius-md);
    font: inherit; font-size: 0.95rem; color: var(--ink-paper-secondary);
  }
  .ghost:hover { color: var(--ink-paper-primary); border-color: var(--accent); }
</style>
