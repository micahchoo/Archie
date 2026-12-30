<script lang="ts">
/**
 * @surface dialog
 * @constraint single-scrim invariant; the way out has the first focus, and nothing is replaced until the answer
 */
  // A save writes many files. A folder in between opens too, as a mix of old and new, and nobody could see that.
  import DialogHead from "./DialogHead.svelte";
  import { modality, scrimmed, trapFocus } from "./modality.svelte";

  let { name, onanswer }: {
    /** Of the folder. */
    name: string;
    onanswer: (open: boolean) => void;
  } = $props();
</script>

<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div class="dialog canvas-dialog" role="alertdialog" aria-modal="true" aria-labelledby="half-title" aria-describedby="half-what half-do" tabindex="-1"
  use:scrimmed={{ onClose: () => onanswer(false) }} onkeydown={trapFocus}>
  <DialogHead id="half-title" title={`“${name}” may not be complete`} onclose={() => onanswer(false)} />
  <p id="half-what">A save to this folder has not ended, or not all of its files are here yet. Items and notes can be missing or old.</p>
  <p id="half-do">Open Archie on the computer that saved it, and wait until it says “Saved”. If a tool copies the folder to this computer, let it finish. Then open the folder again.</p>
  <div class="actions">
    <button type="button" class="btn btn-ghost" data-one-press onclick={() => onanswer(true)}>Open it as it is</button>
    <!-- svelte-ignore a11y_autofocus -->
    <button type="button" class="btn btn-primary" autofocus onclick={() => onanswer(false)}>Do not open it now</button>
  </div>
</div>

<style>
  /* The rest of the look is .canvas-dialog in atmosphere.css. */
  .dialog { width: min(480px, 92vw); }
  p { margin: 0 0 var(--space-3); overflow-wrap: anywhere; line-height: 1.5; }
</style>
