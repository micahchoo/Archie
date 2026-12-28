<script lang="ts">
/**
 * @surface chrome
 * @composes standalone
 * @variants {corner, inline}
 * @constraint {renders only when storage is full; corner: position fixed out of flow}
 */
  // Says that storage is full, and nothing before that. The browser's reported quota is a privacy constant
  // (`usage + 10 GiB`, docs/research/browser-storage-quota.md), so "nearly full" cannot be known; a write
  // that failed can. The amount in use is in About this app.
  import { storageQuota, formatBytes, refreshQuota } from "./storage-quota.svelte.js";

  const POLL_MS = 60_000;

  /** `inline`: a line in the editor's status strip, whose lower right corner holds the note form. */
  let { inline = false }: { inline?: boolean } = $props();

  const full = $derived(storageQuota.level === "critical");
  const usage = $derived(storageQuota.usage);

  // Space can be freed outside Archie's own saves (another tab, the browser's settings), so look again
  // while the message is up. App re-reads on every save-queue drain. `refreshQuota` never throws.
  $effect(() => {
    if (!full) return;
    const t = setInterval(() => void refreshQuota(), POLL_MS);
    return () => clearInterval(t);
  });
</script>

{#if full}
  <!-- The strip is a status region already. -->
  <div class="storage-bar" class:inline role={inline ? undefined : "status"}>
    <span class="figure">Storage on this device is full — the import stopped.</span>
    <span class="consequence">
      Free some space{usage !== null ? ` (Archie holds ${formatBytes(usage)})` : ""}, then add the files again.
    </span>
  </div>
{/if}

<style>
  /* A CORNER CHIP, not a full-width strip — it must cost the canvas nothing. `position: fixed` keeps
     it out of flow (`.app` reserves NO space), and it must be visible without scrolling: `.app` is
     `height: 100vh` / `overflow: visible` with a `flex: 0 0 auto` main, so the VIEWPORT is the
     scroller and a flow-positioned child lands at the bottom of the DOCUMENT (measured: 1568px of
     content in an 800px viewport). Bottom-RIGHT because import/save notes surface at the footer's
     left, and the chip must never sit on one. z-index 20 stays below the modal/overlay band
     (40–110, dialogs at 9996+) — an open dialog covers this, never the reverse. */
  .storage-bar {
    position: fixed;
    right: var(--space-3); bottom: var(--space-3);
    z-index: 20;
    max-width: 220px;
    padding: var(--space-2);
    border-radius: 6px;
    background: color-mix(in srgb, var(--surface-canvas-raised) 88%, transparent);
    border: 1px solid var(--border-canvas);
    font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.25;
    display: flex; flex-direction: column; gap: 3px;
    pointer-events: none; /* never an obstacle to a click on what is beneath */
  }
  .inline { position: static; max-width: none; padding: 0; border: none; background: none; font: inherit; }
  .figure { color: var(--semantic-error); font-weight: 600; letter-spacing: 0.02em; }
  .consequence { color: var(--ink-canvas-secondary); font-weight: 400; text-wrap: balance; }
</style>
