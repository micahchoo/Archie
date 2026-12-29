<!--
 * @surface dialog
 * @constraint while the picture is drawn nothing else can be touched: a box that is drawn meanwhile would be on the old one
-->
<script lang="ts">
  // “About this image”: turn it by a quarter. The notes turn with it (turn-picture.ts).
  import type { Quarter } from "@render/core";
  import { outlineIsBegun } from "@render/mount";
  import { tick } from "svelte";
  import { scrimmed } from "./modality.svelte.js";
  import { undone } from "./undo-line.svelte.js";

  let { mayWrite, onturn }: {
    mayWrite: () => boolean;
    /** Null when it is turned, or why it is not. */
    onturn: (quarter: Quarter) => Promise<string | null>;
  } = $props();

  let turning = $state(false);
  let problem = $state<string | null>(null);
  // The Undo of a turn goes with its line, and the focus with it. It comes here, where the author can turn on.
  let right: HTMLButtonElement, turned = false;
  $effect(() => {
    void undone.turn;
    if (!turned) return;
    turned = false;
    void tick().then(() => { if (document.activeElement === document.body) right?.focus(); });
  });
  async function turn(quarter: Quarter) {
    if (turning || !mayWrite()) return;
    if (outlineIsBegun()) {
      problem = "You are drawing an outline, and a turn would drop it. Finish it at its first corner, or put the Outline tool away. Then turn the picture.";
      return;
    }
    turning = true;
    problem = null;
    try {
      problem = await onturn(quarter);
      turned = problem === null;
    } catch (e) {
      console.error("[turn] it failed", e);
      problem = "That did not work. Reload the page, then try again.";
    }
    turning = false;
  }
</script>

<div class="turn">
  <button type="button" class="soft-btn" onclick={() => turn(-1)}>Turn left</button>
  <button type="button" class="soft-btn" bind:this={right} onclick={() => turn(1)}>Turn right</button>
</div>
<p class="problem" role="alert">{problem ?? ""}</p>
{#if turning}
  <div class="canvas-scrim late" role="presentation"></div>
  <div class="dialog canvas-dialog late" role="dialog" aria-modal="true" aria-label="Turning the picture" tabindex="-1" use:scrimmed={{ onClose: () => {} }}
    onkeydown={(e) => { if (e.key === "Tab") e.preventDefault(); }}><p role="status">Turning the picture…</p></div>
{/if}

<style>
  .turn { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-bottom: var(--space-4); }
  .problem { margin: 0; font-size: var(--text-note); line-height: 1.5; color: var(--ink-canvas-primary); overflow-wrap: anywhere; }
  .problem:not(:empty) { margin-bottom: var(--space-4); }
  .dialog { width: auto; }
  .dialog p { margin: 0; }
  /* It covers the page at once, and is seen only when the work takes long. */
  .late { animation: come 1ms linear 250ms backwards; }
  @keyframes come { from { opacity: 0; } }
</style>
