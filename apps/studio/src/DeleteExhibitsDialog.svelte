<script lang="ts">
/**
 * @surface dialog
 * @constraint single-scrim invariant; Cancel has the first focus, and nothing deletes on the second half of a double click
 */
  // The one question before exhibits are deleted, from a drawer or from a selection. Undo ends with the page, and
  // an exhibit can hold years of notes, so this act asks as well. It says what goes, away from the button that
  // opened it.
  import type { ExhibitMeta } from "./store.js";
  import DialogHead from "./DialogHead.svelte";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";
  import { deletionQuestion } from "./removal.js";

  let { exhibits, all, folder, ondelete, onclose }: {
    exhibits: readonly ExhibitMeta[];
    /** They are all the exhibits that the author has. */
    all: boolean;
    /** The folder that the library saves to by itself, and so the exhibits go from it too. Null: there is none. */
    folder: string | null;
    ondelete: () => void;
    onclose: () => void;
  } = $props();
  const question = $derived(deletionQuestion(exhibits, all, folder));
  /** `detail` counts the clicks on one spot: 2 is the rest of the double click that opened this dialog. */
  const once = (act: () => void) => (e: MouseEvent) => { if (e.detail < 2) act(); };
</script>

<div class="canvas-scrim" role="presentation" onclick={once(() => modality.dismiss())}></div>
<div
  class="dialog canvas-dialog"
  role="alertdialog"
  aria-modal="true"
  aria-labelledby="delete-exhibits-title"
  aria-describedby="delete-exhibits-what"
  tabindex="-1"
  use:scrimmed={{ onClose: onclose }}
  onkeydown={trapFocus}
>
  <DialogHead id="delete-exhibits-title" title={question.title} onclose={once(onclose)} />
  <p class="lede" id="delete-exhibits-what">{question.takes} You can undo this until you close or reload Archie.</p>
  <div class="actions">
    <!-- svelte-ignore a11y_autofocus -->
    <button type="button" class="btn btn-ghost" autofocus onclick={once(onclose)}>Cancel</button>
    <button type="button" class="btn delete" onclick={once(ondelete)}>{question.button}</button>
  </div>
</div>

<style>
  /* The rest of the dialog's look is .canvas-dialog in atmosphere.css. */
  .dialog { width: min(480px, 92vw); }
  .lede { overflow-wrap: anywhere; }
  .delete { background: var(--semantic-error); color: var(--ink-on-accent); }
  .delete:hover { filter: brightness(0.94); }
</style>
