<script lang="ts">
  import DialogHead from "./DialogHead.svelte";
/**
 * @surface dialog
 * @composes standalone
 * @variants {open}
 * @constraint {dialog: single-scrim invariant}
 */
  // The tutorial: docs/learn (copied to public/learn) in a frame. It has its own Back and Next; this is the window around it.
  let { onclose }: { onclose: () => void } = $props();
  // Scrimmed surface via the shared helper (Archie-5968): drops the private svelte:window Esc handler —
  // Esc now arrives through App's global keydown → modality.handleEsc, with scrim-click + focus trap/return.
  import { scrimmed, trapFocus, modality } from "./modality.svelte";
  import { isTauri } from "@render/core/is-tauri";
  import { openOrSay } from "./open-outside.js";

  // public/learn is served under the app's base ( /studio/ in build, configured base in dev ).
  const base = (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
  const src = `${base}learn/index.html`;

  // In the desktop app a link that opens a new tab does nothing, so the window opens it for the frame.
  function onload() {
    if (!isTauri()) return;
    frame?.contentDocument?.addEventListener("click", (e) => {
      const link = (e.target as Element).closest?.<HTMLAnchorElement>('a[target="_blank"]');
      if (!link) return;
      e.preventDefault();
      void openOrSay(link.href);
    });
  }

  let frame = $state<HTMLIFrameElement>();
  let panel: HTMLElement;
  // A key pressed in the frame never reaches App's keydown, so deck.js sends Done and Escape here.
  function onmessage(e: MessageEvent) {
    if (e.source === frame?.contentWindow && e.data === "archie-learn:close") onclose();
  }
</script>

<svelte:window {onmessage} />

<div class="scrim" role="presentation" onclick={() => modality.dismiss()}>
  <div class="panel tutorial" bind:this={panel} role="dialog" aria-modal="true" aria-label="Archie tutorial" tabindex="-1"
    use:scrimmed={{ onClose: onclose }} onkeydown={trapFocus} onclick={(e) => e.stopPropagation()}>
    <DialogHead title="Tutorial" {onclose} />
    <iframe bind:this={frame} {onload} class="frame" src={src} title="Archie onboarding tutorial"></iframe>
    <!-- trapFocus cannot see a Tab pressed in the frame. This stop comes after the frame and sends focus around. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <span tabindex="0" onfocus={() => panel.querySelector<HTMLElement>(".close-x")?.focus()}></span>
  </div>
</div>

<style>
  .scrim {
    position: fixed; inset: 0; z-index: 110;
    display: flex; align-items: center; justify-content: center; padding: var(--space-5);
    background: var(--scrim-dim);
  }
  .panel {
    width: min(64rem, 100%); height: min(46rem, 92vh);
    display: flex; flex-direction: column; overflow: hidden;
    background: var(--surface-canvas-raised);
    border-radius: var(--radius-lg); box-shadow: var(--shadow-lift-mid);
  }
  .panel > :global(.head) { flex: none; padding: var(--space-2) var(--space-5); border-bottom: 1px solid var(--border-canvas); }
  .frame { flex: 1 1 auto; width: 100%; border: 0; display: block; }
</style>
