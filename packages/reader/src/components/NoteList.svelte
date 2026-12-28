<script lang="ts">
  // The notes of one item, for a picture, a recording and a narrative. A note opens in its own row, at full length,
  // so its words never take height from the picture.
  import { formatClock, mediaFragmentOfAnnotation, stripMarkdown, type Reading, type W3CAnnotation } from "@render/core";
  import type { NoteGroup } from "../note-list.js";
  import type { NoteSurface } from "../note-surface.svelte.js";
  import { bringIntoPane } from "../lib/bring-into-pane.js";
  import { focusedIn } from "../lib/focus.js";
  import { navPosition } from "../product-copy.js";
  import { noteLook } from "../reading-colour.js";
  import NoteMark from "./NoteMark.svelte";
  import OpenNote from "./OpenNote.svelte";

  let { groups, surface, readings, now = null, onnotehover }: {
    groups: NoteGroup[];
    surface: NoteSurface;
    readings: Reading[];
    /** The note that the recording is at. */
    now?: string | null;
    /** A row gained the pointer or the focus, so the host can show its mark. Null: it left. */
    onnotehover?: ((id: string | null) => void) | undefined;
  } = $props();

  const uid = $props.id();
  const total = $derived(groups.reduce((n, g) => n + g.notes.length, 0));
  const rows: Record<string, HTMLElement | null> = $state({});
  // For a screen reader: Previous, Next and a change of reading replace the note while the focus stays on the control.
  let said = $state("");
  $effect(() => {
    const row = surface.selected !== null && rows[surface.selected];
    if (!row) { said = ""; return; }
    bringIntoPane(row);
    said = focusedIn(row)?.closest(".open-note") ? "" : stripMarkdown(surface.noteParts.text);
  });
  const timeOf = (note: W3CAnnotation) => {
    const time = mediaFragmentOfAnnotation(note).time;
    return time && formatClock(time.start);
  };
</script>

<p class="said" aria-live="polite">{said}</p>
{#each groups as group (group.key)}
  {#if group.name}<h3 id="{uid}-{group.key}">{group.name}</h3>{/if}
  <ul class="notes-list" aria-label={group.name ? undefined : "Notes on this item"} aria-labelledby={group.name ? `${uid}-${group.key}` : undefined}>
    {#each group.notes as note, i (note.id)}
      {@const open = note.id === surface.selected}
      {@const time = timeOf(note)}
      <li class:open class:now={note.id === now} bind:this={rows[note.id]} onmouseenter={() => onnotehover?.(note.id)} onmouseleave={() => onnotehover?.(null)}>
        <button type="button" class="note-row" aria-expanded={open} aria-current={open ? "true" : undefined}
          onclick={() => (open ? surface.close() : surface.open(note.id))}
          onfocus={() => onnotehover?.(note.id)} onblur={() => onnotehover?.(null)}>
          <NoteMark look={noteLook(note, readings)} text={String(group.start + i + 1)} />
          {#if open}
            <span class="place">{navPosition(group.start + i, total, "note")}{#if time}{" · "}{time}{/if}</span><span class="shut">Close</span>
          {:else}
            <span class="words">{#if time}<span class="time">{time}</span>{" "}{/if}{stripMarkdown(surface.textOf(note)) || "A note without text"}</span>
          {/if}
        </button>
        {#if open}<OpenNote {surface} />{/if}
      </li>
    {/each}
  </ul>
{/each}

<style>
  .said { position: absolute; width: 1px; height: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); }
  .notes-list { list-style: none; margin: 0 calc(-1 * var(--space-2)); padding: 0; }
  h3 { margin: var(--space-4) 0 var(--space-1); font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; color: var(--ink-paper-secondary); overflow-wrap: anywhere; }
  li { border-bottom: 1px solid var(--border-paper); scroll-margin-top: var(--panel-head, 0px); }
  li.open { background: var(--surface-paper-hover); }
  .note-row {
    display: flex; align-items: flex-start; gap: var(--space-3); width: 100%; box-sizing: border-box; padding: var(--space-2);
    border: none; background: none; cursor: pointer; text-align: left;
    font-family: var(--font-body); font-size: 1rem; line-height: 1.45; color: var(--ink-paper-primary);
  }
  .note-row:hover { background: var(--surface-paper-hover); }
  .note-row:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
  .words { min-width: 0; padding-top: 3px; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
  .place, .shut, .time { font-family: var(--font-ui); font-size: var(--text-ui-sm); font-variant-numeric: tabular-nums; color: var(--ink-paper-secondary); }
  .place, .shut { padding-top: 5px; }
  .shut { margin-left: auto; color: var(--accent-2-paper); }
  /* The line that is heard now. */
  li.now { box-shadow: inset 3px 0 0 var(--accent); }
</style>
