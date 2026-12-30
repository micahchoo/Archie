<script lang="ts">
  // All notes of the exhibit in one list, whatever item they are on: to find one, and to read it on its item. Studio's
  // Notes page has the same row and the same way back.
  import CloseMatches from "@render/svelte/CloseMatches.svelte";
  import { onMount, untrack } from "svelte";
  import { readingLook, type AObject, type Reading } from "@render/core";
  import type { NotesPlace } from "../exhibit-place.js";
  import { foundRows, noteRows, searchRows, type NoteRow } from "../note-page.js";
  import type { NoteTreeData } from "../note-tree.js";
  import { arrive } from "../lib/focus.js";
  import { useReader } from "../reader.svelte.js";
  import NoteMark from "@render/svelte/NoteMark.svelte";
  import NotePicture from "./NotePicture.svelte";

  let { title, data, objects, readings, thumbWidth, place, arriving = false, hrefOf, onkeep, onopen }: {
    /** Of the exhibit. On the screen the bar above has it, and paper has no bar. */
    title: string;
    data: NoteTreeData;
    objects: readonly AObject[];
    readings: Reading[];
    thumbWidth: number;
    /** For a visitor who comes back: the list as they left it. */
    place: NotesPlace | undefined;
    arriving?: boolean;
    hrefOf: (logicalId: string) => string;
    onkeep: (place: NotesPlace) => void;
    onopen: (id: string) => void;
  } = $props();

  const { natural } = useReader();
  const start = untrack(() => place);
  let query = $state(start?.query ?? "");
  let chosen = $state(start?.reading ?? "");
  let scroller: HTMLElement;
  let field = $state<HTMLInputElement>();

  const rows = $derived(noteRows(data, objects));
  const search = $derived(searchRows(rows, query));
  const found = $derived(foundRows(rows, query, chosen, search));
  /** Only what has notes: a choice never leads to an empty list by itself. */
  const kinds = $derived([{ id: "general", name: "General notes" }, ...readings].filter((k) => rows.some((r) => r.reading === k.id)));
  const nameOf = (id: string) => kinds.find((k) => k.id === id)?.name ?? "";
  const filtered = $derived(!!query.trim() || !!chosen);

  export function find(): void { field?.focus(); field?.select(); }
  export function leave(opened?: string): void { onkeep({ query, reading: chosen, top: scroller.scrollTop, ...(opened ? { opened } : {}) }); }

  onMount(() => {
    if (!start) return;
    scroller.scrollTop = start.top; // all rows have one height, so this is the same place
    if (start.opened) scroller.querySelector<HTMLElement>(`[data-note="${CSS.escape(start.opened)}"]`)?.focus({ preventScroll: true });
  });
  /** Another list starts at its top. */
  function fromTop() { scroller.scrollTop = 0; }
  function showAll() { query = chosen = ""; find(); }
  function open(e: MouseEvent, row: NoteRow) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // the browser's own: a new tab or window
    e.preventDefault();
    leave(row.id);
    onopen(row.id);
  }
</script>

