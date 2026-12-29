<script lang="ts">
/**
 * @surface dialog
 * @composes standalone
 * @variants {open}
 * @constraint {generated from shortcut registry — never hand-maintained}
 */
  // The `?` cheat-sheet — an overlay GENERATED from the shortcut registry (never hand-maintained,
  // so it can't drift from the wired handlers). Curator voice; "curator's study" paper card over a dark scrim.
  import { shownKeys } from "@render/core";
  import { SHORTCUTS, SHORTCUT_GROUPS, type Shortcut } from "./shortcut-list.js";
  // Scrimmed surface via the shared helper (Archie-5968): scrim-click + Esc + focus trap/return. Esc
  // itself arrives through App's global keydown → modality.handleEsc (the ? key also toggles it there).
  import { TEXT_SIGNS } from "./text-signs.js";
  import DialogHead from "./DialogHead.svelte";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";

  import { viewPrefs } from "./view-prefs.svelte.js";

  let { onclose }: { onclose: () => void } = $props();

  const byGroup = (g: Shortcut["group"]) => SHORTCUTS.filter((s) => s.group === g);
  // Split a display string ("[ ]", "← →", "⌘S") into its individual key caps.
  const caps = (keys: string) => shownKeys(keys).split(" ").filter(Boolean);
</script>

<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div class="dialog canvas-dialog" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" tabindex="-1"
  use:scrimmed={{ onClose: onclose }} onkeydown={trapFocus}>
  <DialogHead title="Keyboard shortcuts" {onclose} />
  <div class="groups">
    {#each SHORTCUT_GROUPS as g}
      <section>
        <h3>{g}</h3>
        <dl>
          {#each byGroup(g) as s}
            <div class="row">
              <dt>{#each caps(s.keys) as c}<kbd>{c}</kbd>{/each}</dt>
              <dd>{s.label}</dd>
            </div>
          {/each}
        </dl>
      </section>
    {/each}
    <section>
      <h3>Signs for a format in a text</h3>
      <dl>
        {#each TEXT_SIGNS as { typed, makes } (typed)}
          <div class="row">
            <dt class="typed"><code>{typed}</code></dt>
            <dd>{makes}</dd>
          </div>
        {/each}
      </dl>
    </section>
  </div>
  <label class="foot"><input type="checkbox" checked={!viewPrefs.characterKeysOff} onchange={(e) => viewPrefs.setCharacterKeysOff(!e.currentTarget.checked)} /> Use the keys of one character: <kbd>?</kbd> <kbd>B</kbd> <kbd>O</kbd> <kbd>[</kbd> <kbd>]</kbd> <kbd>I</kbd> <kbd>N</kbd></label>
  <p class="foot">Press {#if !viewPrefs.characterKeysOff}<kbd>?</kbd> or{" "}{/if}<kbd>Esc</kbd> to close.</p>
</div>

<style>
  .dialog { width: min(40rem, calc(100vw - var(--space-8))); }

  .groups { margin-top: var(--space-2); display: grid; grid-template-columns: 1fr; gap: var(--space-5); }
  /* Section labels — quiet tracked-mono eyebrows, found not announced */
  section h3 { margin: 0 0 var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500; color: var(--ink-paper-secondary); }
  dl { margin: 0; display: flex; flex-direction: column; gap: var(--space-2); }
  .row { display: flex; align-items: baseline; gap: var(--space-4); }
  dt { flex-shrink: 0; min-width: 5.5rem; display: flex; gap: var(--space-1); }
  .typed { min-width: 11rem; white-space: pre-wrap; }
  code { font-family: var(--font-mono); font-size: 0.8rem; color: var(--ink-paper-primary); }
  dd { margin: 0; font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.6; color: var(--ink-paper-secondary); }
  /* Soft rounded warm key caps — quiet mono on warm paper, no hard edge */
  kbd { font-family: var(--font-mono); font-size: 0.72rem; line-height: 1.4; color: var(--ink-paper-secondary); background: var(--surface-paper-card); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); box-shadow: var(--shadow-lift-low); padding: 1px var(--space-2); }
  .foot { margin: var(--space-5) 0 0; font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-paper-muted); }
  label.foot { display: block; color: var(--ink-paper-secondary); }
</style>
