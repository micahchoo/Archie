<script lang="ts">
  import Icon from "./Icon.svelte";
  import * as icon from "./icons.js";
  // The one way to say that something is on its way, or that it failed. A block fills the place of what is
  // missing; a strip is one row above what is still there. A failure says what to do and has the button for it.
  let { text, error = false, strip = false, action }: {
    text: string;
    error?: boolean;
    strip?: boolean;
    action?: { label: string; run: () => void };
  } = $props();
</script>

<div class="status" class:error class:strip role={error ? "alert" : "status"}>
  <span class="sign" aria-hidden="true">{#if error}<Icon of={icon.alert} />{/if}</span>
  <p>{text}</p>
  {#if action}<button type="button" class="soft-btn" onclick={action.run}>{action.label}</button>{/if}
</div>

<style>
  .status {
    display: flex; align-items: center; justify-content: center; gap: var(--space-3);
    height: 100%; padding: var(--space-6);
    background: var(--surface-canvas); color: var(--ink-canvas-primary);
    font-family: var(--font-ui); font-size: var(--text-lede); line-height: 1.5;
  }
  .status.error:not(.strip) { flex-direction: column; text-align: center; }
  p { margin: 0; max-width: 34rem; overflow-wrap: anywhere; text-wrap: pretty; }
  .error .sign { color: var(--semantic-error); line-height: 1; }
  .error:not(.strip) .sign { font-size: 1.75rem; }
  .status:not(.error) .sign { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); animation: pulse 1.4s ease-in-out infinite; }
  @keyframes pulse { 0%, 100% { opacity: 0.3; } 50% { opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { .sign { animation: none !important; } }

  .strip {
    height: auto; justify-content: flex-start; padding: var(--space-2) var(--space-5);
    background: var(--surface-canvas-raised); border-bottom: 1px solid var(--border-canvas-emphasis);
    font-size: var(--text-note);
  }
  .strip p { max-width: none; }
  button { flex: none; }
  .strip button { padding: var(--space-1) var(--space-3); }
</style>
