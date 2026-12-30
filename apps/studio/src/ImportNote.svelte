<script lang="ts">
  // How something ended, on one line: a tick or a warning sign, the message in full, and what to do with it.
  // The bar around it is the live region.
  import type { Snippet } from "svelte";
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";

  let { message, ok, freeSpace, opens, act, onopen, onundo, ondismiss }: {
    message: string;
    ok: boolean;
    /** For a message that asks for space: how the author can make some. */
    freeSpace?: Snippet | false | undefined;
    /** The exhibit that the message is about, when it is said somewhere else. */
    opens?: string;
    /** What the button says when it does not open an exhibit. */
    act?: string;
    onopen?: () => void;
    /** Take back what the message tells. */
    onundo?: (() => void) | undefined;
    ondismiss?: (() => void) | undefined;
  } = $props();

  /** The message that had an Undo. Its button keeps its room when a newer act takes the Undo away: a line that
   *  wraps in another way has another height, and the picture below it would move under the hand that draws. */
  let roomFor = $state<string>();
  $effect(() => { if (onundo) roomFor = message; });
</script>

<p class="import-note" class:problem={!ok}>
  <span class="glyph" aria-hidden="true"><Icon of={ok ? icon.check : icon.alert} /></span>
  <span class="body">
    <span class="message">{message}</span>
    {#if onopen}<button type="button" class="open" onclick={onopen}>{act ?? `Open “${opens}”`}</button>{/if}
    {#if onundo || roomFor === message}<button type="button" class="open" data-undo={onundo ? "" : undefined} style:visibility={onundo ? undefined : "hidden"} onclick={onundo}>Undo</button>{/if}
    {#if freeSpace}{@render freeSpace()}{/if}
  </span>
  {#if ondismiss}<button type="button" class="dismiss" data-one-press onclick={ondismiss} aria-label="Dismiss"><Icon of={icon.close} /></button>{/if}
</p>

<style>
  .import-note { flex: 1; display: flex; align-items: baseline; gap: var(--space-3); margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-canvas-primary); }
  .glyph { flex: none; color: var(--accent); }
  .problem .glyph { color: var(--semantic-warning); }
  /* Wraps, never cut: what to do about a problem is at the end of its message. */
  .body { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-1) var(--space-3); }
  .message { flex: 1 1 14rem; overflow-wrap: anywhere; }
  button { flex: none; cursor: pointer; background: none; border: none; padding: 0 var(--space-1); font: inherit; color: var(--ink-canvas-primary); }
  .open { padding: 0; text-align: start; text-decoration: underline; text-underline-offset: 3px; }
  .dismiss { font-size: var(--text-ui-xs); color: var(--ink-canvas-muted); }
  .dismiss:hover { color: var(--ink-canvas-primary); }
</style>
