<script lang="ts">
  // What the visitor looks for is not here. A row above what is shown instead, over nothing. It stays until the visitor puts
  // it away, or, with a link to where it can be put right, until that is done. Or something takes a while, with the way to
  // go on without it.
  let { text, link, action, ondismiss }: { text: string; link?: { label: string; href: string }; action?: { label: string; run: () => void }; ondismiss?: () => void } = $props();
</script>

<div class="notice" role="status">
  <span class="seal" aria-hidden="true">⚐</span>
  <span>{text}</span>
  {#if link}<a class="text-link" href={link.href}>{link.label}</a>{/if}
  {#if action}<button type="button" class="text-link" onclick={action.run}>{action.label}</button>{/if}
  {#if ondismiss}<button type="button" class="text-link" onclick={ondismiss}>Dismiss</button>{/if}
</div>

<style>
  .notice {
    flex: none; display: flex; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-4);
    background: var(--surface-paper-card); color: var(--ink-paper-primary); border-left: 3px solid var(--accent-2);
    font-family: var(--font-ui); font-size: var(--text-ui-sm);
  }
  button, a { flex: none; } /* else it gets narrower than its word, which then stands over the edge */
  .seal { color: var(--accent-2); }
  @media print { .notice { display: none; } }
</style>
