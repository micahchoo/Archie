<script lang="ts">
  import CloseMatches from "@render/svelte/CloseMatches.svelte";
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface canvas
 * @composes ExhibitHeader, Menu, with App's Undo line and the example's banner as snippets
 * @variants empty, list, list with a selection; read-only; wide (one line of columns), narrow (item and reading under the text)
 * @constraint one flat list; the text of a note is edited on its item, and a row leads there
 */
  // All notes of the exhibit, whatever item they are on: to find one, and to do the same thing to several.
  import { tick, untrack, type Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { pictureOf, placeIn, readingLook, type AnnotationRecord, type LogicalId, type Reading } from "@render/core";
  import type { ObjectMeta } from "./store.js";
  import ExhibitHeader from "./ExhibitHeader.svelte";
  import Menu from "./Menu.svelte";
  import { listedRows, noteRows, searchRows, sizeOf, type NoteRow, type NotesLook } from "./note-rows.js";
  import { createNoteActs, type NoteActsDeps } from "./note-acts.js";
  import { applyClick, type SelectionState } from "./overview-selection.js";
  import NoteMark from "@render/svelte/NoteMark.svelte";
  import { modality } from "./modality.svelte";
  import { matches } from "./shortcuts.js";
  import { serializePlace } from "./place.js";

  let { slug, title, notes, ready, objects, sectionCount, readings, canvasIdOf, look, store, thumbFor, canWrite, conflictedIds, onopen, onback, safety, actions, banner, status }: {
    slug: string;
    title: string;
    /** One record for each note, oldest first. */
    notes: readonly AnnotationRecord[];
    /** False while the notes are read. */
    ready: boolean;
    objects: readonly ObjectMeta[];
    sectionCount: number;
    readings: readonly Reading[];
    canvasIdOf: (objectId: string) => string;
    /** App's own, so that the way back finds the page as the author left it. */
    look: NotesLook;
    store: NoteActsDeps;
    thumbFor: (object: ObjectMeta) => string;
    canWrite: boolean;
    /** Notes with two versions. They are settled in Review, on their item. */
    conflictedIds: ReadonlySet<string>;
    onopen: (id: string) => void;
    onback: () => void;
    safety: Snippet;
    actions: Snippet;
    banner?: Snippet | undefined;
    status?: Snippet | undefined;
  } = $props();

  const acts = createNoteActs(untrack(() => store));
  const narrow = new MediaQuery("(max-width: 760px)", false);
  const SHAPE = 4 / 3;

  const rows = $derived(noteRows(notes, objects, canvasIdOf));
  const search = $derived(searchRows(rows, look.search));
  const listed = $derived(listedRows(rows, look, search));
  const filtered = $derived(!!(look.search.trim() || look.reading || look.itemId));
  const kinds = $derived(new Map([{ id: "base", name: "General notes" }, ...readings]
    .map((r) => [r.id, { name: r.name, look: readingLook(r.id, readings) }])));
  const withNotes = $derived(new Set(rows.map((r) => r.object.id)));
  // A reading or an item can go while the list is filtered by it, and then the filter would hide all with no way to see why.
  $effect(() => {
    if (look.reading && !kinds.has(look.reading)) look.reading = "";
    if (look.itemId && !withNotes.has(look.itemId)) look.itemId = "";
  });
  function showAll() {
    look.search = look.reading = look.itemId = "";
    void tick().then(() => list?.querySelector<HTMLElement>("[data-note-id]")?.focus()); // the button is gone
  }

  // --- The way back: the same place, and the keyboard on the row that was opened ---
  let list = $state<HTMLElement>();
  const scroller = () => (narrow.current ? document.scrollingElement : list);
  const rowOf = (id: string) => list?.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(id)}"]`);
  $effect(() => {
    if (!list) return;
    untrack(() => {
      const { top, opened } = look;
      const place = () => {
        const at = scroller(), row = opened ? rowOf(opened) : null;
        if (at) at.scrollTop = top;
        row?.focus({ preventScroll: true });
        row?.scrollIntoView({ block: "nearest" }); // an edit can have moved it
      };
      place();
      if (narrow.current) requestAnimationFrame(place); // after Back the browser puts the window at a place of its own
    });
    return () => { if (narrow.current) scrollTo(0, 0); }; // there the window scrolls, and the next page must not start where this one was
  });
  function keepTop() { look.top = scroller()?.scrollTop ?? 0; }
  /** Another order or filter is another list, so it starts at its top. */
  function fromTop() { look.opened = null; look.top = 0; const at = scroller(); if (at) at.scrollTop = 0; }
  function open(id: string) {
    keepTop();
    look.opened = id;
    onopen(id);
  }

  // --- Several notes at once ---
  let selecting = $state(false);
  let picked = $state.raw<SelectionState>({ selection: new Set(), anchor: null });
  // Only what is in the list: nobody deletes a note that the filter hides.
  const chosen = $derived(listed.filter((r) => picked.selection.has(r.id)).map((r) => r.id as LogicalId));
  const free = $derived(listed.filter((r) => !conflictedIds.has(r.id)).map((r) => r.id));
  const clear = () => (picked = { selection: new Set(), anchor: null });
  function select(on: boolean) { selecting = on; clear(); }
  function press(row: NoteRow, e: MouseEvent) {
    if (!selecting) open(row.id);
    else if (!conflictedIds.has(row.id)) picked = applyClick(picked, row.id, { meta: !e.shiftKey, shift: e.shiftKey }, free);
  }
  function remove() {
    acts.remove(chosen);
    clear();
    void tick().then(() => document.querySelector<HTMLElement>("[data-undo]")?.focus());
  }
  /** As in the form of a note: the tags are given when the author leaves the field. */
  function tag(e: Event) {
    const field = e.currentTarget as HTMLInputElement;
    acts.tag(chosen, field.value);
    field.value = "";
  }
  /** An act can take notes out of a filtered list, and with them the control that had the keyboard. It goes to the row
   *  that took the place of the first one, or to what is there when no row is left. */
  function move(to: Reading | null) {
    const at = listed.findIndex((r) => r.id === chosen[0]);
    acts.move(chosen, to);
    void tick().then(() => {
      if (chosen.length > 0) return;
      const next = listed[Math.min(at, listed.length - 1)];
      ((next && rowOf(next.id)) ?? document.querySelector<HTMLElement>("[data-notes-rest]"))?.focus();
    });
  }
  const moves = $derived([...kinds].map(([id, k]) => ({ label: k.name, run: () => move(readings.find((r) => r.id === id) ?? null) })));
  $effect(() => { if (!canWrite && selecting) untrack(() => select(false)); });

  function onKey(e: KeyboardEvent) {
    if (e.defaultPrevented || e.isComposing || modality.hasScrim || modality.hasFloater || !selecting) return;
    const typing = (e.target as HTMLElement).matches("input, select, textarea");
    if (matches(e, "Esc")) { e.preventDefault(); if (chosen.length > 0) clear(); else select(false); }
    else if (typing) return;
    else if (matches(e, "⌘A")) { e.preventDefault(); picked = { selection: new Set(free), anchor: null }; }
    else if (matches(e, "⌫") && chosen.length > 0) { e.preventDefault(); remove(); }
  }
  const glyphOf = (o: ObjectMeta) => (o.mediaType === "video" ? icon.play : o.mediaType === "sound" ? icon.music : icon.picture);
