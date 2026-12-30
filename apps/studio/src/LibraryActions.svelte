<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface {chrome}
 * @composes {Menu}
 * @variants {with Preview, without Preview (an example is on screen, or there is nothing to publish); on the library page, with its menu}
 * @constraint {last in the header of the library, the exhibit page and the editor; every button quiet, because each screen has its own filled button}
 */
  // What an author does with the library as a whole, at the same place on every screen.
  // Publish and Export are two verbs on one surface (Q-15): a site that stays updated, or a file to keep.
  import { MediaQuery } from "svelte/reactivity";
  import { inHeaderMenu } from "./HeaderActions.svelte";
  import Menu, { type MenuAct } from "./Menu.svelte";
  import { GUIDE, openOrSay } from "./open-outside.js";

  let { library, onpreview, onpublish, onexport, ontutorial, onshortcuts, onabout }: {
    /** The other acts on the whole library, which only its own page has. Export then goes with them, into one menu. */
    library?: readonly MenuAct[] | undefined;
    /** Absent: a visitor would see nothing of what is on screen, so there is nothing to preview. */
    onpreview: (() => void) | undefined;
    /** Absent: the library has no exhibit of its own yet. Export says why, to who asks. */
    onpublish: (() => void) | undefined;
    onexport: () => void;
    ontutorial: () => void;
    onshortcuts: () => void;
    onabout: () => void;
  } = $props();

  const touch = new MediaQuery("(pointer: coarse)", false);
  const help = $derived<readonly MenuAct[]>([
    { label: "Start the tutorial", run: ontutorial },
    { label: "Read the guide", run: () => void openOrSay(GUIDE) },
    ...(touch.current ? [] : [{ label: "Keyboard shortcuts", run: onshortcuts, kbd: "?" }]),
    { label: "About this app", run: onabout },
  ]);
  const folded = inHeaderMenu(); // a menu in a menu is one press too many
</script>

{#snippet rows(acts: readonly MenuAct[])}
  {#each acts as act (act.label)}<button type="button" disabled={act.disabled} onclick={act.run}>{act.label}</button>{/each}
{/snippet}

<div class="library-actions">
  {#if onpreview}<button type="button" data-action="preview" onclick={onpreview}>Preview</button>{/if}
  {#if onpublish}<button type="button" class="publish-signal" onclick={onpublish}>Publish library</button>{/if}
  {#if folded() || !library}<button type="button" data-action="export-a-copy" onclick={onexport}>Export…</button>{/if}
  {#if folded()}
    {@render rows(library ?? [])}
    <hr />
    {@render rows(help)}
  {:else}
    {#if library}<Menu label="Library" class="library-menu" acts={[{ label: "Export…", run: onexport }, ...library]} data-own-details>Library <Icon of={icon.chevronDown} /></Menu>{/if}
    <Menu label="Help" class="help-btn" acts={help}>?</Menu>
  {/if}
</div>

<style>
  .library-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
  .library-actions > button, .library-actions :global(.library-menu) {
    min-height: 1.9rem; padding: var(--space-1) var(--space-3); cursor: pointer; white-space: nowrap;
    font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.2;
    background: var(--surface-canvas-raised); color: var(--ink-canvas-primary);
    border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm);
    transition: background 160ms ease;
  }
  .library-actions > button:hover:not(:disabled), .library-actions :global(.library-menu:hover) { background: var(--surface-canvas-overlay); }
  hr { width: 100%; margin: var(--space-1) 0; border: 0; border-top: 1px solid var(--border-canvas); }
  .library-actions :global(.help-btn) {
    border-radius: 50%; min-width: 1.9rem; height: 1.9rem; padding: 0; cursor: pointer; line-height: 1;
    background: var(--surface-canvas-raised); color: var(--ink-canvas-secondary); border: 1px solid var(--border-canvas-emphasis);
    transition: background 160ms ease;
  }
  .library-actions :global(.help-btn:hover) { background: var(--surface-canvas-overlay); }
  /* The one that others see the result of. Marked, not filled. */
  .library-actions > button.publish-signal { border-color: var(--accent); color: var(--accent); font-weight: 600; }
</style>
