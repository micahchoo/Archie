<script lang="ts">
/**
 * @surface dialog
 * @composes standalone
 * @variants open, closed
 * @constraint dialog obeys single-scrim invariant (shared scrim contract via modality.svelte)
 */
  // Identity prompt (CONTEXT invention #6 + UX principle #2 "surface decisions at the moment they
  // acquire meaning"). A local display name, asked at the first note in a
  // library that came with OTHERS' notes, never at launch and never before Publish. Skip → Anonymous: identity
  // stays unset, so the next such library asks again. The name becomes the merge DAG's lastEditor, shown to
  // collaborators in the conflict cards and published with the notes.
  //
  // Scrimmed surface via the shared helper (Archie-5968): scrim-click + Esc + focus trap/return route
  // through the same single-scrim contract every other dialog uses (ShortcutsHelp, Publish, …) — skipping
  // via Esc/scrim-click is the SAME "skip for now" as the button (no persisted choice, just closed).
  import { scrimmed, trapFocus, modality } from "./modality.svelte.js";

  let {
    open = false,
    onsave,
    onskip,
  }: {
    open?: boolean;
    onsave: (name: string) => void;
    onskip: () => void;
  } = $props();

  let name = $state("");
  function save() { const n = name.trim(); if (n) onsave(n); }
</script>

{#if open}
  <div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
  <div class="dialog canvas-dialog" role="dialog" aria-modal="true" aria-label="Your display name" tabindex="-1"
    use:scrimmed={{ onClose: onskip }} onkeydown={trapFocus}>
    <header>
      <p class="eyebrow">Your first note here</p>
      <h2>What name should collaborators see?</h2>
      <p class="lede">This library came with notes in it. A name shows which ones are yours. It goes on this note, and on the notes and edits you make from now on. Anyone who gets your work can see it, including on a published site. You can change it any time in Library details.</p>
    </header>
    <form onsubmit={(e) => { e.preventDefault(); save(); }}>
      <!-- svelte-ignore a11y_autofocus -->
      <input bind:value={name} placeholder="e.g. Ada Lovelace" autocomplete="off" autofocus />
      <div class="actions">
        <button type="button" class="ghost" onclick={onskip}>Skip for now</button>
        <button type="submit" class="primary" disabled={name.trim() === ""}>Use this name</button>
      </div>
    </form>
  </div>
{/if}

<style>
  /* Soft Static dialog — warm paper floating over a hazy warm scrim (no navy, no pixel edges). */
  .dialog { width: min(30rem, calc(100vw - var(--space-8))); }
  /* .eyebrow is the global quiet tracked-mono label — found, not announced */

  form { display: flex; flex-direction: column; gap: var(--space-4); }
  input {
    font-family: var(--font-ui); font-size: var(--text-lede); padding: var(--space-3) var(--space-3);
    background: var(--surface-canvas); color: var(--ink-paper-primary);
    border: 1px solid var(--border-control); border-radius: var(--radius-sm);
  }
  input:focus { outline: none; border-color: var(--accent); }
  button { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500; padding: var(--space-2) var(--space-4); border-radius: var(--radius-sm); cursor: pointer; transition: background 160ms ease, border-color 160ms ease, color 160ms ease, box-shadow 160ms ease; }
  /* Secondary/ghost — quiet warm paper button, soft border, ink text */
  .ghost { background: var(--surface-paper-card); color: var(--ink-paper-secondary); border: 1px solid var(--border-canvas-emphasis); font-family: var(--font-ui); }
  .ghost:hover { background: var(--surface-paper-hover); color: var(--ink-paper-primary); border-color: var(--border-canvas-emphasis); }
  /* Primary CTA — the single rationed signal: emerald, soft glow, no hard edge */
  .primary { background: var(--accent); color: var(--ink-on-accent); border: 1px solid var(--accent); font-family: var(--font-ui); font-weight: 600; }
  .primary:hover:not(:disabled) { background: var(--accent-hover); border-color: var(--accent-hover); }
  .primary:disabled { background: var(--accent-muted); color: var(--ink-paper-muted); border-color: transparent; cursor: default; box-shadow: none; }
</style>
