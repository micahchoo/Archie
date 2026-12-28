<script lang="ts">
  // Above a list that a search found by forgiving a typing mistake (searchIn in @render/core). It is always in the
  // page, because a screen reader tells a change of a status and not a new one.
  let { search, query }: { search: { close: boolean }; query: string } = $props();
</script>

<p class="close-matches" role="status">{search.close ? `Nothing has “${query.trim()}”. These are close:` : ""}</p>

<style>
  .close-matches { margin: 0; padding: var(--space-3) 0; font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.4; color: inherit; overflow-wrap: anywhere; }
  .close-matches:empty { padding: 0; } /* not out of the flow: the viewer scrolls to what follows its search bar */
</style>
