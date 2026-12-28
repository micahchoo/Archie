<script lang="ts">
  // Undo and Redo for notes. Undo is session-scoped by decision (Archie-69a6, 2026-07-28): the stack is memory,
  // and the append-only log (ADR-0003) is the only durable thing. undo.test.ts pins the property ("THE BOUNDARY").
  // The limit is said where it is asked for, on the buttons and in the shortcuts help, not on the image's own row.
  let { canUndo, canRedo, onundo, onredo }: {
    canUndo: boolean;
    canRedo: boolean;
    onundo: () => void;
    onredo: () => void;
  } = $props();
</script>

<div class="undo-controls" role="group" aria-label="Note history">
  <button type="button" disabled={!canUndo} onclick={onundo} aria-label="Undo note change" title="Undo the last note change (⌘Z), until you reload Archie"><span aria-hidden="true">↶</span></button>
  <button type="button" disabled={!canRedo} onclick={onredo} aria-label="Redo note change" title="Redo a note change you undid (⇧⌘Z)"><span aria-hidden="true">↷</span></button>
</div>

<style>
  .undo-controls { display: flex; align-items: center; }
  button {
    min-width: 32px; min-height: 32px; padding: 0; background: none; border: none; border-radius: var(--radius-sm);
    font-size: 1.25rem; line-height: 1; color: var(--ink-canvas-primary); cursor: pointer;
  }
  button:hover:not(:disabled) { background: var(--surface-canvas-overlay); }
  button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 1px; }
  button:disabled { opacity: 0.32; cursor: default; }
</style>
