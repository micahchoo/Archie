<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface {chrome}
 * @composes {standalone — App, above the header of every place}
 * @variants {not stored, bound copy behind, folder changed by someone else}
 * @constraint {the one place that says why a save failed and what to do; SafetyState only says that it did}
 */
  import type { Snippet } from "svelte";
  import type { FolderStop } from "./binding-store.svelte.js";

  let { freeSpace, unstored, mirror, stopped, bound, busy, onretry, ondownload, onrecover, ondismiss }: {
    /** For a device with no space left: how the author can make some. */
    freeSpace?: Snippet | false | undefined;
    /** Why Archie's own store does not have the last changes, or null when it has them. */
    unstored: string | null;
    /** What is wrong with the bound copy. Said only when the store has the work: that comes first. */
    mirror: string;
    stopped: FolderStop | null;
    bound: boolean;
    busy: boolean;
    /** False when it did not run to its end, because a dialog asks something first. */
    onretry: () => Promise<boolean>;
    ondownload: () => void;
    onrecover: () => void;
    /** Absent while something still waits to be written. */
    ondismiss?: (() => void) | undefined;
  } = $props();

  let failedAgain = $state(false); // without a word about it, a retry that fails looks like a button that does nothing
  async function retry() {
    failedAgain = false;
    failedAgain = await onretry(); // seen only while there is still a problem
  }
</script>

<div class="save-problem" class:unstored={unstored !== null}>
  <p role="alert"><span class="glyph" aria-hidden="true"><Icon of={icon.alert} /></span> {failedAgain ? "That did not work. " : ""}{unstored !== null ? `${unstored} Until then, a reload loses your last changes.` : mirror}</p>
  <span class="acts">
    <button type="button" class="btn btn-ghost" disabled={busy} onclick={retry}>{stopped === "changed" && unstored === null ? "Overwrite the folder" : "Try again"}</button>
    {#if unstored !== null}
      <button type="button" class="btn btn-ghost" disabled={busy} onclick={ondownload}>Download a copy</button>
      {#if freeSpace}{@render freeSpace()}{/if}
    {:else}
      {#if bound}<button type="button" class="btn btn-ghost" disabled={busy} onclick={onrecover}>Save as a new library</button>{/if}
      {#if ondismiss}<button type="button" class="dismiss" onclick={ondismiss} aria-label="Dismiss"><Icon of={icon.close} /></button>{/if}
    {/if}
  </span>
</div>

<style>
  /* In view however far the library is scrolled. Below the modals (40). */
  .save-problem {
    position: sticky; top: 0; z-index: 30; flex: none;
    display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4);
    padding: var(--space-2) var(--space-5);
    background: var(--surface-canvas-raised); border-bottom: 1px solid var(--border-canvas-emphasis);
  }
  p { flex: 1 1 24rem; margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-canvas-primary); }
  .glyph { color: var(--semantic-warning); }
  .unstored .glyph { color: var(--semantic-error); }
  .acts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
  .btn { padding: var(--space-1) var(--space-3); }
  .btn:disabled { opacity: 0.5; cursor: default; }
  .dismiss { cursor: pointer; background: none; border: none; padding: 6px var(--space-2); font: inherit; color: var(--ink-canvas-secondary); }
  .dismiss:hover { color: var(--ink-canvas-primary); }
</style>
