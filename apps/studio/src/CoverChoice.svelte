<script lang="ts">
/**
 * @surface {paper}
 * @composed-by {ItemPanel, ItemDetails}
 * @variants {can be the cover, is the cover, nothing}
 */
  import { USE_AS_COVER, coverChoice } from "./cover-choice.js";
  import type { ExhibitMeta } from "./store.js";

  let { exhibit, id, oncover }: {
    exhibit: ExhibitMeta | null | undefined;
    id: string;
    /** Not given: it cannot be changed here. */
    oncover: ((id: string) => void) | undefined;
  } = $props();

  const choice = $derived(coverChoice(exhibit, id));
</script>

<!-- One button for both, so that the keyboard stays on it. `disabled` would drop the focus. -->
{#if choice === "is" || (choice && oncover)}
  <button type="button" class="soft-btn" data-cover data-one-press aria-disabled={choice === "is" || !oncover || undefined}
    onclick={() => { if (choice === "can be") oncover?.(id); }}
    title={choice === "is" ? "Your library and your visitors see this picture for the exhibit" : "Show this picture for the exhibit, in your library and to your visitors"}>{choice === "is" ? "This is the cover" : USE_AS_COVER}</button>
{/if}

<style>
  button { align-self: flex-start; margin-bottom: var(--space-4); }
  button[aria-disabled="true"] { opacity: 0.7; cursor: default; }
</style>
