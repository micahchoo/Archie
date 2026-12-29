<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import type { More } from "./undo-line.svelte.js";
  import * as icon from "@render/svelte/icons";
/**
 * @surface canvas
 * @constraint one line in a band of its host (the overview's band, the editor's status strip), never over the media
 */
  // What was just removed or changed, and the way back. It has no clock: it stays until the author undoes it,
  // dismisses it or leaves the exhibit, because after that nothing brings the old state back.
  let { message, more = [], onundo, ondismiss }: { message: string; more?: readonly More[]; onundo?: (() => void) | undefined; ondismiss: () => void } = $props();
  const uid = $props.id();
</script>

<p class="note">
  <span id="{uid}-what">{message}{#each more as m}{" "}{m.text}{" "}{#if m.href}<a class="text-link" href={m.href}>{m.label}</a>{:else}<button type="button" class="text-link" onclick={m.run}>{m.label}</button>{/if}{/each}</span>
  {#if onundo}<button type="button" class="undo" data-undo aria-describedby="{uid}-what" onclick={onundo}>Undo</button>{/if}
  <button type="button" class="dismiss" onclick={ondismiss} aria-label="Dismiss" title="Dismiss"><Icon of={icon.close} /></button>
</p>

<style>
  .note { display: flex; align-items: center; gap: var(--space-3); margin: 0; min-width: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-canvas-primary); }
  .note > span { overflow-wrap: anywhere; }
  .note button { flex: none; cursor: pointer; }
  .undo { font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; padding: var(--space-1) var(--space-3); background: var(--surface-canvas-raised); color: var(--ink-canvas-primary); border: 1px solid var(--accent); border-radius: var(--radius-sm); transition: background 160ms ease; }
  .undo:hover { background: var(--surface-canvas-overlay); }
  .dismiss { min-width: 24px; min-height: 24px; background: none; border: none; font-size: var(--text-ui-xs); color: var(--ink-canvas-secondary); }
  .dismiss:hover { color: var(--ink-canvas-primary); }
</style>
