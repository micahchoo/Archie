<script lang="ts">
/**
 * @surface chrome
 * @composes Menu
 */
  import Menu from "./Menu.svelte";
  let { ontutorial, onshortcuts, onabout }: {
    ontutorial: () => void;
    onshortcuts: () => void;
    onabout: () => void;
  } = $props();
</script>

<Menu label="Help" class="help-btn" acts={[
  { label: "Start the tutorial", run: ontutorial },
  { label: "Keyboard shortcuts", run: onshortcuts, kbd: "?" },
  { label: "About this app", run: onabout },
]}>?</Menu>

<style>
  :global(.help-btn) {
    border-radius: 50%; min-width: 1.9rem; height: 1.9rem; padding: 0; cursor: pointer;
    text-align: center; font: inherit; font-weight: 400; line-height: 1;
    background: var(--surface-canvas-raised); color: var(--ink-paper-secondary);
    border: 1px solid var(--border-canvas, rgba(26, 60, 35, 0.14));
    transition: color 160ms ease, border-color 160ms ease;
  }
  :global(.help-btn:hover) { color: var(--ink-paper-primary); border-color: var(--accent); }
</style>
