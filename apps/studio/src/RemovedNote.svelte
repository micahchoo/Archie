<script lang="ts">
/**
 * @surface canvas
 * @constraint one line in a band of its host (the overview's band, the editor's status strip), never over the media
 */
  // What was just removed, and the way back. It has no clock: it stays until the author undoes it, dismisses it
  // or leaves the exhibit, because after that nothing brings the thing back.
  let { message, onundo, ondismiss }: { message: string; onundo: () => void; ondismiss: () => void } = $props();
  // The button that removed the thing is often gone with it, so the keyboard continues here.
  let undoEl = $state<HTMLButtonElement>();
  $effect(() => { void message; undoEl?.focus({ preventScroll: true }); });
  const uid = $props.id();
</script>

<p class="removed">
  <span id="{uid}-what">{message}</span>
  <button type="button" class="undo" bind:this={undoEl} aria-describedby="{uid}-what" onclick={onundo}>Undo</button>
  <button type="button" class="dismiss" onclick={ondismiss} aria-label="Dismiss" title="Dismiss">✕</button>
</p>

<style>
  .removed { display: flex; align-items: center; gap: var(--space-3); margin: 0; min-width: 0; font-family: var(--font-body); font-size: 0.9rem; line-height: 1.4; color: var(--ink-canvas-primary); }
  .removed > span { overflow-wrap: anywhere; }
  .removed button { flex: none; cursor: pointer; }
  .undo { font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; padding: var(--space-1) var(--space-3); background: var(--surface-canvas-raised); color: var(--ink-canvas-primary); border: 1px solid var(--accent); border-radius: var(--radius-sm); transition: background 160ms ease; }
  .undo:hover { background: var(--surface-canvas-overlay); }
  .dismiss { min-width: 24px; min-height: 24px; background: none; border: none; font-size: var(--text-ui-xs); color: var(--ink-canvas-secondary); }
  .dismiss:hover { color: var(--ink-canvas-primary); }
</style>
