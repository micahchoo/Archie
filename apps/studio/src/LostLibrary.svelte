<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import type { LostLibrary } from "./had-library.js";
  import { isTauri } from "./tauri-fs.js";
/**
 * @surface {chrome}
 * @composes {standalone — App, above the library page}
 * @constraint {only when this browser had a library with an exhibit of the person's and its store is empty now; it stays until it is dismissed or an exhibit is here}
 */
  let { lost, onopenfile, onopenfolder, ondismiss }: { lost: LostLibrary; onopenfile: () => void; /** Where the browser can open a folder. */ onopenfolder: (() => void) | undefined; ondismiss: () => void } = $props();
</script>

<div class="lost" role="alert">
  <span class="alert" aria-hidden="true"><Icon of={icon.alert} /></span>
  <p>
    {isTauri() ? "Archie had a library on this computer, and it is no longer there." : "Archie had a library in this browser, and the browser no longer has it."}
    {lost.savedTo ? `You saved it to the ${lost.savedTo.kind} “${lost.savedTo.name}”. Open that to go on.` : "If you saved it to a file, open that file to go on."}
  </p>
  <button type="button" class="btn btn-ghost" onclick={onopenfile}>Open a library file…</button>
  {#if onopenfolder}<button type="button" class="btn btn-ghost" onclick={onopenfolder}>Open a library folder…</button>{/if}
  <button type="button" class="dismiss" onclick={ondismiss} aria-label="Dismiss" title="Dismiss"><Icon of={icon.close} /></button>
</div>

<style>
  .lost {
    display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); flex: none; padding: var(--space-2) var(--space-5);
    background: var(--surface-canvas-raised); border-bottom: 1px solid var(--border-canvas-emphasis);
    font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-canvas-primary);
  }
  p { flex: 1 1 20rem; margin: 0; overflow-wrap: anywhere; }
  .btn { padding: var(--space-1) var(--space-3); }
  .alert { color: var(--semantic-error); }
  .dismiss { min-width: 24px; min-height: 24px; background: none; border: none; cursor: pointer; font-size: var(--text-ui-xs); color: var(--ink-canvas-secondary); }
  .dismiss:hover { color: var(--ink-canvas-primary); }
</style>
