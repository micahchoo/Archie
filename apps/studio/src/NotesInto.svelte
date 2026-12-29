<script lang="ts">
  // Where the next note goes, beside the tools that make it. Quiet for general notes. A reading is said in words and in
  // the amber of a tool that is in the hand, with one press back, because a visitor sees the notes of a reading only
  // after choosing it. (QGIS names the layer that is edited in the same way.)
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import { readingLook, type Reading } from "@render/core";
  import NoteMark from "@render/svelte/NoteMark.svelte";
  import { BASE } from "./reading-state.svelte.js";

  let { readings, into, oninto }: {
    readings: readonly Reading[];
    /** The reading that a new note goes to, or BASE. */
    into: string;
    oninto: (reading: string) => void;
  } = $props();
  let select: HTMLSelectElement;
</script>

<span class="into" class:reading={into !== BASE}>
  <label title="New notes go to this reading"><span class="in">{into === BASE ? "in" : "New notes go to"}</span> <NoteMark look={readingLook(into, readings)} />
    <select bind:this={select} aria-label="New notes go to" value={into} onchange={(e) => oninto(e.currentTarget.value)}>
      <option value={BASE}>General notes</option>
      {#each readings as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
    </select>
  </label>
  {#if into !== BASE}<button type="button" onclick={() => { oninto(BASE); select.focus(); }} aria-label="New notes go to General notes again" title="Back to General notes"><Icon of={icon.close} /></button>{/if}
</span>

<style>
  .into, label { display: flex; align-items: center; min-width: 0; }
  .into { flex: 1 1 10rem; max-width: max-content; border-radius: var(--radius-sm); color: var(--ink-canvas-secondary); }
  label { gap: var(--space-1); }
  .in { white-space: nowrap; }
  .into :global(.note-mark) { flex: none; width: 18px; height: 19px; }
  .reading { padding-left: var(--space-2); color: var(--ink-canvas-primary); box-shadow: inset 0 0 0 1px var(--accent-2); }
  .reading select { font-weight: 600; }
  select, button { min-height: 32px; font: inherit; color: var(--ink-canvas-primary); background: none; border: 1px solid transparent; border-radius: var(--radius-sm); cursor: pointer; }
  select { flex: 0 1 auto; min-width: 2.5rem; max-width: 14rem; padding: 0 var(--space-1); text-overflow: ellipsis; }
  button { flex: none; min-width: 32px; padding: 0; }
  select:hover, button:hover { background: var(--surface-canvas-overlay); }
  select:focus-visible, button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 1px; }
  @container mark-tools (max-width: 46rem) { .reading .in { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); } }
  @container mark-tools (max-width: 34rem) {
    .in { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    /* No room for a name that can be read: the shape alone, and the menu lies over it. The panel below says the rest. */
    .into { position: relative; flex: none; padding: 0; justify-content: center; width: 32px; max-width: none; height: 32px; border-radius: var(--radius); }
    select { position: absolute; inset: 0; width: 100%; min-width: 0; opacity: 0; }
    button { display: none; }
    .into:has(:focus-visible) { outline: 2px solid var(--accent-2); outline-offset: 1px; }
  }
</style>