</script>

<svelte:window onkeydown={onKey} />
<svelte:document onscrollcapture={keepTop} />

{#snippet kindOf(id: string)}
  {@const kind = kinds.get(id)}
  {#if kind}<span class="kind"><NoteMark look={kind.look} /><span class="name">{kind.name}</span></span>{/if}
{/snippet}

<main class="page">
  <ExhibitHeader page="notes" {slug} {title} itemCount={objects.length} noteCount={rows.length} {sectionCount} {onback} {safety} {actions} />
  {@render banner?.()}

  {#if rows.length === 0}
    <div class="none" hidden={!ready}>
      <p>This exhibit has no notes yet. A note says something about a part of an item, or about the whole item.</p>
      {#if canWrite}<p><a class="text-link" href={serializePlace({ kind: "overview", slug })}>{objects.length > 0 ? "Open an item to write the first note" : "Add media first"}</a></p>{/if}
    </div>
  {:else}
    {#if rows.length > 1}
      <div class="tools">
        <div class="search-field">
          <label>
            <span class="glass" aria-hidden="true"><Icon of={icon.search} /></span>
            <input type="search" placeholder="Search notes and tags" aria-label="Search notes and tags" autocomplete="off" data-notes-rest={listed.length > 0 || undefined} bind:value={look.search} oninput={fromTop} />
          </label>
          {#if look.search}<button type="button" class="clear" onclick={() => { look.search = ""; fromTop(); }} aria-label="Clear search" title="Clear search"><Icon of={icon.close} /></button>{/if}
        </div>
        <div class="sort-field choices">
          {#if readings.length > 0}
            <select bind:value={look.reading} onchange={fromTop} aria-label="Show notes of">
              <option value="">{narrow.current ? "Readings" : "All readings"}</option>
              {#each kinds as [id, k] (id)}<option value={id}>{k.name}</option>{/each}
            </select>
          {/if}
          {#if withNotes.size > 1}
            <select bind:value={look.itemId} onchange={fromTop} aria-label="Show notes on">
              <option value="">{narrow.current ? "Items" : "All items"}</option>
              {#each objects as o (o.id)}{#if withNotes.has(o.id)}<option value={o.id}>{o.label}</option>{/if}{/each}
            </select>
          {/if}
          <select bind:value={look.order} onchange={fromTop} aria-label="Sort notes">
            <option value="newest">{narrow.current ? "Newest" : "Newest first"}</option>
            <option value="item">{narrow.current ? "Item order" : "In item order"}</option>
          </select>
        </div>
        <span class="found" role="status">{filtered ? `${listed.length} of ${rows.length}` : ""}</span>
        {#if canWrite}<button type="button" class="pick" class:on={selecting} aria-pressed={selecting} onclick={() => select(!selecting)}>Select</button>{/if}
      </div>
    {/if}

    {#if listed.length === 0}
      <p class="none">No notes match. <button type="button" class="text-link" data-notes-rest onclick={showAll}>Show all notes</button></p>
    {/if}
    <div class="close"><CloseMatches search={{ close: search.close && listed.length > 0 }} query={look.search} /></div>
    <ul class="list" class:plain={readings.length === 0} aria-label="Notes of this exhibit" bind:this={list}>
      {#each listed as r (r.id)}
        {@const thumb = thumbFor(r.object)}
        {@const size = sizeOf(r.object)}
        {@const picture = size && pictureOf(r.box, size.width, size.height, SHAPE)}
        {@const held = conflictedIds.has(r.id)}
        {@const on = selecting && picked.selection.has(r.id)}
        <li>
          <button type="button" class="row" class:on data-note-id={r.id} aria-pressed={selecting ? on : undefined} aria-disabled={(selecting && held) || undefined} onclick={(e) => press(r, e)}>
            <span class="picture" aria-hidden="true">
              {#if thumb}<img class:whole={!picture} src={thumb} alt="" loading="lazy" decoding="async" draggable="false" style={picture && placeIn(picture.image)} />
                {#if picture?.mark}<span class="mark" style={placeIn(picture.mark)}></span>{/if}
              {:else}<span class="glyph"><Icon of={glyphOf(r.object)} /></span>{/if}
              {#if selecting && !held}<span class="check" class:on></span>{/if}
            </span>
            <span class="words">
              <span class="text" class:blank={!r.text}>{r.text || "No text yet"}</span>
              {#if r.place || r.tags.length > 0 || held}
                <span class="more">{#if held}<strong>Needs review</strong>{/if}{#if r.place}<span>{r.place}</span>{/if}{#each r.tags as t}<span>#{t}</span>{/each}</span>
              {/if}
            </span>
            <span class="item">{r.object.label}</span>
            {#if readings.length > 0}{@render kindOf(r.reading)}{/if}
          </button>
        </li>
      {/each}
    </ul>
  {/if}

  <!-- At the foot, so that a line that comes does not move the row or the button under the pointer. -->
  <div class="foot">
    {#if status}<div class="status" role="status">{@render status()}</div>{/if}
    {#if selecting}
      <div class="tray" role="group" aria-label="Selected notes">
        <span class="count" role="status">{chosen.length} selected</span>
        {#if chosen.length < free.length}<button type="button" class="act quiet" onclick={() => (picked = { selection: new Set(free), anchor: null })}>Select all {free.length}</button>{/if}
        {#if chosen.length > 0}
          {#if readings.length > 0}<Menu label="Move to a reading" from="left" class="act" acts={moves}>Move to…</Menu>{/if}
          <input class="tag" aria-label="Add a tag to the selected notes" placeholder="Add a tag" autocomplete="off" onchange={tag}
            onkeydown={(e) => { if (e.key === "Escape" && e.currentTarget.value) { e.preventDefault(); e.stopPropagation(); e.currentTarget.value = ""; } }} />
          <button type="button" class="act remove" onclick={remove}>Delete</button>
        {/if}
        <button type="button" class="act done" onclick={() => select(false)}>Done</button>
      </div>
    {/if}
  </div>
</main>

<style>
  .page { --row: 5.5rem; flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--surface-canvas); color: var(--ink-canvas-primary); }
  .tools { flex: none; display: flex; align-items: center; gap: var(--space-3); padding: var(--space-2) var(--space-6); border-bottom: 1px solid var(--border-canvas); }
  .choices { min-width: 0; }
  .choices select { min-width: 0; max-width: 14rem; text-overflow: ellipsis; }
  .found { font-family: var(--font-ui); font-size: var(--text-ui-sm); font-variant-numeric: tabular-nums; color: var(--ink-canvas-secondary); white-space: nowrap; }
  .pick, .tray :global(.act) { cursor: pointer; padding: var(--space-2) var(--space-3); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-primary); background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); white-space: nowrap; }
  .pick { margin-left: auto; }
  .pick.on { background: var(--accent-muted); border-color: var(--accent); }
  .close { padding: 0 var(--space-6); color: var(--ink-paper-secondary); }
  .none { max-width: 38rem; margin: 0; padding: var(--space-5) var(--space-6); font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.6; color: var(--ink-canvas-secondary); }
  .none p { margin: 0 0 var(--space-3); }

  .list { flex: 1; min-height: 0; overflow-y: auto; margin: 0; padding: 0; list-style: none; }
  /* All rows have one height, so a row that is not drawn yet takes its true place and the scroll bar tells the truth. */
  li { height: var(--row); box-sizing: border-box; border-bottom: 1px solid var(--border-canvas); content-visibility: auto; contain-intrinsic-size: auto var(--row); }
  .row { width: 100%; height: 100%; box-sizing: border-box; display: grid; grid-template-columns: auto minmax(0, 1fr) minmax(0, 14rem) minmax(0, 12rem); align-items: center; gap: var(--space-5); padding: 0 var(--space-6); cursor: pointer; text-align: left; color: inherit; background: none; border: none; }
  .plain .row { grid-template-columns: auto minmax(0, 1fr) minmax(0, 14rem); }
  .row:hover { background: var(--surface-canvas-raised); }
  .row.on { background: var(--accent-muted); }
  .row:focus-visible { outline-offset: -3px; } /* the row clips what is outside it */
  .row[aria-disabled] { cursor: default; }
  .picture { position: relative; width: 5.75rem; aspect-ratio: 4 / 3; overflow: hidden; border-radius: var(--radius); background: var(--surface-canvas-overlay); display: grid; place-items: center; }
  .picture img { position: absolute; max-width: none; }
  .picture img.whole { inset: 0; width: 100%; height: 100%; object-fit: contain; }
  /* Dark in light, so that it is seen on any picture. */
  .mark { position: absolute; box-sizing: border-box; border: 1.5px solid #fff; outline: 1px solid rgba(0, 0, 0, 0.65); }
  .glyph { font-size: 1.25rem; color: var(--ink-canvas-secondary); }
  .check { position: absolute; top: 4px; left: 4px; width: 1.15rem; height: 1.15rem; border: 2px solid var(--border-canvas-emphasis); border-radius: var(--radius); background: var(--surface-canvas-raised); }
  .check.on { background: var(--accent); border-color: var(--accent); }
  .check.on::after { content: ""; position: absolute; inset: 0; color: var(--ink-on-accent); background: currentColor; mask: var(--icon-check) center / 85% no-repeat; }
  .words { min-width: 0; }
  .text { font-family: var(--font-reading); font-size: var(--text-note); line-height: 1.35; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; }
  .blank { color: var(--ink-canvas-secondary); font-style: italic; }
  .more { display: block; margin-top: 2px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
  .more > :not(:last-child) { margin-right: var(--space-2); }
  .item, .kind { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.35; }
  .item { overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; }
  .kind { min-width: 0; display: flex; align-items: center; gap: var(--space-1); color: var(--ink-canvas-secondary); }
  .name { overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; line-height: 1.25; }
  .kind :global(.note-mark) { width: 18px; height: 19px; }

  .foot { flex: none; position: sticky; bottom: 0; z-index: 20; background: var(--surface-canvas-raised); }
  .status, .tray { padding: var(--space-2) var(--space-6); border-top: 1px solid var(--border-canvas); }
  .tray { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
  .count { min-width: 6rem; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-variant-numeric: tabular-nums; }
  .tray :global(.act.quiet) { background: none; border-color: transparent; color: var(--accent-2); }
  .tray :global(.act.remove) { color: var(--semantic-error); }
  .tray :global(.act.done) { margin-left: auto; background: var(--accent-muted); border-color: var(--accent); font-weight: 600; }
  .tag { width: 9rem; box-sizing: border-box; padding: var(--space-2) var(--space-3); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-primary); background: var(--surface-canvas); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); }

  @media (max-width: 760px) {
    .page { --row: 6.25rem; flex: none; min-height: 100vh; }
    .tools { flex-wrap: wrap; gap: var(--space-2); padding-inline: var(--space-4); }
    .search-field { flex: 1; width: auto; min-width: 0; min-height: 36px; }
    .choices { order: 3; flex: 1 0 100%; flex-wrap: wrap; }
    .choices select { flex: 1 1 6.5rem; min-height: 36px; }
    .found:empty { display: none; }
    .pick { margin: 0; }
    .list { flex: 1 0 auto; overflow: visible; }
    .row, .plain .row { grid-template: "picture words words" 1fr "picture item kind" auto / auto minmax(0, 1fr) auto; gap: 0 var(--space-3); padding: var(--space-2) var(--space-4); align-items: center; }
    .picture { grid-area: picture; }
    .words { grid-area: words; }
    .text { font-size: var(--text-note); line-height: 1.3; }
    .item { grid-area: item; display: block; white-space: nowrap; text-overflow: ellipsis; color: var(--ink-canvas-secondary); }
    .kind { grid-area: kind; max-width: 9rem; }
    .none, .close { padding-inline: var(--space-4); }
    .status, .tray { padding-inline: var(--space-4); }
    .count { min-width: 0; }
  }
  @media (pointer: coarse) {
    .pick, .tray :global(.act), .tag { min-height: 44px; }
  }
</style>
