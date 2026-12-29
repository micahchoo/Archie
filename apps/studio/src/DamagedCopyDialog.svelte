<script lang="ts">
/**
 * @surface dialog
 * @constraint single-scrim invariant; Cancel has the first focus; a copy with text can be removed only after its download has started
 */
  // A damaged file that Archie set aside: download it, then remove it here. Vim does the same with a recovered file:
  // it advises to write it under another name first, and leaves the old one for the person to delete
  // (https://vimhelp.org/usr_11.txt.html). Its frame is that of FreeSpaceDialog.
  import { tick } from "svelte";
  import { triggerBlobDownload } from "./binding.js";
  import DialogHead from "./DialogHead.svelte";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";
  import { refreshQuota } from "./storage-quota.svelte.js";
  import { UnreadableLibraryError, removeDamagedCopy, type CopyRemoval, type DamagedCopy, type LibrarySpace } from "./unused-media.js";

  let { copy, space, onclose }: { copy: DamagedCopy; space: LibrarySpace; onclose: () => void } = $props();

  const empty = $derived(copy.bytes.byteLength === 0); // nothing to download
  let downloaded = $state(false);
  let removing = $state(false);
  let problem = $state<string | null>(null);
  let done = $state.raw<Extract<CopyRemoval, { removed: true }> | null>(null);
  let closeButton = $state<HTMLButtonElement | null>(null);
  const notes = $derived(copy.place.includes("pending-notes"));
  const fileName = $derived(notes ? "archie-damaged-notes.json" : "archie-damaged-library.json");

  /** The answer has to come first: it can say that something went wrong. */
  const close = () => { if (!removing) onclose(); };
  /** `detail` counts the clicks on one spot: 2 is the rest of a double click. */
  const once = (act: () => void) => (e: MouseEvent) => { if (e.detail < 2) act(); };

  function download() {
    problem = null;
    try {
      triggerBlobDownload(new Blob([copy.bytes], { type: "application/octet-stream" }), fileName, 60_000);
      downloaded = true;
    } catch (e) {
      console.error("[store] the damaged copy was not downloaded", e);
      problem = "The download did not start. Reload the page, then try again.";
    }
  }
  async function remove() {
    if (removing || !(downloaded || empty)) return;
    removing = true;
    problem = null;
    try {
      const answer = await removeDamagedCopy(copy, space);
      if ("refused" in answer) problem = `Nothing was removed. ${answer.refused}`;
      else done = answer;
    } catch (e) {
      const unreadable = e instanceof UnreadableLibraryError;
      if (!unreadable) console.error("[store] the damaged copy was not removed", e);
      problem = `Nothing was removed. ${unreadable ? "Another part of your library can't be read now, and this copy can help to repair it." : "That did not work. Reload the page, then try again."}`;
    }
    removing = false;
    void refreshQuota();
    if (done) { await tick(); closeButton?.focus(); }
  }
</script>

{#snippet earlier()}{#if copy.earlierLibrary}{" "}Archie also keeps an earlier library because of this copy. It is removed when Archie next starts.{/if}{/snippet}

<div class="canvas-scrim" role="presentation" onclick={once(() => modality.dismiss())}></div>
<div
  class="dialog canvas-dialog"
  role="alertdialog"
  aria-modal="true"
  aria-labelledby="damaged-copy-title"
  aria-describedby="damaged-copy-what"
  aria-busy={removing}
  tabindex="-1"
  use:scrimmed={{ onClose: close }}
  onkeydown={trapFocus}
>
  {#if done}
    <DialogHead id="damaged-copy-title" title={`The ${empty ? "empty" : "damaged"} copy is removed`} />
    <div id="damaged-copy-what">
      <p class="lede">Your library is as it was.{#if !empty}{" "}The file that you downloaded is the only copy now.{/if}</p>
      <p class="lede">{done.more ? "Archie keeps one more damaged copy. Open “About this app” to see it." : "Archie can look for unused media again. Open “About this app” to see what it finds."}</p>
    </div>
    <div class="actions">
      <button type="button" class="btn btn-ghost" bind:this={closeButton} aria-describedby="damaged-copy-what" onclick={onclose}>Close</button>
    </div>
  {:else}
    <DialogHead id="damaged-copy-title" title={`Remove the ${empty ? "empty" : "damaged"} copy?`} onclose={once(close)} />
    <div id="damaged-copy-what">
      {#if empty}
      <p class="lede">Archie once found {notes ? "your list of imported notes that wait for a place on an item" : "the list of your exhibits and items"} empty. It kept a copy of that, and started a new list. A part of your library can have been lost then, for example in a power cut. The copy is empty, so there is nothing to download.</p>
      <p class="lost"><strong>First look at your exhibits. Is a picture or an exhibit missing? Then cancel. After this, pictures and other media that no exhibit shows count as unused, also those of the lost part, and “Free space” can offer to remove them.{@render earlier()}</strong></p>
      {:else}
      <p class="lede">
        {#if notes}Archie once could not read your list of imported notes that wait for a place on an item. It kept that list as a damaged copy, and started a new one.
        {:else}Archie once could not read the list of your exhibits and items. It kept that list as a damaged copy, and started a new one.{/if}
        Archie can't open the copy, but it can still have some of your text in it.
      </p>
      <p class="lede">Download the copy first. Then you can remove it here.</p>
      <p class="lost"><strong>After this, only your download has what is in the copy. Pictures and other media that only this copy names then count as unused, and “Free space” can offer to remove them.{@render earlier()}</strong></p>
      {/if}
      <p class="lede">This removes no exhibit, item or note of the library that you see now.</p>
    </div>
    <p class="said" role="status">{#if downloaded}The download started. Check that “{fileName}” is in your downloads before you remove the copy here.{/if}</p>
    <p class="said" role="alert">{problem ?? ""}</p>
    <div class="actions">
      <!-- svelte-ignore a11y_autofocus -->
      <button type="button" class="btn btn-ghost" autofocus aria-disabled={removing || undefined} onclick={once(close)}>Cancel</button>
      {#if !empty}<button type="button" class="btn btn-ghost" onclick={once(download)}>Download the copy</button>{/if}
      <button type="button" class="btn delete" aria-disabled={removing || !(downloaded || empty) || undefined} onclick={once(() => void remove())}>{removing ? "Removing…" : "Remove the copy"}</button>
    </div>
  {/if}
</div>

<style>
  /* The rest of the dialog's look is .canvas-dialog in atmosphere.css. */
  .dialog { width: min(480px, 92vw); }
  .lost { margin: var(--space-3) 0; padding: var(--space-3); border-inline-start: 3px solid var(--semantic-error); background: var(--surface-canvas-overlay); font-family: var(--font-ui); line-height: 1.5; color: var(--ink-canvas-primary); }
  .said { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.5; color: var(--ink-canvas-primary); }
  .said:not(:empty) { margin-block: var(--space-3); }
  .delete { background: var(--semantic-error); color: var(--ink-on-accent); }
  .delete:hover { filter: brightness(0.94); }
  .btn[aria-disabled] { opacity: 0.6; cursor: default; }
</style>
