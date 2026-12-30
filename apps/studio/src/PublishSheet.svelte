<script lang="ts">
  // THE HOME CARD (Q-15) — what an author sees on every publish after the first.
  //
  // The destination was decided once, in SetupFlow, and remembered (`deploy/remembered.ts`). So this
  // screen does not ask anything: it states where the library lives and what the press does, and it offers one
  // primary action. That is the ≤2-press publish the redesign exists for — open, press Publish changes. A person who
  // is signed in is not asked a second time.
  //
  // Changing the home is deliberately a quiet link rather than a control: it is rare.
  import DialogHead from "./DialogHead.svelte";
  import type { Snippet } from "svelte";
  import type { RememberedHome } from "./deploy/remembered.js";

  let {
    home,
    login = "",
    onsignout,
    before,
    step,
    onpublish,
    onviewsite,
    onchangehome,
    onpreview,
    onback,
    onclose,
  }: {
    /** Where this library lives. Never null here — the surface routes to SetupFlow when there is no
     *  home, so this component never has to render an "unknown destination" state. */
    home: RememberedHome;
    /** The GitHub account that is signed in; "" when none is. */
    login?: string;
    onsignout?: () => void;
    /** What the press does (BeforePublish). */
    before: Snippet;
    /** What the person still has to do on GitHub before the site is there. */
    step?: Snippet | undefined;
    onpublish: () => void;
    /** Absent ⇒ no address to visit. */
    onviewsite?: () => void;
    onchangehome: () => void;
    onpreview?: () => void;
    /** To the other ways: give the library to somebody, or keep a copy. */
    onback: () => void;
    onclose: () => void;
  } = $props();

  /** "2 days ago". Absent `publishedAt` renders NOTHING rather than "never": every record written
   *  before Q-15 lacks the field, and an author who has published a dozen times should not be told
   *  they never have. */
  const lastPublished = $derived.by(() => {
    if (typeof home.publishedAt !== "number") return "";
    const ms = Date.now() - home.publishedAt;
    if (ms < 0) return ""; // a clock that moved backwards — say nothing rather than "in 3 hours"
    const mins = Math.floor(ms / 60_000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
    const days = Math.floor(hours / 24);
    if (days < 31) return `${days} day${days === 1 ? "" : "s"} ago`;
    const months = Math.floor(days / 30);
    return `${months} month${months === 1 ? "" : "s"} ago`;
  });
</script>

<DialogHead title="Publish your changes" {onback} {onclose} />

<div class="home">
  {#if step}<p class="h-meta"><strong>One step is left before your site is there.</strong> {@render step()}</p>{/if}
  <p class="h-label">{step ? "Your library will live at" : "Your library lives at"}</p>
  <p class="h-url" data-home-url={home.url}>{home.url}</p>
  <p class="h-meta">
    {#if lastPublished}<span data-last-published>Last published {lastPublished}</span>{/if}
  </p>
</div>

{@render before()}

<div class="extras">
  {#if onviewsite}
    <button type="button" class="x-link" data-action="view-site" onclick={onviewsite}>View site</button>
  {/if}
  <button type="button" class="x-link" data-action="change-home" onclick={onchangehome}>Change where this publishes…</button>
  {#if onpreview}<button type="button" class="x-link" onclick={onpreview}>Preview as reader</button>{/if}
  {#if login}<p class="h-meta">Signed in to GitHub as @{login}. <button type="button" class="x-link" onclick={onsignout}>Sign out</button></p>{/if}
</div>

<div class="actions">
  <button class="btn btn-primary" data-action="publish-changes" data-one-press onclick={onpublish}>Publish changes</button>
</div>

<style>
  .home { margin-bottom: var(--space-3); padding: var(--space-4); background: var(--surface-paper-card); border: 1px solid var(--border-paper); border-radius: var(--radius-md); box-shadow: var(--shadow-lift-low); }
  .h-label { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 600; color: var(--ink-paper-muted); margin: 0 0 var(--space-1); }
  .h-url { font-family: var(--font-mono); font-size: var(--text-note); color: var(--ink-paper-primary); margin: 0 0 var(--space-2); word-break: break-all; }
  .h-meta { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.5; color: var(--ink-paper-secondary); }
  .extras { margin-top: var(--space-4); display: flex; flex-direction: column; gap: var(--space-1); align-items: flex-start; }
  .x-link { font-family: var(--font-ui); font-size: var(--text-ui-sm); text-align: left; cursor: pointer; padding: var(--space-1) 0; background: transparent; border: 0; color: var(--ink-paper-secondary); text-decoration: underline; text-underline-offset: 3px; }
  .x-link:hover { color: var(--ink-paper-primary); }
</style>
