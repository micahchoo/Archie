<script lang="ts">
  // What goes into the copy: one exhibit, or the whole library. It stands on the exhibit that the window was opened from.
  //
  // Prior art: Notion's Export in the menu of a page gives that page, with "Include subpages" to add more; all of the
  // workspace is a choice of its own (notion.com/help/export-your-content). In IIIF, too, one object is a Manifest and
  // many are a Collection, and each has an address to give away.
  import { exhibitNames } from "./exhibit-names.js";
  import type { ExportExhibit } from "./zip-export-opts.js";

  let { exhibits, only, about, onchoose }: {
    exhibits: readonly ExportExhibit[];
    /** The chosen exhibit. Null: the whole library. */
    only: string | null;
    /** The exhibit that the window was opened from. Null: it was the library, so the exhibit is chosen here. */
    about: string | null;
    onchoose: (slug: string | null) => void;
  } = $props();
  const nameOf = $derived(exhibitNames(exhibits));
  const opened = $derived(exhibits.find((e) => e.slug === about));
  let picked = $state<string>();
  const one = $derived(opened?.slug ?? only ?? (exhibits.some((e) => e.slug === picked) ? picked! : exhibits[0]!.slug));
</script>

<fieldset data-export-part={only ?? ""}>
  <legend>What goes into the copy</legend>
  <div class="choice">
    <label><input type="radio" name="export-part" checked={only !== null} onchange={() => onchoose(one)} />
      <span>{#if opened}This exhibit: {nameOf(opened)}{:else}One exhibit{/if}</span></label>
    {#if !opened}
      <select aria-label="Exhibit" value={one} onchange={(e) => { picked = e.currentTarget.value; onchoose(picked); }}>
        {#each exhibits as e (e.slug)}<option value={e.slug}>{nameOf(e)}</option>{/each}
      </select>
    {/if}
  </div>
  <label class="choice"><input type="radio" name="export-part" checked={only === null} onchange={() => onchoose(null)} />
    <span>The whole library: {exhibits.length.toLocaleString()} exhibits</span></label>
</fieldset>

<style>
  fieldset { border: 0; margin: 0 0 var(--space-4); padding: 0; min-width: 0; display: flex; flex-direction: column; gap: var(--space-2); font-family: var(--font-ui); font-size: var(--text-note); color: var(--ink-paper-primary); }
  legend { padding: 0; margin-bottom: var(--space-2); font-size: var(--text-ui-xs); font-weight: 600; color: var(--ink-paper-muted); }
  .choice, .choice label { display: flex; align-items: center; gap: var(--space-2); min-width: 0; }
  .choice { flex-wrap: wrap; }
  .choice span { min-width: 0; overflow-wrap: anywhere; }
  select { flex: 0 1 auto; min-width: 0; max-width: 100%; font: inherit; }
</style>
