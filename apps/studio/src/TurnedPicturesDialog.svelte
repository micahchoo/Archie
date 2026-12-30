<script lang="ts" module>
  import { quoted } from "./removal.js";
  /** Which pictures the question is about, and what can be wrong. */
  export function turnedQuestion(labels: readonly string[], replaced = false): string {
    const names = labels.map((l) => l || "Untitled"), one = names.length === 1;
    const which = one ? quoted(names) : names.length > 4 ? `${quoted(names.slice(0, 3))} and ${names.length - 3} more` : `${quoted(names.slice(0, -1))} and ${quoted(names.slice(-1))}`;
    const what = !replaced ? (one ? "was turned" : "were turned") : one ? "got another file" : "were turned, or got another file,";
    return `${which} ${what} after ${one ? "it was" : "they were"} added. Notes from a file made before that would stand in the wrong place.`;
  }
</script>

<script lang="ts">
/**
 * @surface dialog
 * @constraint single-scrim invariant; Cancel has the first focus, and nothing is added until the answer
 */
  // A file of notes does not say how the picture stood when it was made (ADR-0033), so the person has to.
  import DialogHead from "./DialogHead.svelte";
  import { modality, scrimmed, trapFocus } from "./modality.svelte";

  let { labels, notes, replaced = false, onanswer }: {
    /** The turned pictures that notes of the file go on. */
    labels: readonly string[];
    /** How many notes go on them. */
    notes: number;
    /** One of them has another file since it came. */
    replaced?: boolean;
    onanswer: (add: boolean) => void;
  } = $props();
  const now = $derived(replaced ? "new" : "turned");
</script>

<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div class="dialog canvas-dialog" role="alertdialog" aria-modal="true" aria-labelledby="turned-title" aria-describedby="turned-what" tabindex="-1"
  use:scrimmed={{ onClose: () => onanswer(false) }} onkeydown={trapFocus}>
  <DialogHead id="turned-title" title={notes === 1 ? `Is this note for the ${now} picture?` : `Are these ${notes} notes for the ${now} ${labels.length === 1 ? "picture" : "pictures"}?`} onclose={() => onanswer(false)} />
  <p id="turned-what">{turnedQuestion(labels, replaced)}</p>
  <div class="actions">
    <!-- svelte-ignore a11y_autofocus -->
    <button type="button" class="btn btn-ghost" autofocus onclick={() => onanswer(false)}>Cancel</button>
    <button type="button" class="btn btn-primary" data-one-press onclick={() => onanswer(true)}>{notes === 1 ? "Add the note" : "Add the notes"}</button>
  </div>
</div>

<style>
  /* The rest of the look is .canvas-dialog in atmosphere.css. */
  .dialog { width: min(480px, 92vw); }
  p { margin: 0; overflow-wrap: anywhere; line-height: 1.5; }
</style>
