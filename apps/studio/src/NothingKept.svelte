<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface {chrome}
 * @composes {standalone — App, above the header of every place}
 * @constraint {there all the time in a browser window that lets Archie store nothing; it cannot be closed, because the work can go at any moment. While something is in no file, the browser asks before the page goes}
 */
  import { typing } from "./typing-draft.svelte.js";

  // Prior art: MDN on `beforeunload` (Usage notes): ask only while there are unsaved changes, for a question at each close is a nuisance.
  let { unsaved }: {
    /** Does the page have something that no file of the person's has? */
    unsaved: () => boolean;
  } = $props();
  // App's own listener was there first, so it has taken the text from the field by now.
  const ask = (e: BeforeUnloadEvent) => { if (typing.words !== null || unsaved()) e.preventDefault(); };
</script>

<svelte:window onbeforeunload={ask} />

<p class="nothing-kept" role="status"><span aria-hidden="true"><Icon of={icon.alert} /></span> This window does not let Archie keep your work. Save your library to a file before you close or reload it. Or open Archie in a normal window, not a private one.</p>

<style>
  /* In view however far the library is scrolled, as SaveProblem. */
  .nothing-kept {
    position: sticky; top: 0; z-index: 30; flex: none; margin: 0; padding: var(--space-2) var(--space-5);
    background: var(--surface-canvas-raised); border-bottom: 1px solid var(--border-canvas-emphasis);
    font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-canvas-primary);
  }
  span { color: var(--semantic-error); }
</style>
