<script lang="ts">
/**
 * @surface {chrome}
 * @composes {ImportNote; App shows it above the header of every place}
 * @constraint {the last copy of these words: it stays, also over a reload, until the person copies or dismisses them}
 */
  // Words that were being typed when Archie closed, and that have no place now: their text was changed since, or their
  // note, section, item or exhibit is gone.
  import ImportNote from "./ImportNote.svelte";
  import { forgetLost, typing } from "./typing-draft.svelte.js";

  const words = $derived(typing.lost.map((d) => d.text.trim()).join("\n\n"));
  let refused = $state(false);
  const copy = () => navigator.clipboard.writeText(words).then(forgetLost, () => { refused = true; }); // the words can still be selected
</script>

<div class="lost" role="status">
  <ImportNote ok={false} act="Copy the words" onopen={() => void copy()} ondismiss={forgetLost}
    message={`${refused ? "Archie could not copy. Select the words and copy them yourself. " : ""}Words you typed before Archie closed could not go back to their place: “${words}”`} />
</div>

<style>
  /* In view however far the library is scrolled. Below the modals (40). */
  .lost { position: sticky; top: 0; z-index: 30; flex: none; max-height: 40vh; overflow: auto; padding: var(--space-1) var(--space-5); background: var(--surface-canvas-raised); border-bottom: 1px solid var(--border-canvas-emphasis); white-space: pre-line; }
</style>
