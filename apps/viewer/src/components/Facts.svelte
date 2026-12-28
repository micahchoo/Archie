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

  let { heading, groups, open = $bindable(false) }: {
    heading: string;
    /** Named only when there are two to tell apart, in the words of the credit above. */
    groups: { name: string; rows: MetadataRow[] }[];
    open?: boolean;
  } = $props();

  const filled = $derived(groups.filter((g) => g.rows.length > 0));
</script>

{#if filled.length > 0}
  <details class="facts" bind:open>
    <summary>{heading}</summary>
    {#if open}
      {#if List.current}
        {#each filled as group (group.name)}
          {#if filled.length > 1}<h3>{group.name}</h3>{/if}
          <List.current rows={group.rows} />
        {/each}
      {:else if List.failed}
        <p role="alert">Couldn’t load this part of the viewer. Reload to try again.</p>
      {/if}
    {/if}
  </details>
{/if}

<style>
  .facts { margin: 0 0 var(--space-4); }
  summary {
    font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500;
    text-transform: uppercase; letter-spacing: 0.16em; color: var(--ink-paper-secondary);
    cursor: pointer; list-style: none; display: inline-flex; align-items: center; gap: var(--space-2);
    min-height: 24px; transition: color 160ms ease;
  }
  summary::-webkit-details-marker { display: none; }
  summary::before { content: "▸"; font-size: 0.85em; transition: transform 160ms ease; }
  .facts[open] > summary::before { transform: rotate(90deg); }
  summary:hover { color: var(--ink-paper-primary); }
  summary:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; border-radius: var(--radius-sm); }
  h3 { margin: var(--space-5) 0 var(--space-3); font-family: var(--font-body); font-size: var(--text-note); font-weight: 600; color: var(--ink-paper-primary); }
  p { margin: 0; font-size: var(--text-note); color: var(--ink-paper-secondary); }
  .facts[open] > summary { margin-bottom: var(--space-2); }
  summary + h3 { margin-top: 0; }
</style>