<main class="notes-page" bind:this={scroller} use:natural>
  <p class="exhibit" dir="auto">{title}</p>
  <div class="tools">
    <h1 use:arrive={arriving && !start?.opened}>Notes</h1>
    <span class="found" role="status">{filtered ? `${found.length} of ${rows.length}` : rows.length}</span>
    <input type="search" placeholder="Search notes and tags" aria-label="Search notes and tags" autocomplete="off" bind:this={field} bind:value={query} oninput={fromTop} />
    {#if kinds.length > 1}
      <select aria-label="Show notes of" bind:value={chosen} onchange={fromTop}>
        <option value="">All readings</option>
        {#each kinds as k (k.id)}<option value={k.id}>{k.name}</option>{/each}
      </select>
    {/if}
  </div>
  <CloseMatches search={{ close: search.close && found.length > 0 }} {query} texts={rows.map((r) => r.find)} count={(q) => foundRows(rows, q, chosen).length} ontry={(q) => { query = q; fromTop(); }} />
  {#if found.length === 0}
    <p class="none">No notes match. <button type="button" class="text-link" onclick={showAll}>Show all notes</button></p>
  {:else}
    <ul aria-label="Notes of this exhibit">
      {#each found as row (row.id)}
        <li>
          <a class="row" class:plain={kinds.length < 2} href={hrefOf(row.logicalId)} data-note={row.id} onclick={(e) => open(e, row)}>
            <NotePicture {row} width={thumbWidth} />
            <span class="words">
              <span class="text" dir="auto">{row.text || "A note without text"}</span>
              {#if row.time || row.tags.length > 0}<span class="more" dir="auto">{[row.time, ...row.tags.map((t) => `#${t}`)].filter(Boolean).join("  ")}</span>{/if}
            </span>
            <span class="item" dir="auto">{row.object.label}</span>
            {#if kinds.length > 1}<span class="kind"><NoteMark look={readingLook(row.reading, readings)} /><span class="name" dir="auto">{nameOf(row.reading)}</span></span>{/if}
          </a>
        </li>
      {/each}
    </ul>
  {/if}
</main>

<style>
  .notes-page { --row: 5.5rem; height: 100%; overflow-y: auto; box-sizing: border-box; padding: 0 var(--space-6) var(--space-8); background: var(--surface-paper); color: var(--ink-paper-primary); font-family: var(--font-ui); font-size: var(--text-ui-sm); }
  .notes-page > :global(*) { max-width: 72rem; margin-inline: auto; }
  .tools { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); padding: var(--space-3) 0; background: var(--surface-paper); border-bottom: 1px solid var(--border-paper); }
  h1 { margin: 0; font-family: var(--font-heading); word-spacing: 0.08em; font-size: 1.25rem; font-weight: 400; }
  .exhibit { display: none; margin-block: 0; font-family: var(--font-heading); word-spacing: 0.08em; font-size: 1.5rem; }
  .found { min-width: 4.5rem; font-variant-numeric: tabular-nums; color: var(--ink-paper-secondary); }
  input, select { box-sizing: border-box; min-height: 36px; font: inherit; color: var(--ink-paper-primary); background: var(--surface-paper-card); border: 1px solid var(--border-control); border-radius: var(--radius-sm); }
  input { flex: 0 1 22rem; min-width: 0; padding: 0 var(--space-3); }
  select { max-width: 16rem; }
  .none { padding: var(--space-5) 0; font-family: var(--font-ui); font-size: var(--text-note); color: var(--ink-paper-secondary); }

  ul { margin-block: 0; padding: 0; list-style: none; }
  /* One height for all, so that a row that is not drawn yet has its true place. */
  li { height: var(--row); box-sizing: border-box; border-bottom: 1px solid var(--border-paper); content-visibility: auto; contain-intrinsic-size: auto var(--row); }
  .row { box-sizing: border-box; height: 100%; display: grid; grid-template-columns: auto minmax(0, 1fr) minmax(0, 14rem) minmax(0, 12rem); align-items: center; gap: var(--space-5); text-decoration: none; color: inherit; }
  .row.plain { grid-template-columns: auto minmax(0, 1fr) minmax(0, 14rem); }
  .row:hover { background: var(--surface-paper-hover); }
  .row:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; } /* the row clips what is outside it */
  .words, .kind { min-width: 0; }
  .text, .item { overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; }
  .text { font-family: var(--font-reading); font-size: var(--text-note); line-height: 1.35; }
  .more { display: block; margin-top: 2px; overflow: hidden; white-space: pre; text-overflow: ellipsis; color: var(--ink-paper-secondary); }
  .kind { display: flex; align-items: center; gap: var(--space-1); color: var(--ink-paper-secondary); }
  .kind :global(.note-mark) { width: 18px; height: 19px; }
  .name { overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow-wrap: anywhere; line-height: 1.3; }

  /* Below this width the item and the reading, which have a column each, leave the words less than half of the row. */
  @container reader (max-width: 60rem) {
    .notes-page { --row: 6.25rem; padding-inline: var(--space-4); }
    input { flex: 1 1 10rem; }
    .row, .row.plain { grid-template: "picture words words" 1fr "picture item kind" auto / auto minmax(0, 1fr) auto; gap: 0 var(--space-3); padding: var(--space-2) 0; }
    .row > :global(.note-picture) { grid-area: picture; }
    .words { grid-area: words; }
    .text { font-size: var(--text-note); line-height: 1.3; }
    .item { grid-area: item; display: block; white-space: nowrap; text-overflow: ellipsis; color: var(--ink-paper-secondary); }
    .kind { grid-area: kind; max-width: 10rem; }
  }
  /* A phone on its side: the list needs the height. */
  @container reader (max-height: 480px) { .tools { position: static; } }
  /* On paper: the whole list, and no controls. */
  @media print {
    .notes-page { height: auto; overflow: visible; }
    .tools { position: static; }
    .tools > :is(input, select) { display: none; }
    .exhibit { display: block; }
    li { height: auto; content-visibility: visible; break-inside: avoid; }
    .row.row { height: auto; align-items: start; padding-block: var(--space-3); }
    .text, .item, .name { display: block; overflow: visible; white-space: normal; -webkit-line-clamp: none; line-clamp: none; }
    .text { white-space: pre-line; } /* its paragraphs */
    .more { overflow: visible; white-space: pre-wrap; }
  }
</style>
