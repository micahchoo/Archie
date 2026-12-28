<script lang="ts">
  // The sidebar's note INDEX, shared by both readers. It locates a note; NotePopup is where the note is
  // read.
  import { commentOfAnnotation as commentOf, readingIdOf, tagsOfAnnotation as tagsOf, stripMarkdown, type Reading, type W3CAnnotation } from "@render/core";
  import type { NoteSurface } from "../note-surface.svelte.js";
  import { noteIndexOpenMark } from "../product-copy.js";
  import { readingColourOf } from "../reading-colour.js";

  let { annotations, surface, readings, activeReading, label, onopenfinder, onnotehover }: {
    annotations: W3CAnnotation[];
    surface: NoteSurface;
    /** Colours each entry's edge by the reading its note belongs to. */
    readings: Reading[];
    /** The reading the visitor chose (null = General notes). Its notes are listed first. */
    activeReading: string | null;
    /** The list's accessible name, while the list is not split into groups. */
    label?: string;
    /** A tag chip was clicked. Absent ⇒ no chips: a chip with no handler does nothing. */
    onopenfinder?: ((tag: string) => void) | undefined;
    /** An entry gained the pointer or focus, so the host can solo its mark. null = it left. */
    onnotehover?: ((id: string | null) => void) | undefined;
  } = $props();

  const uid = $props.id();
  /** `start` counts the entries listed above the group, so "Note 3 of 4" matches what the eye counts. */
  type NoteGroup = { key: string; name?: string; start: number; notes: W3CAnnotation[] };
  // The chosen reading's notes come first, because they are what the visitor asked for. Only
  // this list is reordered: the canvas and the whole-object frame read `annotations` general notes first.
  // The groups are named only when there are two to tell apart.
  const groups = $derived.by<NoteGroup[]>(() => {
    const active = readings.find((r) => r.id === activeReading);
    const own = active ? annotations.filter((a) => readingIdOf(a) === active.id) : [];
    if (!active || own.length === 0 || own.length === annotations.length) return [{ key: "general", start: 0, notes: annotations }];
    return [
      { key: "reading", name: active.name, start: 0, notes: own },
      { key: "general", name: "General notes", start: own.length, notes: annotations.filter((a) => readingIdOf(a) !== active.id) },
    ];
  });
</script>

{#each groups as group (group.key)}
  {#if group.name}<p class="group-name" id="{uid}-{group.key}">{group.name}</p>{/if}
  <ul class="notes-list" aria-label={group.name ? undefined : label} aria-labelledby={group.name ? `${uid}-${group.key}` : undefined}>
    {#each group.notes as it, i (it.id)}
      <li onmouseenter={() => onnotehover?.(it.id ?? null)} onmouseleave={() => onnotehover?.(null)}>
        <!-- Solo the mark on FOCUS too, not just hover (#11): keyboard tab + touch-focus light the note's
             mark on the canvas before commit, for tablet and phone readers who have no hover.

             Archie-dbbc / V60: while its note is open the entry MARKS POSITION and stops restating the
             text. Measured, the selected card and the floating card showed the same sentence in two type
             treatments ~900px apart, and expanding made it three. The entry keeps everything only an index
             can give (reading colour, tags, where you are in the list); what it drops is the copy of the
             prose that is, right now, fully legible on screen. `aria-current` says the same thing to a
             screen reader that `.active` says to the eye. -->
        <button class:active={it.id === surface.selected} aria-current={it.id === surface.selected ? "true" : undefined} style="border-left-color: {readingColourOf(it, readings) ?? 'transparent'}" onclick={() => (surface.selected = it.id)} onfocus={() => onnotehover?.(it.id ?? null)} onblur={() => onnotehover?.(null)}>
          {#if it.id === surface.selected}
            <span class="card-open">{noteIndexOpenMark(group.start + i, annotations.length)}</span>
          {:else}
            <span class="card-preview">{stripMarkdown(commentOf(it))}</span>
          {/if}
        </button>
        <!-- Card tags live OUTSIDE the card button (no nested buttons) and are their own facet triggers
             (Q-4): click one to open the finder pre-scoped with that tag. -->
        {#if onopenfinder && tagsOf(it).length}<span class="card-tags">{#each tagsOf(it) as t}<button type="button" class="tag tag-btn" onclick={() => onopenfinder(t)}>#{t}</button>{/each}</span>{/if}
      </li>
    {/each}
  </ul>
{/each}

<style>
  .notes-list { list-style: none; margin: 0; padding: 0; }
  /* Names a group in the same chrome voice as the "Notes · N" eyebrow above it. */
  .group-name { margin: 0 0 var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500; text-transform: uppercase; letter-spacing: 0.16em; color: var(--ink-paper-secondary); overflow-wrap: anywhere; }
  .notes-list + .group-name { margin-top: var(--space-4); }
  /* Note card — warm paper, generous corners. The 3px left edge carries the note's Reading colour
     (inline binding) and turns to the quiet accent signal on hover. */
  li > button {
    display: block; width: 100%; text-align: left; cursor: pointer;
    padding: var(--space-3) var(--space-4); margin-bottom: var(--space-3);
    background: var(--surface-paper-card); color: var(--ink-paper-primary);
    border: none; border-left: 3px solid transparent;
    border-radius: var(--radius-md);
    font-family: var(--font-body); font-size: 1.0625rem; line-height: 1.45;
    transition: background 160ms ease, border-color 160ms ease;
  }
  li > button:hover { background: var(--surface-paper-hover); border-left-color: var(--accent); }
  /* Selected note: the list shows which note the docked card currently holds. */
  li > button.active { background: var(--accent-muted); }
  /* 3-line preview clamp + a per-card tag row — the documented scan contract (system.md §Craft Notes):
     a dense list scans by shape, and tags (the cross-cutting discovery affordance) surface on the card. */
  .card-preview { display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  /* The open entry's position mark (Archie-dbbc / V60), in the index's own chrome voice — tracked
     uppercase, never body prose. The switch of VOICE is the point: the entry stops looking like a
     reading of the note and starts looking like a place in a list. */
  .card-open { display: block; font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500; text-transform: uppercase; letter-spacing: 0.16em; color: var(--ink-paper-secondary); }
  .card-tags { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }
  /* Quiet found-meta chips (mono, tinted) — not loud emerald fills; the emerald stays rationed. */
  .tag { font-family: var(--font-mono); font-size: 0.72rem; letter-spacing: 0.14em; text-transform: uppercase; color: var(--ink-paper-secondary); background: var(--surface-paper-hover); padding: 2px var(--space-3); border-radius: var(--radius-sm); }
  /* Clickable tag chip (Q-4 facet trigger) — button reset over the chip look; hover signals the
     cross-cutting discovery affordance with the rationed connector accent. */
  .tag-btn { border: none; cursor: pointer; transition: color 160ms ease, background 160ms ease; }
  .tag-btn:hover { color: var(--ink-paper-primary); background: var(--accent-muted); }
</style>
