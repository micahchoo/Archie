<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface dialog
 * @composes canvas-dialog (atmosphere.css), modality
 * @constraint it only adds: what an item has stays, and the act has an Undo
 */
  // Tags for all the chosen items. The tags that the exhibit has are one press away, so that one thing gets one word.
  import { onMount } from "svelte";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";
  import { tagsFrom } from "./item-tags.js";

  let { count, known, onapply, onclose }: {
    /** How many items are chosen. */
    count: number;
    /** The tags of this exhibit, the most used first. */
    known: readonly string[];
    onapply: (tags: string[]) => void;
    onclose: () => void;
  } = $props();

  const SHOWN = 20;
  let typed = $state("");
  let pressed = $state<string[]>([]);
  let all = $state(false);
  const shown = $derived(all ? known : known.slice(0, SHOWN));
  // A tag that is in use can have a comma in it ("Weaver, Anna"), so what is pressed does not go through the field.
  const tags = $derived([...pressed, ...tagsFrom(typed).filter((t) => !pressed.some((p) => p.toLowerCase() === t.toLowerCase()))]);
  const items = $derived(`${count} ${count === 1 ? "item" : "items"}`);
  const toggle = (tag: string) => (pressed = pressed.includes(tag) ? pressed.filter((t) => t !== tag) : [...pressed, tag]);
  let field: HTMLInputElement;
  onMount(() => field.focus()); // the dialog itself gives it to its first control, the ×
</script>

<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div class="dialog canvas-dialog" role="dialog" aria-modal="true" aria-labelledby="add-tags-title" tabindex="-1" use:scrimmed={{ onClose: onclose }} onkeydown={trapFocus}>
  <div class="head">
    <h2 id="add-tags-title">Add tags to {items}</h2>
    <button type="button" class="close-x" onclick={onclose} aria-label="Close"><Icon of={icon.close} /></button>
  </div>
  <form onsubmit={(e) => { e.preventDefault(); if (tags.length > 0 && count > 0) onapply(tags); }}>
    <label>
      <span class="field-head">Tags (comma-separated)</span>
      <input type="text" bind:value={typed} bind:this={field} autocomplete="off" />
    </label>
    {#if known.length > 0}
      <div class="known" role="group" aria-labelledby="add-tags-known">
        <span class="field-head" id="add-tags-known">Used in this exhibit</span>
        <div class="list">
          {#each shown as tag (tag)}<button type="button" dir="auto" aria-pressed={pressed.includes(tag)} onclick={() => toggle(tag)}>{tag}</button>{/each}
          {#if shown.length < known.length}<button type="button" class="text-link" onclick={() => (all = true)}>Show all ({known.length})</button>{/if}
        </div>
      </div>
    {/if}
    <p>Each item keeps the tags it has.</p>
    <div class="actions">
      <button type="button" class="btn btn-ghost" onclick={onclose}>Cancel</button>
      <button type="submit" class="btn btn-primary" disabled={tags.length === 0 || count === 0}>Add to {items}</button>
    </div>
  </form>
</div>

<style>
  /* The rest of the look is .canvas-dialog in atmosphere.css. */
  .dialog { width: min(480px, 92vw); }
  form { display: flex; flex-direction: column; gap: var(--space-4); }
  label, .known { display: flex; flex-direction: column; gap: var(--space-1); }
  input { width: 100%; box-sizing: border-box; padding: var(--space-2) var(--space-3); font-family: var(--font-ui); font-size: var(--text-note); color: var(--ink-canvas-primary); background: var(--surface-canvas-raised); border: 1px solid var(--border-control); border-radius: var(--radius-sm); }
  .list { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .list button:not(.text-link) { max-width: 100%; min-height: 2rem; padding: 0 var(--space-3); cursor: pointer; overflow-wrap: anywhere; text-align: start; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-primary); background: none; border: 1px solid var(--border-canvas); border-radius: var(--radius-sm); }
  .list button:not(.text-link):hover { border-color: var(--border-canvas-emphasis); }
  .list button[aria-pressed="true"] { background: var(--accent-muted); border-color: var(--accent); }
  @media (pointer: coarse) { .list button { min-height: 44px; } }
  p { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
</style>
