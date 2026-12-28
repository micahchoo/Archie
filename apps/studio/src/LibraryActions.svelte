<script lang="ts">
/**
 * @surface {chrome}
 * @composes {HelpMenu}
 * @variants {with Preview, without Preview (an example is on screen, or there is nothing to publish)}
 * @constraint {last in the header of the library, the exhibit page and the editor; every button quiet, because each screen has its own filled button}
 */
  // What an author does with the library as a whole, at the same place on every screen.
  // Publish and Export are two verbs on one surface (Q-15): a site that stays updated, or a file to keep.
  import HelpMenu from "./HelpMenu.svelte";

  let { onpreview, onpublish, onexport, ontutorial, onshortcuts, onabout }: {
    /** Absent: a visitor would see nothing of what is on screen, so there is nothing to preview. */
    onpreview: (() => void) | undefined;
    onpublish: () => void;
    onexport: () => void;
    ontutorial: () => void;
    onshortcuts: () => void;
    onabout: () => void;
  } = $props();
</script>

<div class="library-actions">
  {#if onpreview}<button type="button" data-action="preview" onclick={onpreview}>Preview</button>{/if}
  <button type="button" class="publish-signal" onclick={onpublish}>Publish library</button>
  <button type="button" data-action="export-a-copy" onclick={onexport}>Export…</button>
  <HelpMenu {ontutorial} {onshortcuts} {onabout} />
</div>

<style>
  .library-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
  .library-actions > button {
    min-height: 1.9rem; padding: var(--space-1) var(--space-3); cursor: pointer; white-space: nowrap;
    font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.2; letter-spacing: 0.02em;
    background: var(--surface-canvas-raised); color: var(--ink-canvas-primary);
    border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm);
    transition: background 160ms ease;
  }
  .library-actions > button:hover { background: var(--surface-canvas-overlay); }
  @media (max-width: 35rem) { .library-actions > button { padding-inline: var(--space-2); } } /* one row on a phone */
  /* The one that others see the result of. Marked, not filled. */
  .library-actions > button.publish-signal { border-color: var(--accent); color: var(--accent); font-weight: 600; }
</style>
