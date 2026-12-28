<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface {drawer}
 * @composes {RightsEditor via children slot, modality helper}
 * @variants {open, closed}
 * @constraint {scrim-dismiss + Esc + focus trap/return; not a dialog despite aria-modal — presentational distinction per CONTEXT.md}
 */
  // A right-side slide-in panel for transient editing where there's no sidebar to spend — the Library
  // (LibraryHome) and Exhibit (ExhibitOverview) rights surfaces (rights grill Q6, the "header-button →
  // drawer" pattern). Paper-surfaced so it hosts the RightsEditor's paper-toned fields. Scrim-dismiss.
  import type { Snippet } from "svelte";
  // A drawer is a scrimmed surface (CONTEXT.md → Surfaces: drawer-vs-dialog is presentational only), so it
  // takes the SAME modality helper as the dialogs — single-scrim, scrim-click + Esc + focus trap/return.
  import { scrimmed, trapFocus, modality } from "./modality.svelte";
  let { open, title, onclose, children }: { open: boolean; title: string; onclose: () => void; children: Snippet } = $props();
</script>

{#if open}
  <div class="scrim" onclick={() => modality.dismiss()} role="presentation"></div>
  <div class="drawer" role="dialog" aria-label={title} aria-modal="true" tabindex="-1"
    use:scrimmed={{ onClose: onclose }} onkeydown={trapFocus}>
    <header>
      <h2>{title}</h2>
      <button class="x" onclick={onclose} aria-label="Close"><Icon of={icon.close} /></button>
    </header>
    <div class="body">{@render children()}</div>
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; z-index: 40; background: rgba(59, 49, 56, 0.42); }
  .drawer {
    position: fixed; z-index: 41; top: 0; right: 0; height: 100vh; width: min(380px, 92vw);
    display: flex; flex-direction: column;
    background: var(--surface-canvas-raised); color: var(--ink-paper-primary);
    border-radius: var(--radius-lg) 0 0 var(--radius-lg); box-shadow: var(--shadow-lift-mid);
    animation: slide-in 0.22s ease;
  }
  @keyframes slide-in { from { transform: translateX(100%); } to { transform: translateX(0); } }
  .drawer > header {
    display: flex; align-items: center; justify-content: space-between; gap: var(--space-3);
    padding: var(--space-4) var(--space-5); border-bottom: 1px solid var(--border-canvas);
  }
  .drawer > header h2 {
    margin: 0; font-family: var(--font-heading); word-spacing: 0.08em; font-size: 1.25rem; font-weight: 400; color: var(--ink-paper-primary);
  }
  .x {
    border: none; background: transparent; cursor: pointer; font-size: 1.3rem; line-height: 1;
    color: var(--ink-paper-secondary); padding: 0 var(--space-1); border-radius: var(--radius-sm);
    font-family: var(--font-ui); transition: color 0.18s ease;
  }
  .x:hover { color: var(--accent); }
  .body { padding: var(--space-5); overflow-y: auto; }
</style>
