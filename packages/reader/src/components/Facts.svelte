<script module lang="ts">
  import { lazyComponent } from "../lib/lazy.svelte.js";
  // Loaded at the first open: a grid page shows only the closed line, and its download has a limit
  // (scripts/perf/reader-budget.json).
  const List = lazyComponent(() => import("./MetadataList.svelte"));
</script>

<script lang="ts">
  // The descriptive facts (subject, date, language...) of what is on the page, folded under one heading. They
  // are reference material: a visitor consults them, and comes for the notes or the pictures below them. Closed
  // until asked for. The credit is never in here: it is a IIIF `requiredStatement`, which must be displayed,
  // and a closed fold displays nothing.
  import type { MetadataRow } from "@render/core";

  let { heading, rows, open = $bindable(false) }: { heading: string; rows: MetadataRow[]; open?: boolean } = $props();
</script>

{#if rows.length > 0}
  <details class="facts" bind:open>
    <summary>{heading}</summary>
    {#if open}
      {#if List.current}
        <List.current {rows} />
      {:else if List.failed}
        <p role="alert">Couldn’t load this part of the viewer. Reload to try again.</p>
      {/if}
    {/if}
  </details>
{/if}

<style>
  .facts { margin: 0 0 var(--space-4); }
  summary {
    font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; color: var(--ink-paper-secondary);
    cursor: pointer; list-style: none; display: inline-flex; align-items: center; gap: var(--space-2);
    min-height: 24px; transition: color 160ms ease;
  }
  summary::-webkit-details-marker { display: none; }
  summary::before { content: ""; width: 1em; height: 1em; background: currentColor; mask: var(--icon-chevron-right) center / contain no-repeat; transition: transform 160ms ease; }
  .facts[open] > summary::before { transform: rotate(90deg); }
  summary:hover { color: var(--ink-paper-primary); }
  summary:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; border-radius: var(--radius-sm); }
  p { margin: 0; font-size: var(--text-note); color: var(--ink-paper-secondary); }
  .facts[open] > summary { margin-bottom: var(--space-2); }
</style>
