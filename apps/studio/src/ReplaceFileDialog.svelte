<script lang="ts" module>
  /** What can be wrong after another file has taken the place of this one. `what`: "picture", or "file" of a recording. */
  export function replaceWords({ marks, late }: ReplaceQuestion, what: "picture" | "file"): { title: string; lines: string[] } {
    const count = (n: number) => (n === 1 ? "1 mark" : `${n} marks`);
    return {
      title: marks > 0 ? "The new one has another shape" : "The new one is shorter",
      lines: [
        ...(marks > 0 ? [`Notes and sections have ${count(marks)} on this ${what === "picture" ? "picture" : "film"}. ${marks === 1 ? "It keeps its" : "They keep their"} share of the width and the height, so ${marks === 1 ? "it" : "they"} may need a correction.`] : []),
        ...(late > 0 ? [`${count(late)} ${late === 1 ? "begins" : "begin"} after the end of the new file. ${late === 1 ? "It stays" : "They stay"} in the list, and you can give ${late === 1 ? "it" : "them"} another time.`] : []),
        `Then you see the item, and Undo brings the old ${what} back.`,
      ],
    };
  }
</script>

<script lang="ts">
/**
 * @surface dialog
 * @constraint single-scrim invariant; Cancel has the first focus, and nothing changes until the answer
 */
  import DialogHead from "./DialogHead.svelte";
  import { modality, scrimmed, trapFocus } from "./modality.svelte";
  import type { ReplaceQuestion } from "./turn-picture.js";

  let { about, what, onanswer }: { about: ReplaceQuestion; what: "picture" | "file"; onanswer: (go: boolean) => void } = $props();
  const words = $derived(replaceWords(about, what));
</script>

<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div class="dialog canvas-dialog" role="alertdialog" aria-modal="true" aria-labelledby="replace-title" aria-describedby="replace-what" tabindex="-1"
  use:scrimmed={{ onClose: () => onanswer(false) }} onkeydown={trapFocus}>
  <DialogHead id="replace-title" title={words.title} onclose={() => onanswer(false)} />
  <div id="replace-what">{#each words.lines as line}<p>{line}</p>{/each}</div>
  <div class="actions">
    <!-- svelte-ignore a11y_autofocus -->
    <button type="button" class="btn btn-ghost" autofocus onclick={() => onanswer(false)}>Cancel</button>
    <button type="button" class="btn btn-primary" data-one-press onclick={() => onanswer(true)}>Replace the {what}</button>
  </div>
</div>

<style>
  /* The rest of the look is .canvas-dialog in atmosphere.css. */
  .dialog { width: min(480px, 92vw); }
  p { margin: 0; overflow-wrap: anywhere; line-height: 1.5; }
  p + p { margin-top: var(--space-2); }
</style>
