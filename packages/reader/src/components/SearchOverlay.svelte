<script lang="ts">
  // Mode-independent finder overlay (Q-3/Q-4). ONE discovery surface mounted at the ExhibitView level
  // that works in BOTH grid and narrative exhibits (the narrative has no note list, so this overlay is
  // its only finder). It is a PURE FINDER: it never touches canvas/reading state — selecting a result
  // emits `select(noteId)` and ExhibitView's arriveAtNote flips to the right reading + object + fits the
  // camera. The index is built over the FLATTENED note tree (base + every reading page), so a note that
  // lives only in a non-active reading is still findable (note-tree.flattenNotes — the ONE walk).
  import CloseMatches from "@render/svelte/CloseMatches.svelte";
  import Icon from "@render/svelte/Icon.svelte";
  import NoteMark from "@render/svelte/NoteMark.svelte";
  import * as icon from "@render/svelte/icons";
  import { readingIdOf, readingLook, tagsOfAnnotation, type Reading, type W3CAnnotation } from "@render/core";
  import { buildSearchIndex, filterResults, searchNotes, locateNotes, type SearchDoc } from "../lib/search-index.js";
  import { flattenNotes } from "../note-tree.js";
  import { inPlace } from "../lib/in-place.js";
  import { dialog } from "../lib/dialog-a11y.js";
  import { useReader } from "../reader.svelte.js";

  const reader = useReader();

  let { data, exhibitTitle = "", objects = [], sections = null, readings = [], initialTag = null, hrefOf, onselect, onclose }: {
    /** The published exhibit's note tree — base notes + per-reading overlays, flattened into the index. */
    data: {
      annotationsByObject: Record<string, W3CAnnotation[]>;
      readingAnnotationsByObject: Record<string, Record<string, W3CAnnotation[]>>;
    };
    /** For a search that names the exhibit too. */
    exhibitTitle?: string;
    /** The exhibit's objects, for NAMING a hit's place (V106). The note maps above are keyed by object
     *  id, so which object is already known here — what is missing without this is what it is CALLED.
     *  Optional and defaulting to `[]`: absent, every result simply renders with no locus line, which
     *  is what shipped before Archie-9eeb. */
    objects?: readonly { id: string; label: string }[];
    /** The narrative spine, when this exhibit has one — a hit in a narrative names its section too. */
    sections?: readonly { id: string; title: string; objectId: string }[] | null;
    /** The exhibit's readings. With one or more, each result says whose note it is. */
    readings?: readonly Reading[];
    /** Pre-scope the finder with this tag active as a facet (a tag chip elsewhere opened the overlay). */
    initialTag?: string | null;
    hrefOf: (noteId: string) => string;
    /** A result was picked → land on that note (ExhibitView.arriveAtNote). The overlay closes itself. */
    onselect: (noteId: string) => void;
    onclose: () => void;
  } = $props();

  const titleId = $props.id();

  // Build the flat index ONCE per open (the note tree is stable for a loaded exhibit). flattenNotes
  // de-dupes by id across base + reading overlays, so each note is one searchable doc.
  // svelte-ignore state_referenced_locally -- ONCE-per-open is the design (comment above): the note
  // tree is stable for a loaded exhibit, and the overlay remounts per open.
  const flat = flattenNotes(data);
  // svelte-ignore state_referenced_locally -- as above
  const itemOf = locateNotes(data, objects);
  // svelte-ignore state_referenced_locally -- as above
  const index = buildSearchIndex(flat, (id) => `${itemOf.get(id)?.objectLabel ?? ""}\n${exhibitTitle}`);

  // The full tag vocabulary across the exhibit — the facet chips the finder offers (sorted, de-duped).
  const allTags = $derived.by(() => {
    const s = new Set<string>();
    for (const a of flat) for (const t of tagsOfAnnotation(a)) s.add(t);
    return [...s].sort((x, y) => x.localeCompare(y));
  });

  // WHERE each note lives, in the reader's nouns (V106, Archie-9eeb). Derived, not stored: `objects`
  // and `sections` are props, and a narrative's spine can change under the overlay in principle.
  // This builds no address — `ExhibitView.svelte`'s `locus` is the one address writer, and
  // `choose` routes through `arriveAtNote`, which feeds that writer. See `locateNotes`.
  const placeOf = $derived(locateNotes(data, objects, sections));

  // Called as on the item (NoteControls.svelte): there, a visitor sees the same name and the same mark.
  const readingOf = new Map(flat.map((a) => [a.id, readingIdOf(a) ?? null]));
  const readingName = (id: string | null) => (id === null ? "General notes" : readings.find((r) => r.id === id)?.name);

  let query = $state("");
  // Active tag facets (OR'd by filterResults). Seeded from a chip that opened the overlay pre-scoped.
  // svelte-ignore state_referenced_locally -- seed-once by design: the chip that opened the overlay
  // pre-scopes the facets; the user owns activeTags from then on.
  let activeTags = $state<string[]>(initialTag ? [initialTag] : []);

  function toggleTag(t: string): void {
    activeTags = activeTags.includes(t) ? activeTags.filter((x) => x !== t) : [...activeTags, t];
  }

  // PURE filter (search-index.filterResults): tags OR each other (union), the text query ANDs that union.
  const search = $derived(searchNotes(index, query));
  const results = $derived<SearchDoc[]>(filterResults(index, query, activeTags, search));

  const nothing = $derived(`No notes match${query ? ` “${query}”` : ""}${activeTags.length ? ` in ${activeTags.map((t) => `#${t}`).join(", ")}` : ""}.`);

  function choose(noteId: string): void {
    onselect(noteId); // ExhibitView.arriveAtNote — flips reading + object + fits camera
    onclose(); // a pure finder: close on select, never mutate canvas state here
  }
