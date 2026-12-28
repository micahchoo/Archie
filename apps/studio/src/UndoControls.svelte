<script lang="ts">
  // Undo and Redo in the editor. Undo takes back the newest act, on a note or on something else, and names it. What it
  // does is stored like any edit; what can still be undone is remembered for one visit only (Archie-69a6, 2026-07-28).
  // The limit is said where it is asked for, on the buttons and in the shortcuts help, not on the image's own row.
  let { newest, canRedo, onundo, onredo }: {
    /** The act that Undo takes back: "note change", or what was done, as a sentence. */
    newest: string | null;
    canRedo: boolean;
    onundo: () => void;
    onredo: () => void;
  } = $props();
  const undoes = $derived(newest === null || newest === "note change" ? "Undo note change" : `Undo: ${newest}`);
</script>

<div class="undo-controls" role="group" aria-label="Edit history">
  <button type="button" disabled={newest === null} onclick={onundo} aria-label={undoes} title={`${undoes} (⌘Z), until you reload Archie`}><span aria-hidden="true">↶</span></button>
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
