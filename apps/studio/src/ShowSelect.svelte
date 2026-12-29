<script lang="ts">
  // Which items are shown: all, or only those that lack something. The same menu in an exhibit and in All items.
  import { LACKS, type Lack } from "./item-lacks.js";
  let { value = $bindable("all"), counts, onchange }: {
    value: Lack | "all";
    /** How many items each choice shows. A choice that shows none is not offered. Undefined: not known yet. */
    counts: ReadonlyArray<{ id: Lack; n: number | undefined }>;
    onchange: () => void;
  } = $props();
</script>

{#if value !== "all" || counts.some((c) => c.n !== 0)}
  <label class="sort-field">
    <select class:on={value !== "all"} bind:value {onchange} aria-label="Show items">
      <option value="all">All items</option>
      {#each counts as { id, n } (id)}{#if n !== 0 || value === id}<option value={id}>{LACKS[id].option}{n === undefined ? "" : ` (${n})`}</option>{/if}{/each}
    </select>
  </label>
{/if}

<style>
  select { max-width: 9rem; } /* its longest option is much longer than the one that is mostly there */
</style>
