<script lang="ts">
/**
 * @surface dialog
 * @constraint single-scrim invariant; Cancel has the first focus, and nothing is removed on the second half of a double click
 */
  // The one question before unused media are removed for good (DeleteExhibitsDialog is its model). Undo of a deletion
  // needs those files, so it ends here, and the question says so before the answer.
  // An offer with a damaged copy has no media yet: that copy comes first, with a question of its own.
  import { tick } from "svelte";
  import DamagedCopyDialog from "./DamagedCopyDialog.svelte";
  import DialogHead from "./DialogHead.svelte";
  import { isTauri } from "./tauri-fs.js";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";
  import { formatBytes, refreshQuota } from "./storage-quota.svelte.js";
  import { UnreadableLibraryError, removeUnusedMedia, whyKept, type LibrarySpace, type Removal, type UnusedMedia } from "./unused-media.js";

  let { offer, space, onclose }: { offer: UnusedMedia; space: LibrarySpace; onclose: () => void } = $props();

  const inApp = isTauri();
  let removing = $state(false);
  let problem = $state<string | null>(null);
  let done = $state.raw<Extract<Removal, { removed: number }> | null>(null);
  let closeButton = $state<HTMLButtonElement | null>(null);
  const size = $derived(formatBytes(offer.bytes));
  const n = $derived(offer.files.size);

  /** The answer has to come first: it can say that something went wrong. */
  const close = () => { if (!removing) onclose(); };

  async function remove() {
    if (removing) return;
    removing = true;
    problem = null;
    try {
      const answer = await removeUnusedMedia(offer, space);
      if ("refused" in answer) problem = answer.refused;
      else done = answer;
    } catch (e) {
      if (!(e instanceof UnreadableLibraryError)) console.error("[store] the unused media were not removed", e);
      problem = e instanceof UnreadableLibraryError ? e.message : "That did not work. Reload the page, then try again.";
    }
    removing = false;
    void refreshQuota();
    if (done) { await tick(); closeButton?.focus(); }
  }
</script>

{#if offer.damaged}
<DamagedCopyDialog copy={offer.damaged} {space} {onclose} />
{:else}
<div class="canvas-scrim" role="presentation" data-one-press onclick={() => modality.dismiss()}></div>
<div
  class="dialog canvas-dialog"
  role="alertdialog"
  aria-modal="true"
  aria-labelledby="free-space-title"
  aria-describedby="free-space-what"
  aria-busy={removing}
  tabindex="-1"
  use:scrimmed={{ onClose: close }}
  onkeydown={trapFocus}
>
  {#if done}
    <DialogHead id="free-space-title" title={done.removed > 0 ? `Removed ${formatBytes(done.removed)}` : "Nothing was removed"} />
    <div id="free-space-what">
      {#if done.stopped}<p class="lede">Then Archie had to stop. The other unused media are still there. Reload the page, then try again.</p>
      {:else if done.removed > 0}<p class="lede">There is space for new files now.</p>
      {:else}<p class="lede">Your library uses these media now.</p>{/if}
      {#if (done.removed > 0 || done.stopped) && !inApp}<p class="lede">What you deleted or changed before this can't be undone now, except note changes that you made with an item open.</p>{/if}
    </div>
    <div class="actions">
      <button type="button" class="btn btn-ghost" bind:this={closeButton} aria-describedby="free-space-what" onclick={onclose}>Close</button>
    </div>
  {:else}
    <DialogHead id="free-space-title" title={`Remove ${size} of unused media?`} onclose={close} />
    <div id="free-space-what">
      <p class="lede">Nothing in your library uses {n === 1 ? "this file" : `these ${n} files`}. {n === 1 ? "It is" : "They are"} left from items you deleted{inApp ? " before you last opened Archie" : " and from imports that did not finish"}.</p>
      {#if !inApp}<p class="undo-ends"><strong>After this, Undo can't bring back what you deleted in this visit, or take back other changes. Only note changes that you made with an item open can still be undone.</strong></p>{/if}
      {#if whyKept(offer)}<p class="lede">{whyKept(offer)}</p>{/if}
      <p class="lede">{inApp ? "Only Archie’s own copies go. The files that you added them from, and those in a linked folder, are not touched." : "The files on your computer and in a linked folder are not touched."}</p>
    </div>
    <p class="problem" role="alert">{#if problem}Nothing was removed. {problem}{/if}</p>
    <div class="actions">
      <!-- svelte-ignore a11y_autofocus -->
      <button type="button" class="btn btn-ghost" autofocus aria-disabled={removing || undefined} data-one-press onclick={close}>Cancel</button>
      <button type="button" class="btn delete" aria-disabled={removing || undefined} data-one-press onclick={() => void remove()}>{removing ? "Removing…" : `Remove ${size}`}</button>
    </div>
  {/if}
</div>
{/if}

<style>
  /* The rest of the dialog's look is .canvas-dialog in atmosphere.css. */
  .dialog { width: min(480px, 92vw); }
  .undo-ends { margin: var(--space-3) 0; padding: var(--space-3); border-inline-start: 3px solid var(--semantic-error); background: var(--surface-canvas-overlay); font-family: var(--font-ui); line-height: 1.5; color: var(--ink-canvas-primary); }
  .problem { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.5; color: var(--ink-canvas-primary); }
  .problem:not(:empty) { margin-block: var(--space-3); }
  .delete { background: var(--semantic-error); color: var(--ink-on-accent); }
  .delete:hover { filter: brightness(0.94); }
  .btn[aria-disabled] { opacity: 0.6; cursor: default; }
</style>
