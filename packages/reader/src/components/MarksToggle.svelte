<script lang="ts">
  // The picture without its marks: to look at it alone. The open note keeps its own.
  import type { ReadingSession } from "../reading-session.svelte.js";

  let { session }: { session: ReadingSession } = $props();
</script>

<button type="button" class="text-link hide-toggle" onclick={() => (session.notesHidden = !session.notesHidden)}>{session.notesHidden ? "Show marks" : "Hide marks"}</button>

<style>
  .hide-toggle { flex: none; min-height: 28px; font-family: var(--font-ui); font-size: var(--text-ui-sm); }
</style>
