<script lang="ts">
  // The notes of one item, for a picture, a recording and a narrative. A note opens in its own row, at full length,
  // so its words never take height from the picture.
  import { formatMoment, isLostOnMap, mediaFragmentOfAnnotation, NO_MARK_ON_MAP, readingIdOf, stripMarkdown, type AObject, type Reading, type W3CAnnotation } from "@render/core";
  import { noteMarks, opensTogether, type NoteGroup } from "../note-list.js";
  import type { NoteSurface } from "../note-surface.svelte.js";
  import { bringIntoPane } from "../lib/bring-into-pane.js";
  import { onResized } from "../lib/resized.js";
  import { focusedIn } from "../lib/focus.js";
  import { navPosition } from "../product-copy.js";
  import NoteMark from "@render/svelte/NoteMark.svelte";
  import OpenNote from "./OpenNote.svelte";

  let { groups, surface, readings, item, now = null, onnotehover }: {
    groups: NoteGroup[];
    surface: NoteSurface;
    readings: Reading[];
    /** What the notes are on. */
    item: AObject;
    /** The note that the recording is at. */
    now?: string | null;
    /** A row gained the pointer or the focus, so the host can show its mark. Null: it left. */
    onnotehover?: ((id: string | null) => void) | undefined;
  } = $props();

  const uid = $props.id();
  const marks = $derived(noteMarks(groups, readings));
  const total = $derived(groups.reduce((n, g) => n + g.notes.length, 0));
  /** The open note, with the one that it is compared with. */
  const opened = $derived(opensTogether(groups).find((notes) => notes.some((n) => n.id === surface.selected)) ?? []);
  const nameOf = (note: W3CAnnotation) => readings.find((r) => r.id === readingIdOf(note))?.name ?? "";
  const rows: Record<string, HTMLElement | null> = $state({});
  // For a screen reader: Previous, Next and a change of reading replace the note while the focus stays on the control.
  let said = $state("");
  $effect(() => {
    const row = opened[0] && rows[opened[0].id]; // the first of two: the second follows it
    if (!row) { said = ""; return; }
    bringIntoPane(row);
    said = focusedIn(row)?.closest(".open-note") ? "" : opened.map((n) => `${opened.length > 1 ? `${nameOf(n)}: ` : ""}${stripMarkdown(surface.wordsOf(n).text)}`).join(" ");
  });
  // The open note stays on the screen when the panel gets another size, unless the visitor had scrolled it away.
  $effect(() => {
    const row = opened[0] && rows[opened[0].id], pane = row?.closest<HTMLElement>(".panel");
    if (!row || !pane) return;
    let seen = true;
    const look = new IntersectionObserver((is) => { seen = is.at(-1)!.isIntersecting; }, { root: pane });
    look.observe(row);
    const size = onResized([pane, row], () => { if (seen) bringIntoPane(row); });
    return () => { look.disconnect(); size.stop(); };
  });
  /** The open note has its end too. */
  const timeOf = (note: W3CAnnotation) => {
    const time = mediaFragmentOfAnnotation(note).time;
    return time && formatMoment(opened.includes(note) ? time : { start: time.start });
  };
</script>

<p class="said" aria-live="polite">{said}</p>
{#each groups as group (group.key)}
  {#if group.name}<h3 id="{uid}-{group.key}" dir="auto">{group.name}</h3>{/if}
  <ul class="notes-list" aria-label={group.name ? undefined : "Notes on this item"} aria-labelledby={group.name ? `${uid}-${group.key}` : undefined}>
    {#each group.notes as note, i (note.id)}
      {@const open = opened.includes(note)}
      {@const who = group.pairs ? nameOf(note) : ""}
      {@const time = timeOf(note)}
      <li class:open class:pair={group.pairs} class:now={note.id === now} bind:this={rows[note.id]} onmouseenter={() => onnotehover?.(note.id)} onmouseleave={() => onnotehover?.(null)}>
        <button type="button" class="note-row" aria-expanded={open} aria-current={open ? "true" : undefined}
          onclick={() => (open ? surface.close() : surface.open(note.id))}
          onfocus={() => onnotehover?.(note.id)} onblur={() => onnotehover?.(null)}>
          <NoteMark {...marks.get(note.id)!} />
          {#if open}
            <span class="place" dir={who ? "auto" : undefined}>{who || navPosition(group.start + i, total, "note")}{#if time}{" · "}{time}{/if}</span><span class="shut">Close</span>
          {:else}
            <span class="words" dir="auto">{#if who}<span class="time">{who}</span>{" "}{/if}{#if time}<span class="time">{time}</span>{" "}{/if}{stripMarkdown(surface.textOf(note)) || "A note without text"}</span>
          {/if}
        </button>
        {#if isLostOnMap(note, item)}<p class="lost">{NO_MARK_ON_MAP}.</p>{/if}
        {#if open}<OpenNote {note} {surface} name={who ? `${who} · ${surface.eyebrow}` : surface.eyebrow} />{/if}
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
  /* The two of a pair are one block. */
  li.pair:nth-child(odd) { border-bottom-color: transparent; }
  .note-row {
    display: flex; align-items: flex-start; gap: var(--space-3); width: 100%; box-sizing: border-box; padding: var(--space-2);
    border: none; background: none; cursor: pointer; text-align: left;
    font-family: var(--font-reading); font-size: var(--text-note); line-height: 1.45; color: var(--ink-paper-primary);
  }
  .note-row:hover { background: var(--surface-paper-hover); }
  .note-row:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
  .words { min-width: 0; padding-top: 3px; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
  .place, .shut, .time { font-family: var(--font-ui); font-size: var(--text-ui-sm); font-variant-numeric: tabular-nums; color: var(--ink-paper-secondary); }
  .place, .shut { padding-top: 5px; }
  .lost { margin: 0; padding: 0 var(--space-2) var(--space-2) calc(28px + var(--space-3) + var(--space-2)); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  .shut { margin-left: auto; color: var(--accent-2-paper); }
  /* The line that is heard now. */
  li.now { box-shadow: inset 3px 0 0 var(--accent); }
  /* Paper opens no note. */
  @media print {
    .words { display: block; overflow: visible; }
    li { break-inside: avoid; }
  }
</style>
