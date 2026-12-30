<script lang="ts">
  // Above a list that a search found: that it forgave a typing mistake (searchIn in @render/core), or that a shorter word
  // finds more. It is always in the page, because a screen reader tells a change of a status and not a new one.
  import { alsoTry } from "@render/core";
  let { search, query, texts, count, ontry }: {
    search: { close: boolean };
    query: string;
    /** What is searched, folded, and how many a query finds of it with all that is chosen now (`alsoTry`). */
    texts: readonly string[];
    count: (query: string) => number;
    ontry: (query: string) => void;
  } = $props();
  let line: HTMLElement;
  const also = $derived(search.close ? undefined : alsoTry(query, texts, count)); // what is close has the shorter word too
</script>

<!-- After a press the button is gone. The line keeps the focus, so that Tab goes on to what was found. -->
<p class="close-matches" role="status" tabindex="-1" bind:this={line}>{search.close ? `Nothing has “${query.trim()}”. These are close:` : ""}{#if also}Also try: <button type="button" class="text-link" onclick={() => { line.focus(); ontry(also.query); }}><bdi>{also.query}</bdi> ({also.count})</button>{/if}</p>

<style>
  .close-matches { margin: 0; padding: var(--space-3) 0; font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.4; color: inherit; overflow-wrap: anywhere; outline: none; }
  .close-matches:empty { padding: 0; } /* not out of the flow: the viewer scrolls to what follows its search bar */
</style>
