<script lang="ts">
  // How far in the picture is (Archie-93fd), between the way back and the way nearer. The small map says where.
  // Whoever cannot see the picture hears what a press did, once the movement has ended and not at each step of it.
  import { zoomLabel } from "@render/core";
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";

  let { ratio, map = false, onin, onout }: { ratio: number; map?: boolean; onin: () => void; onout: () => void } = $props();
  // `aria-disabled`, not `disabled`: the button that a press has just turned off keeps the keyboard's place (CanvasStepper).
  const cueId = $props.id();
  const words = $derived(zoomLabel(ratio, map));
  let told = $state("");
  let rest: string | undefined; // how a picture opens is no news
  $effect(() => {
    const now = words, wait = setTimeout(() => {
      if (rest !== undefined && rest !== now) told = now;
      rest = now;
    }, 500);
    return () => clearTimeout(wait);
  });
  const whole = $derived(ratio < 1.05);
</script>

<!-- The number describes both buttons, for who comes to them with the keyboard. -->
<div class="scale">
  <button type="button" aria-label="Zoom out" aria-describedby={cueId} title="Zoom out" aria-disabled={whole} onclick={() => { if (!whole) onout(); }}><Icon of={icon.minus} /></button>
  <span class="scale-cue" class:map id={cueId} aria-hidden="true">{words}</span>
  <button type="button" aria-label="Zoom in" aria-describedby={cueId} title="Zoom in" onclick={onin}><Icon of={icon.plus} /></button>
  <p class="told" role="status">{told}</p>
</div>

<style>
  .scale { display: inline-flex; align-items: center; color: var(--ink-canvas-secondary); }
  /* The widest usual number has its room, so that + stays under the pointer from press to press. */
  .scale-cue { min-width: 5.5em; text-align: center; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .scale-cue.map { min-width: 7.5em; }
  button { display: inline-flex; align-items: center; justify-content: center; min-width: 32px; padding: 0; border: none; border-radius: var(--radius-sm); background: none; color: inherit; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { color: var(--accent-2); }
  button[aria-disabled="true"] { opacity: 0.32; cursor: default; }
  button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 1px; }
  /* On a phone, and at 200 % zoom, the bar has no room for the number. The two ways stay: one finger cannot pinch (WCAG 2.5.1). */
  @container reader (max-width: 767.98px) { .scale-cue { display: none; } .scale button { min-width: 40px; min-height: 32px; } }
</style>
