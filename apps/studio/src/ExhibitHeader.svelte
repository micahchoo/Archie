<script lang="ts">
/**
 * @surface canvas
 * @composes the host's save state and actions, as snippets
 * @variants one per page of the exhibit
 * @constraint the pages are links to places (ADR-0024); a page that does not exist yet is not listed
 */
  // The head of every page of an exhibit: which exhibit this is, and its pages side by side.
  import type { Snippet } from "svelte";
  import { serializePlace } from "./place.js";

  let { page, slug, title, eyebrow = "", itemCount, sectionCount, onback, children, safety, actions }: {
    page: "items" | "narrative";
    slug: string;
    title: string;
    /** What visitors see first, in a few words. */
    eyebrow?: string;
    itemCount: number;
    sectionCount: number;
    onback: () => void;
    /** Controls of this page only. */
    children?: Snippet;
    safety?: Snippet | undefined;
    actions?: Snippet | undefined;
  } = $props();

  const pages = $derived([
    { id: "items", label: "Items", count: itemCount, href: serializePlace({ kind: "overview", slug }) },
    { id: "narrative", label: "Narrative", count: sectionCount, href: serializePlace({ kind: "narrative", slug }) },
  ]);
</script>

<header>
  <button class="back" onclick={onback}><span aria-hidden="true">←</span> Exhibits</button>
  <div class="titles">
    <p class="eyebrow">Exhibit{#if eyebrow}&nbsp;· {eyebrow}{/if}</p>
    <h1 {title}>{title}</h1>
  </div>
  <div class="hdr-actions">
    {@render safety?.()}
    {@render children?.()}
    {@render actions?.()}
  </div>
  <nav aria-label="Pages of this exhibit">
    {#each pages as p (p.id)}
      <a href={p.href} aria-current={p.id === page ? "page" : undefined}>{p.label}{#if p.count > 0}{" "}<span class="count">{p.count}</span>{/if}</a>
    {/each}
  </nav>
</header>

<style>
  /* The title takes the room that the controls leave. When that is less than its basis, the row wraps. */
  header { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); padding: var(--space-3) var(--space-6) 0; border-bottom: 1px solid var(--border-canvas); }
  .back { font-family: var(--font-ui); font-size: var(--text-ui-sm); text-transform: uppercase; letter-spacing: 0.14em; cursor: pointer; padding: var(--space-2) var(--space-3); background: var(--surface-canvas-raised); color: var(--ink-canvas-secondary); border: 1px solid var(--border-canvas); border-radius: var(--radius-sm); white-space: nowrap; transition: color 160ms ease, border-color 160ms ease; }
  .back:hover { color: var(--ink-canvas-primary); border-color: var(--border-canvas-emphasis); }
  .titles { flex: 1 1 24rem; min-width: 0; }
  .eyebrow { margin: 0; }
  h1 { margin: 2px 0 0; font-family: var(--font-display); font-weight: 400; font-size: 2rem; line-height: 1.1; color: var(--ink-canvas-primary); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
  .hdr-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); }
  nav { flex: 1 0 100%; display: flex; gap: var(--space-5); }
  nav a { display: inline-flex; align-items: center; gap: var(--space-2); min-height: 40px; font-family: var(--font-ui); font-size: 1rem; text-decoration: none; color: var(--ink-canvas-secondary); border-bottom: 3px solid transparent; transition: color 120ms ease; }
  nav a:hover { color: var(--ink-canvas-primary); }
  nav a[aria-current] { color: var(--ink-canvas-primary); font-weight: 600; border-bottom-color: var(--accent); }
  .count { font-size: var(--text-ui-sm); font-weight: 400; font-variant-numeric: tabular-nums; color: var(--ink-canvas-secondary); }
  @media (max-width: 600px) {
    header { padding-inline: var(--space-4); }
    h1 { font-size: 1.5rem; }
  }
</style>
