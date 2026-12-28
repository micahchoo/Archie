<script lang="ts">
  // What a publish is doing, and how far it is. One look for the desktop deploy, the token form and the
  // folder, so a person learns it once. The bar shows only where the end is known: a bar at zero would claim
  // a measurement that Archie does not have (ExhibitOverview's import banner has the same rule).
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import type { PublishStep } from "./publish-machine.svelte.js";
  import Spinner from "./Spinner.svelte";
  import { isTauri } from "./tauri-fs.js";

  let { steps, back }: { steps: PublishStep[]; /** The button that leads back here once this box is closed. */ back?: string } = $props();
  const now = $derived(steps.find((s) => s.status === "active"));
</script>

<!-- Only the name of the step is announced. The count would interrupt a screen reader hundreds of times; the
     progress bar holds it for anyone who asks. -->
<p class="sr-only" role="status">{now?.label}</p>
<ul class="checklist">
  {#each steps as step}
    <li class={step.status}>
      <span class="tick" aria-hidden="true">{#if step.status === "active"}<Spinner size={13} />{:else}<Icon of={step.status === "done" ? icon.check : icon.circle} />{/if}</span>
      <span class="step">
        <span class="line">
          <span>{step.label}</span>
          {#if step.count}<span class="count">{step.count.done.toLocaleString()} of {step.count.total.toLocaleString()} {step.count.of}</span>{/if}
        </span>
        {#if step.count}
          <progress value={step.count.done} max={step.count.total} aria-label={step.label}></progress>
          {#if step.count.note}<span class="count">{step.count.note}</span>{/if}
        {/if}
      </span>
    </li>
  {/each}
</ul>
<p class="keep">Keep {isTauri() ? "Archie" : "this tab"} open until this is done.{#if back}{" "}You can close this box and go on working: <strong>{back}</strong> brings you back here.{/if}</p>

<style>
  .checklist { list-style: none; margin: 0 0 var(--space-4); padding: 0; display: flex; flex-direction: column; gap: var(--space-3); }
  li { display: flex; gap: var(--space-2); font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.4; color: var(--ink-paper-muted); }
  .active { color: var(--ink-paper-primary); }
  .tick { flex: none; width: 1rem; text-align: center; }
  .done .tick { color: var(--semantic-success); }
  .step { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--space-1); }
  .line { display: flex; flex-wrap: wrap; justify-content: space-between; column-gap: var(--space-3); }
  .count { font-size: var(--text-ui-sm); font-variant-numeric: tabular-nums; color: var(--ink-paper-secondary); }
  progress { appearance: none; display: block; width: 100%; height: 4px; border: none; border-radius: var(--radius-sm); background: var(--accent-muted); color: var(--accent); }
  progress::-webkit-progress-bar { background: var(--accent-muted); border-radius: var(--radius-sm); }
  progress::-webkit-progress-value { background: var(--accent); border-radius: var(--radius-sm); transition: width 200ms ease; }
  progress::-moz-progress-bar { background: var(--accent); border-radius: var(--radius-sm); }
  .keep { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.6; color: var(--ink-paper-secondary); }
  @media (prefers-reduced-motion: reduce) { progress::-webkit-progress-value { transition: none; } }
</style>
