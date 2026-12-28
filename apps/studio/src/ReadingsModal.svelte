<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface {dialog}
 * @composes {ReadingsEditor, modality helper}
 * @variants {open}
 * @constraint {single-scrim invariant; scrim-click + Esc + focus trap/return via shared modality helper}
 */
  // The lesson is open until the first reading exists, then it folds (Archie-455a: dismissible and
  // remembered). What is left at the top is the author's own work.
  // Editing itself is ReadingsEditor.
  import { untrack } from "svelte";
  import type { Reading } from "@render/core";
  import ReadingsEditor from "./ReadingsEditor.svelte";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";

  let { readings, removed, onchange, onremove, onundoremove, onadd, onclose }: {
    readings: Reading[];
    removed: { reading: Reading; at: number; notes: { ids: readonly string[] } } | null;
    onremove: (reading: Reading) => void;
    onundoremove: () => void;
    onchange: (next: Reading[]) => void;
    /** A newly-added reading's id — the caller may make it the active filter. */
    onadd?: (id: string) => void;
    onclose: () => void;
  } = $props();
  const noneAtOpen = untrack(() => readings.length === 0);
</script>

<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div class="dialog canvas-dialog" role="dialog" aria-modal="true" aria-label="Readings" tabindex="-1"
  use:scrimmed={{ onClose: onclose }} onkeydown={trapFocus}>
  <div class="head">
    <h2>Readings</h2>
    <button type="button" class="close-x" onclick={onclose} aria-label="Close"><Icon of={icon.close} /></button>
  </div>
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
  <div class="body">
    <ReadingsEditor {readings} {removed} {onchange} {onremove} {onundoremove} {onadd} />
  </div>
  <div class="actions"><button type="button" class="done soft-btn" onclick={onclose}>Done</button></div>
</div>

<style>
  .dialog { width: min(38rem, calc(100vw - var(--space-8))); }
  summary { cursor: pointer; width: fit-content; min-height: 24px; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  summary:hover { color: var(--accent-2); }
  .lede em { font-style: italic; color: var(--ink-paper-primary); }
  .points { margin: 0; padding-left: var(--space-5); display: flex; flex-direction: column; gap: var(--space-2); }
  .points li { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.6; color: var(--ink-paper-secondary); }
  .points strong { font-weight: 600; color: var(--ink-paper-primary); }
  .body { margin-top: var(--space-4); border-top: 1px solid var(--border-canvas); }
  .done { font-size: var(--text-ui-xs); padding: var(--space-2) var(--space-4); }
</style>
