<script lang="ts">
  // Which notes are on the item: the readings (ADR-0007), or two of them to compare. A visit starts with the general
  // notes, so no reading is preferred. What a reading is about can be unfolded here, and stands before nothing.
  import { tick } from "svelte";
  import { readingLook, type Reading } from "@render/core";
  import type { NoteSurface } from "../note-surface.svelte.js";
  import type { ReadingSession } from "../reading-session.svelte.js";
  import { bringIntoPane } from "../lib/bring-into-pane.js";
  import { opensTogether, type NoteGroup } from "../note-list.js";
  import NoteMark from "@render/svelte/NoteMark.svelte";
  import ProseCites from "./ProseCites.svelte";

  let { session, surface, readings, groups, objectId }: {
    session: ReadingSession;
    surface: NoteSurface;
    readings: Reading[];
    /** The notes as they are listed. */
    groups: NoteGroup[];
    objectId: string;
  } = $props();

  const count = $derived(session.readingCountOf(objectId));
  /** Those with notes on this item. A chosen one stays, or the choice would leave the page when the item changes. */
  const here = $derived(readings.filter((r) => count(r.id) > 0 || session.chosen.includes(r.id)));
  const chosen = $derived(readings.filter((r) => session.chosen.includes(r.id)));
  const comparing = $derived(session.comparedReading !== null);
  const radios: HTMLElement[] = $state([]);
  const pair = $derived(groups.find((g) => g.pairs));

  function choose(id: string | null) {
    session.notesHidden = false;
    surface.changeReading(id, (r) => (session.activeReading = r));
  }
  let controls = $state<HTMLElement>();
  async function compare(first: string, second: string) {
    session.notesHidden = false;
    surface.changeReading(first, () => {
      session.activeReading = first;
      session.comparedReading = second;
    });
    // Stay at a place that both speak about. Else go to the first one, so that one press always shows both texts.
    if (pair && !pair.notes.some((n) => n.id === surface.selected)) surface.open(opensTogether([pair])[0]![0]!.id);
    // The list has now gone to the open note. A visitor who compares goes on with these controls, and the pair is below them.
    await tick();
    if (controls) bringIntoPane(controls);
  }
  /** The arrows choose (ARIA Authoring Practices, Radio Group). The event ends here: on the page they step to another item. */
  function onArrow(e: KeyboardEvent) {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!by || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    const options = [null, ...here.map((r) => r.id)];
    const next = (options.indexOf(session.activeReading) + by + options.length) % options.length;
    choose(options[next]!);
    radios[next]?.focus();
  }
  function toggle() {
    if (comparing) return choose(session.activeReading);
    const first = here.find((r) => r.id === session.activeReading && count(r.id) > 0) ?? here[0]!;
    void compare(first.id, here.find((r) => r.id !== first.id)!.id);
  }
</script>

{#snippet option(id: string | null, name: string, i: number)}
  <button type="button" role="radio" aria-checked={session.activeReading === id} tabindex={session.activeReading === id ? 0 : -1} bind:this={radios[i]} class="opt" onclick={() => choose(id)}>
    <NoteMark look={readingLook(id, readings)} />{#if id === null}<span>{name}</span>{:else}<bdi>{name}</bdi>{/if}<span class="count">{count(id)}</span>
  </button>
{/snippet}

{#snippet side(value: string | null, other: string | null, name: string, onpick: (id: string) => void)}
  <span class="side"><NoteMark look={readingLook(value, readings)} />
    <select aria-label={name} {value} onchange={(e) => onpick(e.currentTarget.value)}>
      {#each here.filter((r) => r.id !== other) as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
    </select></span>
{/snippet}

{#if here.length > 0}
  <div class="note-controls" bind:this={controls}>
    {#if comparing}
      <div class="sides" role="group" aria-label="Readings to compare">
        {@render side(session.activeReading, session.comparedReading, "First reading", (id) => void compare(id, session.comparedReading!))}
        {@render side(session.comparedReading, session.activeReading, "Second reading", (id) => void compare(session.activeReading!, id))}
      </div>
    {:else}
      <div class="legend" role="radiogroup" aria-label="Readings of this source" tabindex="-1" onkeydown={onArrow}>
        {@render option(null, "General notes", 0)}
        {#each here as r, i (r.id)}{@render option(r.id, r.name, i + 1)}{/each}
      </div>
    {/if}
    {#if here.length > 1}<button type="button" class="text-link compare" onclick={toggle}>{comparing ? "Stop comparing" : "Compare two readings"}</button>{/if}
    {#each chosen as r (r.id)}
      {@const about = r.prose ?? r.description}
      {#if about}
        <details class="about"><summary>About <bdi>{r.name}</bdi></summary><div class="prose-body" dir="auto"><ProseCites text={about} /></div></details>
      {/if}
    {/each}
    {#if comparing && !pair}<p>These two have no notes on exactly the same place here.</p>{/if}
  </div>
{/if}

<style>
  .note-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-3); margin: 0 0 var(--space-1); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  .legend { display: contents; }
  .opt {
    display: inline-flex; align-items: center; gap: var(--space-1); max-width: 100%; min-height: 32px; margin-left: calc(-1 * var(--space-2)); padding: 0 var(--space-2);
    border: none; border-radius: var(--radius-sm); background: none; cursor: pointer; text-align: left;
    font: inherit; color: var(--ink-paper-secondary);
  }
  .note-controls :global(.note-mark) { width: 18px; height: 19px; }
  .opt:hover { color: var(--ink-paper-primary); }
  .opt[aria-checked="true"] { background: var(--surface-paper-hover); color: var(--ink-paper-primary); font-weight: 600; }
  .count { font-weight: 400; font-variant-numeric: tabular-nums; color: var(--ink-paper-muted); }
  .sides { flex: 1 0 100%; display: grid; gap: var(--space-1); min-width: 0; }
  .side { display: flex; align-items: center; gap: var(--space-1); min-width: 0; }
  .compare { min-height: 32px; font: inherit; }
  .about { min-width: 0; }
  .about[open] { flex: 1 0 100%; }
  summary { min-height: 28px; line-height: 28px; cursor: pointer; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary::before { content: ""; display: inline-block; vertical-align: -0.15em; margin-right: var(--space-1); width: 1em; height: 1em; background: currentColor; mask: var(--icon-chevron-right) center / contain no-repeat; }
  .about[open] > summary::before { transform: rotate(90deg); }
  summary:hover { color: var(--ink-paper-primary); }
  summary:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; border-radius: var(--radius-sm); }
  .about > div { padding: 0 0 var(--space-3); font-family: var(--font-reading); font-size: var(--text-note); line-height: 1.6; color: var(--ink-paper-primary); }
  p { flex: 1 0 100%; margin: var(--space-1) 0; }
  select { flex: 1; min-width: 0; min-height: 28px; font: inherit; color: var(--ink-paper-primary); background: var(--surface-paper-card); border: 1px solid var(--border-control); border-radius: var(--radius-sm); }
  /* The system's colours take the background away. */
  @media (forced-colors: active) { .opt[aria-checked="true"] { outline: 2px solid Highlight; outline-offset: -2px; } }
</style>
