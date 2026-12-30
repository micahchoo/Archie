<script lang="ts">
  // The one panel beside a picture or a recording: the item's name and the way to the next one, its readings, its
  // notes, and then what is written about the item itself. The same order and words as the visitor's page. A note opens
  // in its own row, with fields in the place of its text.
  import CloseMatches from "@render/svelte/CloseMatches.svelte";
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import { foldForSearch, isLostOnMap, readingLook, searchFor, searchIn, stripMarkdown, type AnnotationRecord, type ClientId, type Reading, type XyzTileSource } from "@render/core";
  import NoteMark from "@render/svelte/NoteMark.svelte";
  import { tick, type Snippet } from "svelte";
  import type { EditorModel } from "./editor-model.svelte.js";
  import type { ViewState } from "./view-state.svelte.js";
  import { BASE, type ReadingState } from "./reading-state.svelte.js";
  import type { PendingNote } from "./store.js";
  import { placeLabel } from "./geo-notes.js";
  import { serializePlace } from "./place.js";
  import { byline, editorLabel } from "./collab-attribution.js";
  import { HIDE, IS_HIDDEN } from "./hidden-items.js";
  import { WHAT_HIDE_DOES } from "./hidden-texts.js";
  import MapAreaForm from "./MapAreaForm.svelte";
  import CoverChoice from "./CoverChoice.svelte";
  import PictureActs from "./PictureActs.svelte";
  import type { Quarter, ReplaceQuestion } from "./turn-picture.js";

  let { vs, model, rdg, readings, medium, author, placingNote, pending, placing, commentOf, tagsOf, name, form, details,
    onitem, onopen, onclose, onstep, onreadings, onplace, onunplace, ondrop, oncsv, oncsvtemplate, onannotations, onreview, onmaparea, onturn, onreplace, oncover, onhide, mayWrite }: {
    vs: ViewState;
    model: EditorModel;
    rdg: ReadingState;
    readings: readonly Reading[];
    medium: "image" | "map" | "recording";
    author: ClientId;
    /** A place is being drawn: the form is folded, so that nothing in it is typed over. */
    /** A drag on the picture gives a note its place now, and makes no new one. */
    placingNote: boolean;
    /** Notes of the exhibit that came without a place, and the one that is being given its place. */
    pending: readonly PendingNote[];
    placing: string | null;
    commentOf: (r: AnnotationRecord) => string;
    tagsOf: (r: AnnotationRecord) => string[];
    /** The field with the item's name. */
    name: Snippet;
    /** The fields of the open note. */
    form: Snippet;
    /** The fields about the item. */
    details: Snippet;
    onitem: (id: string) => void;
    /** Open a note to write in it. */
    onopen: (id: string) => void;
    onclose: () => void;
    onstep: (dir: -1 | 1) => void;
    onreadings: () => void;
    /** `byKey`: without a pointer. */
    onplace: (id: string, byKey: boolean) => void;
    onunplace: () => void;
    ondrop: (note: PendingNote) => void;
    oncsv: (file: File) => void;
    oncsvtemplate: () => void;
    onannotations: (file: File) => void;
    onreview: () => void;
    /** This map gets another area. Not given: it cannot. */
    onmaparea?: ((map: XyzTileSource) => void) | undefined;
    /** Turn the picture of this item by a quarter, with its notes. The answer says why it did not. Not given: it cannot. */
    onturn?: ((id: string, quarter: Quarter) => Promise<string | null>) | undefined;
    /** Make this item the cover of the exhibit. Not given: it cannot. */
    oncover?: ((id: string) => void) | undefined;
    /** Give this item another file. `ask`: what the person has to know first. */
    onreplace?: ((id: string, file: File, ask: (about: ReplaceQuestion) => Promise<boolean>) => Promise<string | null>) | undefined;
    /** Hide this item from visitors, or show it again. Not given: it cannot. */
    onhide?: ((hide: boolean) => void) | undefined;
    /** False: this tab can only read, and has said so. */
    mayWrite: () => boolean;
  } = $props();

  const at = $derived(vs.OBJECTS.findIndex((o) => o.id === vs.currentObjectId));
  const item = $derived(vs.current);

  // --- Readings: which notes are on the picture and in the list. New notes get theirs at the tools. ---
  const chips = $derived([{ id: BASE, name: "General notes" }, ...readings]);
  const inReading = (id: string) => model.objNotes.filter((n) => (n.reading ?? BASE) === id).length;
  const nameOf = (id: string | undefined) => readings.find((r) => r.id === id)?.name;

  // --- The filter: narrows the LIST, and the notes to place, by text and tags, for one item. The marks stay. ---
  const FILTER_FROM = 8; // fewer notes than this fit on the screen
  let filter = $state("");
  $effect.pre(() => { void vs.canvasId; filter = ""; });
  const waitingHere = $derived(pending.filter((p) => p.objectId === vs.currentObjectId || !vs.OBJECTS.some((o) => o.id === p.objectId)));
  const textOf = (comment: string, tags: readonly string[]) => foldForSearch([comment, ...tags.map((t) => `#${t}`)].join(" "));
  const filterTexts = $derived(filter.trim() ? [...model.notes.map((r) => textOf(stripMarkdown(commentOf(r)), tagsOf(r))), ...waitingHere.map((p) => textOf(p.comment, p.tags))] : []);
  const search = $derived(searchIn(filterTexts, filter));
  const finds = (comment: string, tags: readonly string[]) => search.finds(textOf(comment, tags));
  // The open note stays, or it would close under the author's hands when its new text no longer matches.
  const listed = $derived(model.notes.filter((r) => r.logicalId === vs.editing || r.logicalId === vs.selected || finds(stripMarkdown(commentOf(r)), tagsOf(r))));
  const marks = $derived(new Map(model.dotItems.map((d) => [d.id, d.pin?.text ?? ""])));
  const numbers = $derived(new Map(model.notes.map((r, i) => [r.logicalId, i + 1])));

  // --- Notes to place: this item's own, then the rest as counts. A note whose item was removed waits everywhere, so
  // that its text is never out of reach. ---
  const toPlace = $derived(waitingHere.filter((p) => p.id === placing || finds(p.comment, p.tags)));
  const elsewhere = $derived(vs.OBJECTS.filter((o) => o.id !== vs.currentObjectId)
    .map((o) => ({ id: o.id, label: o.label, count: pending.filter((p) => p.objectId === o.id).length })).filter((o) => o.count > 0));
  let toPlaceEl = $state<HTMLElement | null>(null);
  async function goToPlaceOn(id: string) {
    onitem(id);
    await tick();
    toPlaceEl?.querySelector<HTMLElement>(".np-actions button")?.focus(); // the pressed line has left the list
  }

  /** The sections that show this item. */
  const shownIn = $derived((vs.currentExhibit?.sections ?? []).map((s, i) => ({ ...s, number: i + 1 })).filter((s) => s.objectId === vs.currentObjectId));

  // A note that is opened at its mark comes into view here. After the form is laid out; nothing moves when it is seen.
  let listEl = $state<HTMLElement | null>(null);
  $effect(() => {
    if (vs.editing) listEl?.querySelector(`[data-note-id="${CSS.escape(vs.editing)}"]`)?.parentElement?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  });

  let csvEl = $state<HTMLInputElement | null>(null);
  let wadmEl = $state<HTMLInputElement | null>(null);
  let aboutEl = $state<HTMLElement | null>(null);
  function take(input: HTMLInputElement, use: (file: File) => void) {
    const file = input.files?.[0];
    input.value = "";
    if (file) use(file);
  }