</script>

<!-- Scrim + panel as SIBLINGS (NoteLightbox pattern): the scrim is a click-to-close
     backdrop; Esc is wired by the dialog a11y pass (Q-5). -->
<div class="finder-scrim" role="presentation" onclick={onclose}></div>
<!-- Dialog a11y (Q-5): role=dialog + aria-modal; `use:dialog` traps Tab inside the panel, moves focus
     into it on open (lands on the search input), binds ESC, and returns focus to the trigger on close. -->
<div class="finder" role="dialog" aria-modal={reader.modal} aria-labelledby={titleId} use:dialog={{ onclose }}>
  <header class="finder-head">
    <span class="eyebrow" id={titleId}>Search notes</span>
    <button class="finder-close" onclick={onclose} aria-label="Close the search"><Icon of={icon.close} /></button>
  </header>

  <input
    class="finder-input"
    type="search"
    placeholder="Search notes and tags"
    aria-label="Search notes and tags"
    data-dialog-autofocus
    bind:value={query}
  />

  {#if allTags.length > 0}
    <div class="finder-facets" role="group" aria-label="Filter by tag">
      {#each allTags as t (t)}
        <button
          type="button"
          class="facet"
          class:on={activeTags.includes(t)}
          aria-pressed={activeTags.includes(t)}
          onclick={() => toggleTag(t)}
        >#{t}</button>
      {/each}
    </div>
  {/if}

  <p class="finder-count" class:finder-empty={results.length === 0} role="status">{results.length === 0 ? nothing : `${results.length} ${results.length === 1 ? "note" : "notes"}`}</p>
  <CloseMatches search={{ close: search.close && results.length > 0 }} {query} texts={index.map((d) => d.find)} count={(q) => filterResults(index, q, activeTags).length} ontry={(q) => (query = q)} />
  <ul class="finder-results">
    {#each results as r (r.id)}
      {@const where = placeOf.get(r.id)}
      {@const reading = readingOf.get(r.id) ?? null}
      {@const whose = readings.length > 0 ? readingName(reading) : undefined}
      <li>
        <a class="result" href={hrefOf(r.id)} onclick={inPlace(() => choose(r.id))}>
          <!-- WHERE the hit lives, before WHAT it says. Per-ROW, not a group header: mirador's
               `SearchHit.jsx:120-125` renders the canvas label inline above each hit's snippet, which
               is what a relevance-ranked list needs. clover-iiif's `ContentSearch.tsx:83-88` header-
               per-canvas idiom is the better shape for ITS list and the wrong one for ours — it
               groups by `target.source.id` (`:50-58`), and grouping the results by object
               would reorder it by place instead of by match quality. Section naming follows quire,
               the one corpus system that labels a hit by narrative unit rather than by canvas
               (`content/_assets/javascript/application/index.js:108-109`). -->
          {#if where || whose}
            <span class="result-locus">
              {#if where}<span class="locus-object">{where.objectLabel}</span>{/if}
              {#if where?.sectionTitle}<span class="locus-section">{where.sectionTitle}</span>{/if}
              {#if whose}<span class="locus-reading"><NoteMark look={readingLook(reading, readings)} /><bdi>{whose}</bdi></span>{/if}
            </span>
          {/if}
          <span class="result-body">{r.body}</span>
          {#if r.tags.length}<span class="result-tags">{#each r.tags as t}<span class="tag">#{t}</span>{/each}</span>{/if}
        </a>
      </li>
    {/each}
  </ul>
</div>

<style>
  /* Warm dim + blur scrim, matching NoteLightbox — the finder floats over the read. */
  .finder-scrim { position: fixed; inset: 0; background: var(--scrim-dim); z-index: 60; }
  .finder {
    position: fixed; z-index: 61; top: 12cqh; left: 50%; transform: translateX(-50%);
    width: min(92cqw, 640px); max-height: 76cqh; box-sizing: border-box;
    display: flex; flex-direction: column; gap: var(--space-3);
    padding: var(--space-5) var(--space-5) var(--space-4);
    background: var(--surface-paper); color: var(--ink-paper-primary);
    border: none; border-radius: var(--radius-lg, var(--radius-md));
    box-shadow: var(--shadow-lift-mid);
  }
  .finder > :global(.close-matches) { padding: 0; } /* the column has its own gaps, and none for an empty line */
  .finder > :global(.close-matches:empty) { margin-bottom: calc(-1 * var(--space-3)); }
  .finder-count { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-variant-numeric: tabular-nums; color: var(--ink-paper-secondary); }
  .finder-head { display: flex; align-items: baseline; justify-content: space-between; }
  .eyebrow { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500; color: var(--ink-paper-muted); }
  .finder-close { background: none; border: none; cursor: pointer; color: var(--ink-paper-muted); font-size: 1.4rem; line-height: 1; padding: 0; transition: color 160ms ease; }
  .finder-close:hover { color: var(--accent); }

  .finder-input {
    width: 100%; box-sizing: border-box; padding: var(--space-3) var(--space-4);
    font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.4;
  }

  /* Tag facets — quiet chips; the active facets fill with the rationed connector accent.
     Its height is fixed on both sides. `max-height`, because a big exhibit has more than a hundred tags
     and they would push every result out of the panel. `flex: none`, because a long list of results
     would crush the tags to a line of 8px. Only the results shrink. */
  .finder-facets { display: flex; flex-wrap: wrap; gap: var(--space-2); flex: none; max-height: 20cqh; overflow-y: auto; }
  .facet {
    font-family: var(--font-ui); font-size: var(--text-ui-xs);
    color: var(--ink-paper-secondary); background: var(--surface-paper-hover);
    border: 1px solid transparent; border-radius: var(--radius-sm); padding: 2px var(--space-3); cursor: pointer;
    transition: color 160ms ease, background 160ms ease, border-color 160ms ease;
  }
  .facet:hover { color: var(--ink-paper-primary); border-color: var(--border-canvas-emphasis); }
  @media (forced-colors: active) { .facet.on { outline: 2px solid Highlight; } }
  .facet.on { color: var(--ink-on-accent, var(--ink)); background: var(--accent-2); border-color: var(--accent-2); }

  /* Takes the height that the head, the field and the tags leave, and scrolls. */
  .finder-results { list-style: none; margin: 0; padding: 0; overflow-y: auto; flex: 1 1 auto; }
  .finder-results li { margin-bottom: var(--space-2); }
  .result {
    display: block; text-decoration: none;
    padding: var(--space-3) var(--space-4);
    background: var(--surface-paper-card); color: var(--ink-paper-primary);
    border-left: 3px solid transparent; border-radius: var(--radius-md);
    font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.45;
    transition: background 160ms ease, border-color 160ms ease;
  }
  .result:hover { background: var(--surface-paper-hover); border-left-color: var(--accent); }
  /* The locus line (V106) — quiet, above the prose: place first, then what was said there. It
     reads as an eyebrow, not as content, so it never competes with the note body for the eye. */
  .result-locus { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2); margin-bottom: var(--space-2); }
  .locus-object { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 500; color: var(--ink-paper-secondary); }
  /* The section reads as subordinate to the object it sits on — same scale, lighter ink, own marker. */
  .locus-section { font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-paper-muted); }
  .locus-section::before { content: "§ "; }
  .locus-reading { display: inline-flex; align-items: baseline; gap: var(--space-1); font-size: var(--text-ui-xs); color: var(--ink-paper-secondary); }
  .locus-reading :global(.note-mark) { align-self: center; width: 14px; height: 15px; }
  .result-body { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .result-tags { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }
  .tag { font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-paper-secondary); background: var(--surface-paper-hover); padding: 2px var(--space-3); border-radius: var(--radius-sm); }

  .finder-empty { font-family: var(--font-ui); font-size: var(--text-note); color: var(--ink-paper-secondary); padding: var(--space-4); background: var(--surface-paper-hover); border-radius: var(--radius-md); }
</style>
