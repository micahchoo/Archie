<script lang="ts">
  // What a link asked for is not here. A row above what is shown instead, over nothing, until the visitor puts it away.
  let { text, ondismiss }: { text: string; ondismiss: () => void } = $props();
</script>

<div class="notice" role="status">
  <span class="seal" aria-hidden="true">⚐</span>
  <span>{text}</span>
  <button type="button" class="text-link" onclick={ondismiss}>Dismiss</button>
</div>

<style>
  .notice {
    flex: none; display: flex; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-4);
    background: var(--surface-paper-card); color: var(--ink-paper-primary); border-left: 3px solid var(--accent-2);
    font-family: var(--font-ui); font-size: var(--text-ui-sm);
  }
  button { flex: none; } /* else it gets narrower than its word, which then stands over the edge */
  .seal { color: var(--accent-2); }
</style>