</script>

<div class="title">
  {@render name()}
  {#if vs.OBJECTS.length > 1}
    <span class="stepper" role="group" aria-label="Step through the items">
      <button type="button" aria-disabled={at <= 0} onclick={() => { if (at > 0) onstep(-1); }} aria-label="Previous item" title="Previous item ( [ )"><Icon of={icon.chevronLeft} /></button>
      <span class="at" aria-live="polite">Item {at + 1} of {vs.OBJECTS.length}</span>
      <button type="button" aria-disabled={at >= vs.OBJECTS.length - 1} onclick={() => { if (at < vs.OBJECTS.length - 1) onstep(1); }} aria-label="Next item" title="Next item ( ] )"><Icon of={icon.chevronRight} /></button>
    </span>
  {/if}
</div>

{#if item?.hidden}<p class="is-hidden">{IS_HIDDEN}</p>{/if}

<div class="readings" role="group" aria-label="Readings">
  {#if readings.length > 0 || !rdg.isVisible(BASE)}
    {#each chips as r (r.id)}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions (the pointer only lights its marks on the picture) -->
      <label class="chip" onmouseenter={() => (model.soloReading = r.id)} onmouseleave={() => (model.soloReading = null)} title={rdg.isVisible(r.id) ? "Hide these notes while you work" : "Show these notes"}>
        <input type="checkbox" checked={rdg.isVisible(r.id)} onchange={() => rdg.toggle(r.id)} aria-label={r.id === BASE ? `Show ${r.name}` : `Show the notes of ${r.name}`} />
        <NoteMark look={readingLook(r.id, readings)} /><bdi>{r.name}</bdi> <span class="count">{inReading(r.id)}</span>
      </label>
    {/each}
  {/if}
  <button type="button" class="text-link quiet" onclick={onreadings}>{#if readings.length === 0}<Icon of={icon.plus} /> New reading{:else}Manage readings…{/if}</button>
  {#if !rdg.isVisible(rdg.active)}<p>New notes go to {model.activeReadingLabel}, which is hidden.</p>
  {:else if rdg.active !== BASE}<p class="narrow">New notes go to {model.activeReadingLabel}. <button type="button" class="text-link quiet" onclick={() => rdg.setActive(BASE)}>Back to General notes</button></p>{/if}
</div>

<div class="notes-head">
  <div class="head-row">
    <h2 role="status">{#if listed.length < model.objNotes.length}{listed.length} of {model.objNotes.length} notes{:else}{listed.length === 0 ? "No notes yet" : listed.length === 1 ? "1 note" : `${listed.length} notes`}{/if}</h2>
    {#if model.showAttribution}
      <label class="who">By <select value={model.editorFilter} aria-label="Editor" onchange={(e) => (model.editorFilter = e.currentTarget.value)}>
        <option value="all">All editors</option>
        {#each model.editorOptions as e (e)}<option value={e}>{editorLabel(e, author)}</option>{/each}
      </select></label>
    {/if}
    {#if model.notes.length >= FILTER_FROM}<button type="button" class="text-link quiet" onclick={() => { aboutEl?.scrollIntoView({ block: "start" }); aboutEl?.focus({ preventScroll: true }); }}>About this {medium}</button>{/if}
  </div>
  {#if model.notes.length >= FILTER_FROM || filter}
    <input dir="auto" type="search" bind:value={filter} placeholder="Filter notes" aria-label="Filter notes" autocomplete="off" />
  {/if}
</div>

<CloseMatches search={{ close: search.close && listed.length + toPlace.length > 0 }} query={filter} texts={filterTexts} count={(q) => filterTexts.filter(searchFor(q).finds).length} ontry={(q) => (filter = q)} />
{#if toPlace.length > 0}
  <details class="fold" open>
    <summary>To place <span class="count">{toPlace.length}</span></summary>
    <ul bind:this={toPlaceEl} aria-label={`Notes to place on this ${medium}`}>
      {#each toPlace as p (p.id)}
        <li class="np-row" data-pending-id={p.id}>
          <p dir="auto">{p.comment}</p>
          {#if p.tags.length}<span class="meta">{p.tags.map((t) => `#${t}`).join(" ")}</span>{/if}
          <div class="np-actions">
            {#if p.id === placing}
              <span>Draw its box on the {medium}</span>
              <button type="button" class="text-link" onclick={onunplace}>Cancel</button>
            {:else}
              {#if medium !== "recording"}<button type="button" class="soft-btn" onclick={(e) => onplace(p.id, e.detail === 0)}>Place on {medium}</button>{/if}
              <button type="button" class="text-link" data-one-press onclick={() => ondrop(p)} title="Remove this imported note">Remove</button>
            {/if}
          </div>
        </li>
      {/each}
    </ul>
  </details>
{/if}
{#if elsewhere.length > 0 && !filter}
  <details class="fold" open={elsewhere.length <= 3}>
    <summary>To place on other items <span class="count">{elsewhere.reduce((n, o) => n + o.count, 0)}</span></summary>
    <ul>{#each elsewhere as o (o.id)}<li><button type="button" class="text-link" onclick={() => void goToPlaceOn(o.id)}>{o.count} on <bdi>{o.label}</bdi></button></li>{/each}</ul>
  </details>
{/if}

{#if model.notes.length === 0}
  <p class="empty">{model.objNotes.length > 0 ? (model.editorFilter !== "all" ? "No notes here from that editor. Try “All editors”." : "The notes on this item are hidden. Choose a reading above to show them.")
    : medium === "recording" ? "Play the recording, then add a note where it matters."
    : `Take Box or Outline above the ${medium}, then draw round what you want to write about.`}</p>
{:else if listed.length === 0 && toPlace.length === 0}
  <p class="empty">No notes match “{filter.trim()}”.</p>
{/if}
<!-- The keyboard and a screen reader reach the notes here, because the marks on the picture cannot take the focus. Each
     is a button that opens its note in place (Archie-f260 §4). Keyed by the note, so an edit keeps the focus. -->
<ul class="notes-list" aria-label="Notes on this item" bind:this={listEl}>
  {#each listed as r (r.logicalId)}
    {@const conflicted = model.conflictedNoteIds.has(r.logicalId)}
    {@const review = vs.selected === r.logicalId && conflicted}
    {@const open = review || (vs.editing === r.logicalId && !placingNote)}
    {@const place = placeLabel(r, item)}
    {@const reading = nameOf(r.reading)}
    <li class:open>
      <button type="button" class="note-opt" data-note-id={r.logicalId}
        aria-expanded={open} aria-controls={open ? `note-editor-${r.logicalId}` : undefined}
        onmouseenter={() => (vs.hoverNote = r.logicalId)} onmouseleave={() => (vs.hoverNote = null)}
        onclick={() => { if (open) onclose(); else onopen(r.logicalId); }}>
        <NoteMark look={readingLook(r.reading, readings)} text={marks.get(r.logicalId) ?? ""} />
        <span class="words">
          {#if open}
            <span class="which">Note {numbers.get(r.logicalId)} of {model.notes.length}</span>
          {:else}
            <span class="comment" dir="auto">{stripMarkdown(commentOf(r)) || "No text yet"}</span>
          {/if}
          <!-- An open note has the rest in its fields. -->
          {#if (!open && (place || reading || tagsOf(r).length > 0)) || model.showAttribution || conflicted}
            <span class="meta">
              {#if !open}
                {#if place}<span class="place" title={medium === "map" && !isLostOnMap(r, item) ? "Longitude and latitude of the centre of this place" : undefined}>{place}</span>{/if}
                {#if reading}<bdi>{reading}</bdi>{/if}
                {#each tagsOf(r) as t}<span class="tag">#{t}</span>{/each}
              {/if}
              {#if model.showAttribution}<span>{byline(r, model.versionsOf(r), author)}</span>{/if}
              {#if conflicted}<span class="conflict-badge" title="Two people edited this note — Review to resolve">Needs review</span>{/if}
            </span>
          {/if}
        </span>
        {#if open}<span class="shut">Close</span>{/if}
      </button>
      {#if open}
        <div class="note-editor-region" id={`note-editor-${r.logicalId}`}>
          {#if review}
            <!-- Two versions of the note: an edit would fail, so the way to Review stands in the place of the fields. -->
            <p>Two people edited this note. Choose in Review what stays; then you can edit it. The other version is kept in its history.</p>
            <button type="button" class="soft-btn" data-review onclick={onreview}>Review</button>
          {:else}
            {@render form()}
          {/if}
        </div>
      {/if}
    </li>
  {/each}
</ul>

<details class="fold imports">
  <summary>Import notes…</summary>
  {#if item && medium !== "recording"}
    <!-- A box is in pixels, so only for a picture or a map. -->
    <button type="button" class="text-link" onclick={() => { if (mayWrite()) csvEl?.click(); }} title="Columns: object, comment. Also x, y, w, h, tags and reading, when you have them. The header row comes first. In the object column goes the name of an item, or nothing for this one. A row without x, y, w, h waits under “To place”. With other columns, Archie asks what each of them holds.">From a CSV</button>
    <input bind:this={csvEl} type="file" accept=".csv,text/csv" hidden aria-label="Add notes from a CSV file" onchange={(e) => take(e.currentTarget, oncsv)} />
    <button type="button" class="text-link" onclick={oncsvtemplate} title="It has this exhibit's items in it already. Fill it in with Excel or Sheets, then add it here.">Download a starter CSV to fill in</button>
  {/if}
  <button type="button" class="text-link" onclick={() => { if (mayWrite()) wadmEl?.click(); }} title="From Archie or another annotation tool">From an annotation file</button>
  <input bind:this={wadmEl} type="file" accept=".json,application/json,application/ld+json" hidden aria-label="Add notes from a file" onchange={(e) => take(e.currentTarget, onannotations)} />
</details>

{#if item}
  <section class="about" aria-labelledby="about-item">
    <h2 id="about-item" tabindex="-1" bind:this={aboutEl}>About this {medium}</h2>
    {#if shownIn.length > 0}
      <p class="shown-in">Shown in the narrative:
        {#each shownIn as s, i (s.id)}{i > 0 ? ", " : ""}<a class="text-link" href={serializePlace({ kind: "narrative", slug: vs.currentSlug, sectionId: s.id })} title={s.title}>Section {s.number}</a>{/each}
      </p>
    {/if}
    {#if onmaparea && item.tileSource?.kind === "xyz"}
      {#key item.id}<MapAreaForm map={item.tileSource} notes={model.objNotes} nameOf={(r) => stripMarkdown(commentOf(r)) || "No text yet"} {mayWrite} onsave={onmaparea} />{/key}
    {/if}
    {#if onturn && onreplace}
      {#key item.id}<PictureActs {item} {mayWrite} onturn={(quarter) => onturn(item.id, quarter)} onreplace={(file, ask) => onreplace(item.id, file, ask)} />{/key}
    {/if}
    <CoverChoice exhibit={vs.currentExhibit} id={item.id} {oncover} />
    {@render details()}
    {#if onhide}
      <div class="hide">
        <label data-one-press><input type="checkbox" checked={item.hidden ?? false} onchange={(e) => onhide(e.currentTarget.checked)} aria-describedby="what-hide-does" /> {HIDE}</label>
        <p id="what-hide-does">{WHAT_HIDE_DOES}</p>
      </div>
    {/if}
  </section>
{/if}

<style>
  /* Where the row of tools has no room for the way back to General notes (NotesInto). */
  .narrow { display: none; }
  @media (max-width: 760px) { .narrow { display: block; } }
  /* The sizes and gaps of the visitor's panel (packages/reader: PanelHead, NoteControls, NoteList). */
  .title { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 var(--space-3); padding: var(--space-2) 0 var(--space-1); }
  .stepper { display: inline-flex; align-items: center; margin-left: calc(-1 * var(--space-2)); font-family: var(--font-ui); font-size: var(--text-ui-sm); font-variant-numeric: tabular-nums; color: var(--ink-paper-secondary); white-space: nowrap; }
  .stepper button { width: 32px; height: 32px; padding: 0; background: none; border: none; border-radius: var(--radius-sm); cursor: pointer; font-size: 1.1rem; color: var(--ink-paper-primary); }
  .stepper button[aria-disabled="true"] { opacity: 0.32; cursor: default; } /* as in the reader; `disabled` would drop the keyboard */
  .stepper button:hover:not([aria-disabled="true"]) { background: var(--surface-paper-hover); }
  /* Within the row, whose list would cut the ring; and a chip shows the ring of the choice that it holds. */
  .chip:focus-within, .note-opt:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
  h2 { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; color: var(--ink-paper-secondary); }
  h2:focus { outline: none; }

  .readings { display: flex; flex-wrap: wrap; align-items: center; gap: 2px var(--space-1); margin: 0 0 var(--space-1); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  .readings p { flex: 1 0 100%; margin: 0; }
  .chip { position: relative; display: inline-flex; align-items: center; gap: var(--space-1); max-width: 100%; box-sizing: border-box; min-height: 32px; padding: 0 var(--space-2) 0 var(--space-1); border-radius: var(--radius-sm); cursor: pointer; }
  .chip input { position: absolute; inset: 0; margin: 0; opacity: 0; cursor: pointer; }
  .chip :global(.note-mark) { width: 18px; height: 19px; }
  .chip:hover { background: var(--surface-paper-hover); }
  .chip:has(:checked) { color: var(--ink-paper-primary); }
  .chip:not(:has(:checked)) bdi { text-decoration: line-through; }
  .chip:not(:has(:checked)) :global(.note-mark) { opacity: 0.4; }
  .count { font-weight: 400; font-variant-numeric: tabular-nums; color: var(--ink-paper-secondary); }
  .quiet { min-height: 32px; font-size: var(--text-ui-sm); }

  .notes-head { position: sticky; top: 0; z-index: 2; margin: 0 calc(-1 * var(--panel-inset)); padding: 0 var(--panel-inset); background: var(--surface-paper); border-bottom: 1px solid var(--border-paper); }
  :global(.low) .notes-head { position: static; }
  .head-row { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); min-height: 40px; }
  .who { font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  .who select { min-height: 28px; font: inherit; color: var(--ink-paper-primary); background: none; border: 1px solid var(--border-control); border-radius: var(--radius-sm); }
  input[type="search"] { display: block; box-sizing: border-box; width: 100%; min-height: 32px; margin-bottom: var(--space-2); padding: 0 var(--space-3); font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-paper-primary); background: var(--surface-paper-card); border: 1px solid var(--border-control); border-radius: var(--radius-sm); }

  ul { list-style: none; margin: 0; padding: 0; }
  .notes-list { margin: 0 calc(-1 * var(--space-2)); }
  .notes-list > li { border-bottom: 1px solid var(--border-paper); scroll-margin-top: 41px; }
  .notes-list > li.open { background: var(--surface-paper-hover); }
  .note-opt { display: flex; align-items: flex-start; gap: var(--space-3); width: 100%; box-sizing: border-box; padding: var(--space-2); border: none; background: none; cursor: pointer; text-align: left; font-family: var(--font-reading); font-size: var(--text-note); line-height: 1.45; color: var(--ink-paper-primary); }
  .note-opt:hover { background: var(--surface-paper-hover); }
  .words { flex: 1; min-width: 0; padding-top: 3px; }
  .comment { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; overflow-wrap: anywhere; }
  .which, .shut, .meta { font-family: var(--font-ui); font-size: var(--text-ui-sm); font-variant-numeric: tabular-nums; color: var(--ink-paper-secondary); }
  .shut { padding-top: 5px; color: var(--accent-2-paper); }
  .meta { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); overflow-wrap: anywhere; }
  .conflict-badge { font-weight: 600; color: var(--semantic-error); }
  .note-editor-region { padding: 0 var(--space-2) var(--space-2); }
  .note-editor-region p { margin: 0 0 var(--space-3); font-size: var(--text-note); line-height: 1.5; }
  .empty { margin: var(--space-4) 0; font-size: var(--text-note); line-height: 1.5; color: var(--ink-paper-secondary); }

  .fold { margin: var(--space-2) 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); }
  summary { min-height: 32px; line-height: 32px; cursor: pointer; color: var(--ink-paper-secondary); }
  summary:hover { color: var(--ink-paper-primary); }
  .fold .text-link { min-height: 28px; font-size: inherit; }
  .imports > .text-link { display: block; margin-left: var(--space-4); }
  .np-row { padding: var(--space-2) 0; border-top: 1px solid var(--border-paper); }
  .np-row p { margin: 0; font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.45; }
  .np-actions { display: flex; align-items: center; gap: var(--space-3); margin-top: var(--space-1); }

  .about { margin-top: var(--space-4); padding-block: var(--space-4) var(--space-5); border-top: 1px solid var(--border-paper); }
  .about h2 { margin-bottom: var(--space-3); scroll-margin-top: 5rem; }
  .is-hidden { margin: 0 0 var(--space-1); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  .hide { margin-top: var(--space-5); font-family: var(--font-ui); }
  .hide label { display: flex; align-items: center; gap: var(--space-2); font-size: var(--text-ui-sm); cursor: pointer; }
  .hide input { margin: 0; accent-color: var(--accent); }
  .hide p { margin: var(--space-1) 0 0; font-size: var(--text-ui-xs); line-height: 1.5; color: var(--ink-paper-secondary); }
  .shown-in { margin: 0 0 var(--space-3); font-size: var(--text-note); line-height: 1.5; color: var(--ink-paper-secondary); }
</style>
