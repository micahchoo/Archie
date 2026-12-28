<script lang="ts">
/**
 * @surface canvas
 * @composes HeaderActions, with the host's save state and actions as snippets
 * @variants one per page of the exhibit; one row, on the page of one item, where the height is for the picture
 * @constraint the pages are links to places (ADR-0024), the same four in every exhibit
 */
  // The head of every page of an exhibit: which exhibit this is, and its pages side by side.
  import type { Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import HeaderActions from "./HeaderActions.svelte";
  import { serializePlace } from "./place.js";

  let { page, up, slug, title, eyebrow = "", itemCount, noteCount, sectionCount, onback, children, safety, actions }: {
    /** Null: below them, on one item. */
    page: "items" | "notes" | "narrative" | "about" | null;
    /** On one item: the page that led to it. A phone has room for one way out, so there it is this one. */
    up?: { label: string; go: () => void };
    slug: string;
    title: string;
    /** What visitors see first, in a few words. */
    eyebrow?: string;
    itemCount: number;
    noteCount: number;
    sectionCount: number;
    onback: () => void;
    /** Controls of this page only. */
    children?: Snippet;
    safety?: Snippet | undefined;
    actions?: Snippet | undefined;
  } = $props();

  const pages = $derived([
    { id: "items", label: "Items", count: itemCount, href: serializePlace({ kind: "overview", slug }) },
    { id: "notes", label: "Notes", count: noteCount, href: serializePlace({ kind: "notes", slug }) },
    { id: "narrative", label: "Narrative", count: sectionCount, href: serializePlace({ kind: "narrative", slug }) },
    { id: "about", label: "About", count: 0, href: serializePlace({ kind: "about", slug }) },
  ]);

  const phone = new MediaQuery("(max-width: 600px)", false);
  const back = $derived(up && phone.current ? up : { label: "Exhibits", go: onback });
</script>

{#snippet links()}
  <nav aria-label="Pages of this exhibit">
    {#each pages as p (p.id)}
      <!-- An Undo of a change to the exhibit's facts leads the keyboard to the page that has them. -->
      <a href={p.href} data-own-details={p.id === "about" || undefined} aria-current={p.id === page ? "page" : undefined}>{p.label}{#if p.count > 0}{" "}<span class="count">{p.count}</span>{/if}</a>
    {/each}
  </nav>
{/snippet}

<header class:row={!!up}>
  <button class="back" onclick={back.go}><span aria-hidden="true">←</span> <span class="to">{back.label}</span></button>
  <div class="titles">
    {#if !up}<p class="eyebrow">Exhibit{#if eyebrow}&nbsp;· {eyebrow}{/if}</p>{/if}
    <h1 {title}>{title}</h1>
  </div>
  {#if up && !phone.current}{@render links()}{/if}
  <HeaderActions narrowAt={up ? 1240 : 600}>
    {@render safety?.()}
    {@render children?.()}
    {@render actions?.()}
  </HeaderActions>
  {#if !up}{@render links()}{/if}
</header>

<style>
  /* The title takes the room that the controls leave. When that is less than its basis, the row wraps. */
  header { position: relative; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); padding: var(--space-3) var(--space-6) 0; border-bottom: 1px solid var(--border-canvas); }
  .back { font-family: var(--font-ui); font-size: var(--text-ui-sm); text-transform: uppercase; letter-spacing: 0.14em; cursor: pointer; padding: var(--space-2) var(--space-3); background: var(--surface-canvas-raised); color: var(--ink-canvas-secondary); border: 1px solid var(--border-canvas); border-radius: var(--radius-sm); white-space: nowrap; transition: color 160ms ease, border-color 160ms ease; }
  .back:hover { color: var(--ink-canvas-primary); border-color: var(--border-canvas-emphasis); }
  .titles { flex: 1 1 24rem; min-width: 0; }
  .eyebrow { margin: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  h1 { margin: 2px 0 0; font-family: var(--font-display); font-weight: 400; font-size: 2rem; line-height: 1.1; color: var(--ink-canvas-primary); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
  nav { order: 2; flex: 1 0 100%; display: flex; gap: var(--space-5); }
  nav a { display: inline-flex; align-items: center; gap: var(--space-2); min-height: 40px; font-family: var(--font-ui); font-size: 1rem; text-decoration: none; color: var(--ink-canvas-secondary); border-bottom: 3px solid transparent; transition: color 120ms ease; }
  nav a:hover { color: var(--ink-canvas-primary); }
  nav a[aria-current] { color: var(--ink-canvas-primary); font-weight: 600; border-bottom-color: var(--accent); }
  .count { font-size: var(--text-ui-sm); font-weight: 400; font-variant-numeric: tabular-nums; color: var(--ink-canvas-secondary); }
  .row { flex-wrap: nowrap; gap: var(--space-4); min-height: 48px; padding: 0 var(--space-4); }
  .row .back { padding: var(--space-1) var(--space-2); }
  /* The links stand after the title, not after a space: what the controls do at the right does not move them. */
  .row .titles { flex: 0 100 auto; min-width: 5rem; } /* a long title gives way first, then the words of the save state */
  .row > :global(.actions) { flex: 0 1 auto; flex-wrap: nowrap; min-width: 10rem; margin-left: auto; }
  .row > :global(.actions > .library-actions) { flex: none; flex-wrap: nowrap; }
  .row h1 { margin: 0; font-size: 1.25rem; -webkit-line-clamp: 1; line-clamp: 1; overflow-wrap: normal; }
  .row nav { order: 0; flex: none; gap: var(--space-4); }
  .row nav a { box-sizing: border-box; min-height: 48px; }
  @media (max-width: 1360px) { .row .to { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); } } /* else the actions take a second row */
  /* Here the controls are behind "More" (HeaderActions.svelte), and only work that is not safe takes a row of its own. */
  @media (max-width: 760px) {
    .row { flex-wrap: wrap; }
    .row .titles { flex: 1 1 0; min-width: 0; }
  }
  @media (max-width: 600px) {
    header { gap: 0 var(--space-2); padding: var(--space-1) var(--space-4) 0; }
    .back { min-width: 44px; min-height: 44px; margin-left: calc(-1 * var(--space-3)); font-size: 1.25rem; background: none; border: none; }
    .to { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .titles { flex-basis: 0; }
    .eyebrow { display: none; }
    .row { min-height: 44px; padding-top: 0; }
    h1 { margin: 0; font-size: 1.25rem; -webkit-line-clamp: 1; line-clamp: 1; }
    nav { gap: var(--space-4); }
    nav a { gap: var(--space-1); }
  }
  /* The names stay whole. With very large numbers or large letters they take a second line, and the page never scrolls sideways. */
  @media (max-width: 380px) {
    nav { flex-wrap: wrap; column-gap: var(--space-2); justify-content: space-between; }
    nav a { font-size: 0.875rem; }
    .count { font-size: 0.7rem; }
  }
</style>
