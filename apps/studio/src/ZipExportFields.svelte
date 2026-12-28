<!-- The control cluster every .archie.zip save surface shares: name the file, pick the exhibits.
     Two consumers — the Publish dialog's working-copy panel and the Save dialog (SaveZipDialog) —
     so the fields, their notes, and the opts composition live here ONCE. The parent owns
     the bindables (name/selected), the action buttons (`actions`), any field of its own (`children`),
     and the phase machine; `exportOpts` composes
     what the flows' download/save seams take. -->
<script lang="ts">
/**
 * @surface paper
 * @composes standalone
 * @variants {compact, full}
 * @constraint {paper surface: warm tokens (--surface-paper, --ink-paper-*)}
 */
  import CloseMatches from "@render/svelte/CloseMatches.svelte";
  import type { Snippet } from "svelte";
  import { foldForSearch, searchIn } from "@render/core";
  import { selectedCount, type ExportExhibit } from "./zip-export-opts.js";

  let {
    exhibits,
    name = $bindable(""),
    selected = $bindable({}),
    subsetWarning = "",
    children,
    actions,
  }: {
    exhibits: ExportExhibit[];
    /** File name WITHOUT the .archie.zip suffix (shown as a fixed adornment). */
    name?: string;
    selected?: Record<string, boolean>;
    /** Surface-specific consequence of a partial copy (shown only when a subset is picked). */
    subsetWarning?: string;
    children?: Snippet;
    actions: Snippet;
  } = $props();
  const count = $derived(selectedCount(selected, exhibits));

  /** The most rows both dialogs show without a scroll. A longer list starts folded: "all" is the usual answer. */
  const OPEN_LIST_MAX = 8;
  let filter = $state("");
  const titles = $derived(exhibits.map((e) => foldForSearch(e.title)));
  const search = $derived(searchIn(titles, filter));
  const shown = $derived(exhibits.filter((_, i) => search.finds(titles[i]!)));
  // As in the library: Select all takes what the filter shows, Select none clears everything, so no
  // exhibit stays ticked out of sight.
  const selectShown = () => { for (const e of shown) selected[e.slug] = true; };
  const selectNone = () => { selected = {}; };
</script>

{#snippet rows(list: ExportExhibit[])}
  {#each list as ex (ex.slug)}
    <label class="cb"><input type="checkbox" bind:checked={selected[ex.slug]} /><span class="cb-text">{ex.title}</span></label>
  {/each}
{/snippet}

<div class="fields" data-scratch>
  <label class="field-head">File name
    <span class="zip-name">
      <!-- svelte-ignore a11y_autofocus -->
      <input autofocus bind:value={name} autocomplete="off" spellcheck="false" aria-label="File name (the .archie.zip ending is added for you)" />
      <span class="zip-ext">.archie.zip</span>
    </span>
  </label>
  <!-- Nothing to pick = nothing to choose between: the whole library goes, so the list is skipped
       rather than shown empty above a note the reader can't act on. -->
  {#if exhibits.length > 0}
    <fieldset class="ex-list">
      <legend class="field-head">Exhibits to include</legend>
      {#if exhibits.length <= OPEN_LIST_MAX}
        {@render rows(exhibits)}
      {:else}
        <details class="chooser">
          <summary>
            <span class="count" aria-live="polite">{count === exhibits.length ? `All ${count}` : `${count} of ${exhibits.length}`} exhibits</span>
            <span class="choose">Choose exhibits</span>
          </summary>
          <div class="controls">
            <input class="filter" bind:value={filter} placeholder="Filter by title" aria-label="Filter exhibits by title" autocomplete="off" spellcheck="false" />
            <span class="bulk">
              <button type="button" class="text-link" disabled={shown.length === 0} onclick={selectShown}>Select all{filter.trim() ? ` (${shown.length})` : ""}</button>
              <button type="button" class="text-link" disabled={count === 0} onclick={selectNone}>Select none</button>
            </span>
          </div>
          <div class="scroll">
            <CloseMatches {search} query={filter} />
            {@render rows(shown)}
            {#if shown.length === 0}<p class="note">No exhibits match “{filter.trim()}”.</p>{/if}
          </div>
        </details>
      {/if}
    </fieldset>
  {/if}
</div>
{@render children?.()}
<!-- The notes are in the fixed row: they say what the button beside them will do, or why it is off. -->
<div class="action-dock">
  {#if exhibits.length > 0 && count === 0}
    <p class="note">Pick at least one exhibit — an empty copy has nothing to open.</p>
  {:else if count < exhibits.length && subsetWarning}
    <p class="note">{subsetWarning}</p>
  {/if}
  {@render actions()}
</div>

<style>
  /* Mirrors the Publish dialog's form chrome (label/input/cb) so the cluster reads the same on
     every surface it appears in. */
  .fields { display: flex; flex-direction: column; }
  label { display: flex; flex-direction: column; gap: var(--space-1); }
  input {
    font-family: var(--font-ui); font-size: var(--text-note); padding: var(--space-2) var(--space-3);
    background: var(--surface-paper-card); color: var(--ink-paper-primary);
    border: 1px solid var(--border-control); border-radius: var(--radius-sm);
  }
  input:focus { outline: none; border-color: var(--accent-2); }
  .zip-name { display: flex; align-items: center; gap: var(--space-2); }
  .zip-name input { flex: 1; min-width: 0; }
  .zip-ext { font-family: var(--font-mono); font-size: var(--text-ui-sm); color: var(--ink-paper-muted); }
  .ex-list { border: 0; margin: var(--space-4) 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2); }
  .ex-list legend { margin-bottom: var(--space-2); padding: 0; }
  .chooser { background: var(--surface-paper-card); border: 1px solid var(--border-canvas); border-radius: var(--radius-sm); }
  summary { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm); cursor: pointer; font-family: var(--font-ui); font-size: var(--text-note); }
  summary:hover { background: var(--surface-paper-hover); }
  summary::before { content: ""; width: 1rem; height: 1rem; color: var(--ink-paper-muted); background: currentColor; mask: var(--icon-chevron-right) center / contain no-repeat; transition: rotate 160ms ease; }
  [open] > summary::before { rotate: 90deg; }
  .choose { margin-left: auto; font-size: var(--text-ui-sm); color: var(--accent-2); }
  [open] > summary .choose { visibility: hidden; }
  .controls { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); padding: var(--space-1) var(--space-3) var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-sm); }
  .bulk { display: flex; gap: var(--space-4); }
  .filter { flex: 1 1 12rem; min-width: 0; font-size: var(--text-note); padding: var(--space-1) var(--space-2); }
  /* One height for any number of matches: the dialog is centred, so a list that shrinks moves the field you type in. */
  .scroll { height: min(16rem, 30vh); overflow-y: auto; border-top: 1px solid var(--border-canvas); padding: var(--space-1) var(--space-3); }
  .scroll > * { padding: var(--space-1) 0; }
  .cb { flex-direction: row; align-items: flex-start; gap: var(--space-2); }
  .cb input { margin-top: 2px; accent-color: var(--accent-2); padding: 0; }
  .cb-text { font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-paper-primary); }
  .note { font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.6; color: var(--ink-paper-muted); margin: 0; }
</style>
