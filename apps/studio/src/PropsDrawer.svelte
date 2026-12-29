<script lang="ts">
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
  import DialogHead from "./DialogHead.svelte";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";
  let { open, title, onclose, children }: { open: boolean; title: string; onclose: () => void; children: Snippet } = $props();
</script>

{#if open}
  <div class="canvas-scrim" onclick={() => modality.dismiss()} role="presentation"></div>
  <div class="drawer" role="dialog" aria-label={title} aria-modal="true" tabindex="-1"
    use:scrimmed={{ onClose: onclose }} onkeydown={trapFocus}>
    <DialogHead {title} {onclose} />
    <div class="body">{@render children()}</div>
  </div>
{/if}

<style>
  .drawer {
    position: fixed; z-index: 51; top: 0; right: 0; height: 100dvh; width: min(380px, 92vw);
    display: flex; flex-direction: column;
    background: var(--surface-canvas-raised); color: var(--ink-paper-primary);
    border-radius: var(--radius-lg) 0 0 var(--radius-lg); box-shadow: var(--shadow-lift-mid);
    animation: slide-in 0.22s ease;
  }
  @keyframes slide-in { from { transform: translateX(100%); } to { transform: translateX(0); } }
  .drawer > :global(.head) { padding: var(--space-3) var(--space-5); border-bottom: 1px solid var(--border-canvas); }
  .body { padding: var(--space-5); overflow-y: auto; }
</style>
