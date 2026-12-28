<script lang="ts">
  // Which notes are on the item: the readings (ADR-0007), a second one to compare with, and whether the picture shows
  // their marks. A visit starts with the general notes, so no reading is preferred.
  import type { Reading } from "@render/core";
  import type { NoteSurface } from "../note-surface.svelte.js";
  import type { ReadingSession } from "../reading-session.svelte.js";
  import { readingLook } from "../reading-colour.js";
  import { visibleReadings } from "../reading-walltext.js";
  import NoteMark from "./NoteMark.svelte";

  let { session, surface, readings, objectId, marks = true }: {
    session: ReadingSession;
    surface: NoteSurface;
    readings: Reading[];
    objectId: string;
    /** The item has marks to hide. A recording has none. */
    marks?: boolean;
  } = $props();

  const count = $derived(session.readingCountOf(objectId));
  const shown = $derived(visibleReadings(readings, session.activeReading, count));
  const others = $derived(visibleReadings(readings, session.comparedReading, count).filter((r) => r.id !== session.activeReading));
  function choose(id: string | null) {
    session.notesHidden = false;
    surface.changeReading(id, session.openReading);
  }
  function compare(id: string | null) {
    session.notesHidden = false;
    surface.changeReading(id ?? session.activeReading, () => (session.comparedReading = id));
  }
</script>

{#snippet option(id: string | null, name: string)}
  <button type="button" role="radio" aria-checked={session.activeReading === id} class="opt" onclick={() => choose(id)}>
    <NoteMark look={readingLook(id, readings)} />{name}<span class="count">{count(id)}</span>
  </button>
{/snippet}

{#if shown.length > 0 || marks}
  <div class="note-controls">
    {#if shown.length > 0}
      <div class="legend" role="radiogroup" aria-label="Readings of this source">
        {@render option(null, "General notes")}
        {#each shown as r (r.id)}{@render option(r.id, r.name)}{/each}
      </div>
    {/if}
    <div class="more">
      {#if session.activeReading !== null}
        {#if others.length > 0}
          <label class="compare">Compare with
          <select value={session.comparedReading ?? ""} onchange={(e) => compare(e.currentTarget.value || null)}>
            <option value="">nothing</option>
            {#each others as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
          </select></label>
        {/if}
        <button type="button" class="text-link" onclick={session.reopenWallText}>About this reading</button>
      {/if}
      {#if marks}
        <button type="button" class="text-link hide-toggle" onclick={() => (session.notesHidden = !session.notesHidden)}>{session.notesHidden ? "Show marks" : "Hide marks"}</button>
      {/if}
    </div>
  </div>
{/if}

<style>
  /* One run of choices: the words after the readings take what is left of the last line. */
  .note-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-3); margin: 0 0 var(--space-1) calc(-1 * var(--space-2)); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  .legend, .more { display: contents; }
  .opt {
    display: inline-flex; align-items: center; gap: var(--space-1); max-width: 100%; min-height: 32px; padding: 0 var(--space-2);
    border: none; border-radius: var(--radius-sm); background: none; cursor: pointer; text-align: left;
    font: inherit; color: var(--ink-paper-secondary);
  }
  .opt :global(.note-mark) { width: 18px; height: 19px; }
  .opt:hover { color: var(--ink-paper-primary); }
  .opt[aria-checked="true"] { background: var(--surface-paper-hover); color: var(--ink-paper-primary); font-weight: 600; }
  .count { font-weight: 400; font-variant-numeric: tabular-nums; color: var(--ink-paper-muted); }
  .more > :first-child { margin-left: var(--space-2); }
  .compare { display: inline-flex; align-items: center; gap: var(--space-2); max-width: 100%; white-space: nowrap; }
  .more button { min-height: 28px; font: inherit; }
  .more .hide-toggle { margin-left: auto; }
  select { min-width: 0; max-width: 11rem; min-height: 28px; font: inherit; color: var(--ink-paper-primary); background: var(--surface-paper-card); border: 1px solid var(--border-paper-emphasis); border-radius: var(--radius-sm); }
</style>
