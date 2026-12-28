<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface scrim
 * @composes dialog
 * @variants {no other copy, copy behind, saved}
 * @constraint {dialog: single-scrim invariant}
 */
  // The question before another library takes the place of this one. Nothing brings the old one back, so it
  // says what goes and whether a copy exists. As long as none does, saving is the main button.
  import type { Binding } from "@render/core";
  import { modality, scrimmed, trapFocus } from "./modality.svelte";
  import type { ReplaceQuestion } from "./replace-question.js";

  let { question, binding, sameFolder, onsave, onanswer }: {
    question: ReplaceQuestion;
    /** Where this library is saved now. */
    binding: Binding;
    /** That is the very folder being opened, so it is no copy of this library. */
    sameFolder: boolean;
    /** Save this library. Resolves to why it could not, or null. */
    onsave: () => Promise<string | null>;
    onanswer: (replace: boolean) => void;
  } = $props();

  let dialog = $state<HTMLElement>();
  let saving = $state(false);
  let problem = $state<string | null>(null);
  const bound = $derived(binding.kind !== "unbound" && !sameFolder);
  const saved = $derived(bound && binding.saved === true);
  const copy = $derived(`${binding.kind} “${binding.name ?? ""}”`);

  async function saveFirst() {
    saving = true;
    problem = await onsave();
    saving = false;
    // A folder has every file by now. A download may still wait for the person, so the question stays.
    if (saved && binding.kind === "folder") onanswer(true);
    else dialog?.focus(); // the button that had the focus was disabled, or is gone
  }
</script>

<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div bind:this={dialog} class="dialog canvas-dialog" role="alertdialog" aria-modal="true" aria-labelledby="replace-title" aria-describedby="replace-lede replace-copy" tabindex="-1"
  use:scrimmed={{ onClose: () => onanswer(false) }} onkeydown={trapFocus}>
  <div class="head"><h2 id="replace-title">Replace {question.library}?</h2></div>
  <div id="replace-lede">
    <p>Archie holds one library at a time. Opening “{question.opening}” removes this one from Archie: {question.holds}.</p>
    {#if question.onlyHere}<p>“{question.opening}” does not have {question.onlyHere}.</p>{/if}
  </div>
  <p id="replace-copy" role="status">
    {#if !saved}<span class="warning" aria-hidden="true"><Icon of={icon.alert} /></span>{/if}
    {#if saved}This library is saved in the {copy}.{binding.kind === "file" ? " Make sure that you have that file before you go on." : ""}
    {:else if bound}The {copy} does not have your last changes.
    {:else}This library has no other copy.{/if}
  </p>
  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  <div class="actions">
    <button type="button" onclick={() => onanswer(false)}>Cancel</button>
    <button type="button" class={saved ? "primary" : "danger"} disabled={saving} onclick={() => onanswer(true)}>Replace</button>
    {#if !saved}<button type="button" class="primary" disabled={saving} onclick={saveFirst}>{saving ? "Saving…" : "Save first"}</button>{/if}
  </div>
</div>

<style>
  .dialog { width: min(30rem, calc(100vw - var(--space-8))); font-family: var(--font-ui); overflow-wrap: anywhere; }
  p { margin: 0 0 var(--space-3); }
  .warning { color: var(--semantic-warning); }
  .problem { color: var(--semantic-error); }
  button {
    font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 500; padding: var(--space-2) var(--space-4);
    border-radius: var(--radius-sm); border: 1px solid var(--border-canvas-emphasis); cursor: pointer;
    background: var(--surface-paper-card); color: var(--ink-paper-primary);
  }
  button:hover:not(:disabled) { background: var(--surface-paper-hover); }
  .danger { color: var(--semantic-error); }
  .danger:hover:not(:disabled) { background: var(--semantic-error); color: var(--ink-on-accent); }
  .primary { background: var(--accent); color: var(--ink-on-accent); border-color: var(--accent); font-weight: 600; }
  .primary:hover:not(:disabled) { background: var(--accent-hover); }
  button:disabled { opacity: 0.6; cursor: default; }
</style>
