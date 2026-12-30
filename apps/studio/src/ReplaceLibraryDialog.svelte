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
  import DialogHead from "./DialogHead.svelte";
  import { modality, scrimmed, trapFocus } from "./modality.svelte";
  import type { ReplaceQuestion } from "./replace-question.js";

  let { question, binding, sameFolder, onsave, onanswer, onjoin }: {
    question: ReplaceQuestion;
    /** Where this library is saved now. */
    binding: Binding;
    /** That is the very folder being opened, so it is no copy of this library. */
    sameFolder: boolean;
    /** Save this library. Resolves to why it could not, or null. */
    onsave: () => Promise<string | null>;
    onanswer: (replace: boolean) => void;
    /** Add that library to this one, and replace nothing. Not for a website: it lacks what a join needs. */
    onjoin?: (() => void) | undefined;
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
  <DialogHead id="replace-title" title="Replace {question.library}?" onclose={() => onanswer(false)} />
  <div id="replace-lede">
    <p>Archie holds one library at a time. Opening “{question.opening}” removes this one from Archie: {question.holds}.</p>
    {#if question.changed.here || question.changed.there}
      <p>Last changed: this library {question.changed.here ?? "at a time that it does not say"}, “{question.opening}” {question.changed.there ?? "at a time that it does not say"}.
        {#if question.isOlder}<strong>“{question.opening}” is the older one.</strong>{/if}</p>
    {/if}
    {#if question.onlyHere}<p>“{question.opening}” does not have {question.onlyHere}.</p>{/if}
  </div>
  <p id="replace-copy" role="status">
    {#if !saved}<span class="warning" aria-hidden="true"><Icon of={icon.alert} /></span>{/if}
    {#if saved}This library is saved in the {copy}.{binding.kind === "file" ? " Make sure that you have that file before you go on." : ""}
    {:else if bound}The {copy} does not have your last changes.
    {:else}This library has no other copy.{/if}
  </p>
  {#if onjoin}
    <div class="other">
      <p>Is it a copy that somebody else worked on? Then you can add their work, and keep yours.</p>
      <button type="button" class="btn btn-ghost" disabled={saving} onclick={onjoin}>Add it to my library…</button>
    </div>
  {/if}
  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  <div class="actions">
    <!-- svelte-ignore a11y_autofocus -->
    <button type="button" class="btn btn-ghost" autofocus onclick={() => onanswer(false)}>Cancel</button>
    <button type="button" class={`btn ${saved ? "btn-primary" : "btn-ghost danger"}`} disabled={saving} data-one-press onclick={() => onanswer(true)}>Replace</button>
    {#if !saved}<button type="button" class="btn btn-primary" disabled={saving} onclick={saveFirst}>{saving ? "Saving…" : "Save first"}</button>{/if}
  </div>
</div>

<style>
  .dialog { width: min(30rem, calc(100vw - var(--space-8))); font-family: var(--font-ui); overflow-wrap: anywhere; }
  p { margin: 0 0 var(--space-3); }
  .warning { color: var(--semantic-warning); }
  .other { margin-bottom: var(--space-4); padding: var(--space-3) 0; border-block: 1px solid var(--border-canvas); }
  .problem { color: var(--semantic-error); }
  .danger { color: var(--semantic-error); }
  .danger:hover:not(:disabled) { background: var(--semantic-error); color: var(--ink-on-accent); }
</style>
