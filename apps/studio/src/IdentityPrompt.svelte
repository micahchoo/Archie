<script lang="ts">
/**
 * @surface dialog
 * @composes standalone
 * @variants open, closed
 * @constraint dialog obeys single-scrim invariant (shared scrim contract via modality.svelte)
 */
  // Identity prompt (CONTEXT invention #6 + UX principle #2 "surface decisions at the moment they
  // acquire meaning"). A local display name, asked at the first note, new or changed, in a
  // library that came with OTHERS' notes, never at launch and never before Publish. Skip → Anonymous: identity
  // stays unset, so the next such library asks again. The name becomes the merge DAG's lastEditor, shown to
  // collaborators in the conflict cards and published with the notes.
  //
  // Scrimmed surface via the shared helper (Archie-5968): scrim-click + Esc + focus trap/return route
  // through the same single-scrim contract every other dialog uses (ShortcutsHelp, Publish, …) — skipping
  // via Esc/scrim-click is the SAME "skip for now" as the button (no persisted choice, just closed).
  import DialogHead from "./DialogHead.svelte";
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
    <DialogHead title="What name do you want under your notes?" onclose={onskip} />
    <p class="lede">This library came with notes in it. A name shows which ones are yours. It goes on this note, and on the notes and edits you make from now on. Colleagues and visitors see it there, also on a published site. If you skip this, your notes have no name. You can change it any time in Library details, but a note keeps the name that it has until you change that note.</p>
    <form onsubmit={(e) => { e.preventDefault(); save(); }}>
      <!-- svelte-ignore a11y_autofocus -->
      <input dir="auto" bind:value={name} placeholder="e.g. Ada Lovelace" autocomplete="off" autofocus />
      <div class="actions">
        <button type="button" class="btn btn-ghost" onclick={onskip}>Skip for now</button>
        <button type="submit" class="btn btn-primary" disabled={name.trim() === ""}>Use this name</button>
      </div>
    </form>
  </div>
{/if}

<style>
  .dialog { width: min(30rem, calc(100vw - var(--space-8))); }
  form { display: flex; flex-direction: column; gap: var(--space-4); }
  input { padding: var(--space-3); font-size: var(--text-lede); }
</style>
