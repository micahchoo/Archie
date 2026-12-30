<!-- The zip-file Save surface (⌘S / the Save button when the library saves as a `.archie.zip`
     download — file binding, or first save on a browser with no folder picker). Every such save is
     a fresh download anyway, so the one extra step buys an explicit name and an explicit contents
     choice; the subset warning is loud because opening a partial save later REPLACES the library
     with just that subset. The automatic safety flushes (recovery, close-time flush) never come
     here — they save the whole library directly. -->
<script lang="ts">
/**
 * @surface scrim
 * @composes dialog
 * @variants {open, busy}
 * @constraint {dialog: single-scrim invariant}
 */
  import { untrack } from "svelte";
  import DialogHead from "./DialogHead.svelte";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";
  import ZipExportFields from "./ZipExportFields.svelte";
  import { backupKeeps } from "./pictures-kept.js";
  import { baseNameOf, canExport, exportOpts, type ExportExhibit } from "./zip-export-opts.js";

  let {
    exhibits = [],
    suggestedName = "",
    busy = false,
    onsave,
    oncancel,
  }: {
    exhibits?: ExportExhibit[];
    /** The bound zip's name, else derived from the library title (the field's starting value). */
    suggestedName?: string;
    busy?: boolean;
    onsave: (opts: { name?: string; slugs?: string[] }) => void;
    oncancel: () => void;
  } = $props();

  // This dialog is made anew for each Save, so the suggestion is only where the name starts.
  let name = $state(untrack(() => baseNameOf(suggestedName)));
  let selected = $state<Record<string, boolean>>({});
  // Every exhibit starts ticked, once. An import can add one while this is open, and must not undo the choices
  // that were made. `pre`, because the boxes must be ticked before they are drawn.
  const offered = new Set<string>();
  $effect.pre(() => {
    for (const { slug } of exhibits) {
      if (offered.has(slug)) continue;
      offered.add(slug);
      untrack(() => { selected[slug] = true; });
    }
  });
  // On the library page, and in a narrow window, the button is a row of a menu.
  const exportPlace = document.querySelector<HTMLElement>('[data-action="export-a-copy"]')?.offsetParent ? "“Export…” at the top of the page" : "“Export…” in the menu at the top of the page";
  const keeps = $derived(backupKeeps(exhibits.filter((e) => selected[e.slug]).flatMap((e) => e.objects ?? [])));
  const canSave = $derived(canExport(selected, exhibits));
</script>

<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div class="dialog canvas-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" aria-describedby="save-zip-what" tabindex="-1"
  use:scrimmed={{ onClose: oncancel }} onkeydown={trapFocus}>
  <DialogHead title="Save your library" onclose={oncancel} />
  <p class="lede" id="save-zip-what">This browser saves your library as a downloaded <code>.archie.zip</code> file.{keeps && ` ${keeps}`} Your files in it can show where they were made and whose camera it was. This file is for you, not for a website. To send a copy to someone or to put one online, use {exportPlace} instead: it leaves that out.</p>
  <ZipExportFields {exhibits} bind:name bind:selected
    subsetWarning={`This file will hold ONLY the exhibits you pick — opening it later replaces your library with just those. For a partial copy to share, use ${exportPlace} instead.`}>
    {#snippet actions()}
      <div class="actions">
        <button type="button" class="btn btn-ghost" onclick={oncancel}>Cancel</button>
        <button type="button" class="btn btn-primary" disabled={busy || !canSave} onclick={() => onsave(exportOpts(name, selected, exhibits))}>{busy ? "Saving…" : "Save"}</button>
      </div>
    {/snippet}
  </ZipExportFields>
</div>

<style>
  .dialog { width: min(30rem, calc(100vw - var(--space-8))); }
</style>
