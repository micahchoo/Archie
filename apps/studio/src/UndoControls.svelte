<script lang="ts">
  // Undo and Redo in the editor. Undo takes back the newest act, on a note or on something else, and names it. What it
  // does is stored like any edit; what can still be undone is remembered for one visit only (Archie-69a6, 2026-07-28).
  // The limit is said where it is asked for, on the buttons and in the shortcuts help, not on the image's own row.
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import { shownKeys } from "@render/core";

  let { newest, canRedo, redoesNotes = true, undoAt = "", redoAt = "", onundo, onredo }: {
    /** The act that Undo takes back: "note change", or what was done, as a sentence. */
    newest: string | null;
    canRedo: boolean;
    /** Not something else, such as a section that was moved. */
    redoesNotes?: boolean;
    /** The item whose notes the press changes, when it is not the one on the screen. */
    undoAt?: string;
    redoAt?: string;
    onundo: () => void;
    onredo: () => void;
  } = $props();
  const on = (item: string) => (item ? ` on “${item}”` : "");
  const undoes = $derived(newest === null || newest === "note change" ? `Undo note change${on(undoAt)}` : `Undo: ${newest}`);
  const redoes = $derived(redoesNotes ? `Redo note change${on(redoAt)}` : "Redo the last change");
</script>

<div class="undo-controls" role="group" aria-label="Edit history">
  <button type="button" disabled={newest === null} onclick={onundo} aria-label={undoes} title={`${undoes} (${shownKeys("⌘Z")}), until you reload Archie`}><Icon of={icon.undo} /></button>
  <button type="button" disabled={!canRedo} onclick={onredo} aria-label={redoes} title={`${redoes} that you undid (${shownKeys("⇧⌘Z")})`}><Icon of={icon.redo} /></button>
</div>

<style>
  .undo-controls { display: flex; align-items: center; }
  button {
    min-width: 32px; min-height: 32px; padding: 0; background: none; border: none; border-radius: var(--radius-sm);
    font-size: 1.25rem; line-height: 1; color: var(--ink-canvas-primary); cursor: pointer;
  }
  button:hover:not(:disabled) { background: var(--surface-canvas-overlay); }
</style>
