<script lang="ts">
/**
 * @surface {dialog}
 * @composes {ReadingsEditor, modality helper}
 * @variants {open}
 * @constraint {single-scrim invariant; scrim-click + Esc + focus trap/return via shared modality helper}
 */
  // The lesson is open until the first reading exists, then it folds (Archie-455a: dismissible and
  // remembered), as in NarrativeEditor. What is left at the top is the author's own work.
  // Editing itself is ReadingsEditor.
  import { untrack } from "svelte";
  import type { Reading } from "@render/core";
  import ReadingsEditor from "./ReadingsEditor.svelte";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";

  let { readings, removed, onchange, onremove, onundoremove, onadd, onclose }: {
    readings: Reading[];
    removed: { reading: Reading; at: number; noteIds: readonly string[] } | null;
    onremove: (reading: Reading) => void;
    onundoremove: () => void;
    onchange: (next: Reading[]) => void;
    /** A newly-added reading's id — the caller may make it the active filter. */
    onadd?: (id: string) => void;
    onclose: () => void;
  } = $props();
  const noneAtOpen = untrack(() => readings.length === 0);
</script>

<div class="scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div class="dialog" role="dialog" aria-modal="true" aria-label="Readings" tabindex="-1"
  use:scrimmed={{ onClose: onclose }} onkeydown={trapFocus}>
  <button class="x" onclick={onclose} aria-label="Close">×</button>
  <header>
    <h2>Readings</h2>
    <details open={noneAtOpen}>
    <summary>What is a reading?</summary>
    <p class="lede">
      A reading is one interpretation of what's in this exhibit — for example, a <em>Cipher</em>
      reading beside a <em>Hoax</em> reading. Competing readings sit side by side and are never merged.
    </p>
    <ul class="points">
      <li>A note belongs to one reading, or it is a general note. Visitors see
        <strong>general notes</strong> under every reading.</li>
      <li>If you remove a reading, its notes become general notes.</li>
    </ul>
    </details>
  </header>
  <div class="body">
    <ReadingsEditor {readings} {removed} {onchange} {onremove} {onundoremove} {onadd} />
  </div>
  <div class="actions"><button type="button" class="done soft-btn" onclick={onclose}>Done</button></div>
</div>

<style>
  .scrim { position: fixed; inset: 0; background: rgba(59,49,56,0.58); z-index: 40; }
  .dialog {
    position: fixed; z-index: 41; top: 50%; left: 50%; transform: translate(-50%, -50%);
    width: min(38rem, calc(100vw - var(--space-8))); max-height: 86vh; overflow-y: auto; box-sizing: border-box;
    background: var(--surface-canvas-raised); color: var(--ink-paper-primary);
    border: none; border-radius: var(--radius-lg); padding: var(--space-6);
    box-shadow: var(--shadow-lift-mid);
  }
  .x { position: absolute; top: var(--space-4); right: var(--space-4); cursor: pointer; background: none; border: none; font-family: var(--font-display); font-size: 1.3rem; line-height: 1; color: var(--ink-paper-muted); padding: 0 var(--space-1); transition: color 160ms ease; }
  .x:hover { color: var(--ink-paper-primary); }
  header { margin-bottom: var(--space-4); }
  h2 { font-family: var(--font-display); font-size: 1.75rem; font-weight: 400; line-height: 1.2; margin: 0 0 var(--space-2); color: var(--ink-paper-primary); }
  summary { cursor: pointer; width: fit-content; min-height: 24px; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  summary:hover { color: var(--accent-2); }
  .lede { font-family: var(--font-body); font-size: 1.0625rem; line-height: 1.6; color: var(--ink-paper-secondary); margin: var(--space-2) 0 var(--space-3); }
  .lede em { font-style: italic; color: var(--ink-paper-primary); }
  .points { margin: 0; padding-left: var(--space-5); display: flex; flex-direction: column; gap: var(--space-2); }
  .points li { font-family: var(--font-body); font-size: 0.9rem; line-height: 1.6; color: var(--ink-paper-secondary); }
  .points strong { font-weight: 600; color: var(--ink-paper-primary); }
  .body { border-top: 1px solid var(--border-canvas); }
  .actions { display: flex; justify-content: flex-end; margin-top: var(--space-4); }
  .done { font-size: 0.8125rem; letter-spacing: 0.06em; padding: var(--space-2) var(--space-4); }
</style>
