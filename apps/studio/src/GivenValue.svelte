<script lang="ts">
/**
 * @surface paper
 * @composes {the field of a description, a credit or a detail}
 * @variants a value with HTML from a museum: its words and links, with "Edit"; any other value: the field
 * @constraint the value that is kept stays as the museum gave it; only who edits it sees the HTML
 */
  import { tick, untrack, type Snippet } from "svelte";
  import { isMarkup, valueParts } from "@render/core";

  let { value, name, head = false, children }: {
    value: string;
    /** Of the field, for "Edit". */
    name: string;
    /** The name is above the value here too. */
    head?: boolean;
    children: Snippet;
  } = $props();

  // The field stays while a person is in it, also when they type HTML, and after that: if it went when they leave it, what
  // is below would move from under the pointer. A value that comes from elsewhere (another item, Undo) is shown again.
  let editing = $state(false);
  let box = $state<HTMLElement>();
  $effect(() => { void value; if (untrack(() => editing) && !box?.contains(document.activeElement)) editing = false; });
  async function edit() {
    editing = true;
    await tick();
    box?.querySelector<HTMLElement>("input, textarea")?.focus();
  }
</script>

<div class="given" bind:this={box} onfocusin={(e) => { if ((e.target as Element).matches("input, textarea")) editing = true; }}>
  {#if isMarkup(value) && !editing}
    {#if head}<span class="field-head" dir="auto">{name}</span>{/if}
    <p dir="auto">{#each valueParts(value) as part, i (i)}{#if part.href}<a class="text-link" href={part.href} target="_blank" rel="noopener noreferrer">{part.text}</a>{:else}{part.text}{/if}{/each}</p>
    <button type="button" class="text-link" aria-label="Edit {name.toLowerCase()}" onclick={edit}>Edit</button>
  {:else}{@render children()}{/if}
</div>

<style>
  .given { flex: 1; min-width: 0; display: grid; gap: var(--space-1); }
  p { margin: 0; white-space: pre-line; overflow-wrap: anywhere; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.5; color: var(--ink-paper-primary); }
  button { justify-self: start; font-size: var(--text-ui-xs); }
  button:disabled { display: none; }
</style>
