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
  import { scrimmed, trapFocus, modality } from "./modality.svelte";
  import ZipExportFields from "./ZipExportFields.svelte";
  import { baseNameOf, canExport, exportOpts } from "./zip-export-opts.js";

  let {
    exhibits = [],
    suggestedName = "",
    busy = false,
    onsave,
    oncancel,
  }: {
    exhibits?: { slug: string; title: string }[];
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
  const canSave = $derived(canExport(selected, exhibits));
</script>

<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div class="dialog canvas-dialog" role="dialog" aria-modal="true" aria-label="Save your library" tabindex="-1"
  use:scrimmed={{ onClose: oncancel }} onkeydown={trapFocus}>
  <header>
    <p class="eyebrow">Save</p>
    <h2>Save your library</h2>
    <p class="lede">This browser saves your library as a downloaded <code>.archie.zip</code> file. It holds your photos exactly as you added them, so they can show where they were taken. To send a copy to someone, use “Export…” at the top of the page instead: it leaves that out.</p>
  </header>
  <ZipExportFields {exhibits} bind:name bind:selected
    subsetWarning="This file will hold ONLY the exhibits you pick — opening it later replaces your library with just those. For a partial copy to share, use “Export…” at the top of the page instead.">
    {#snippet actions()}
      <div class="actions">
        <button type="button" class="ghost" onclick={oncancel}>Cancel</button>
        <button type="button" class="primary" disabled={busy || !canSave} onclick={() => onsave(exportOpts(name, selected, exhibits))}>{busy ? "Saving…" : "Save"}</button>
      </div>
    {/snippet}
  </ZipExportFields>
</div>

<style>
  /* Same Soft Static chrome as the Publish surface (scrim + floating warm-paper dialog). */
  .dialog { width: min(30rem, calc(100vw - var(--space-8))); }
  .eyebrow { color: var(--ink-paper-muted); }
  .primary {
    font-family: var(--font-body); font-size: 0.9rem; font-weight: 600;
    letter-spacing: 0.01em;
    padding: var(--space-2) var(--space-5); border-radius: var(--radius-sm); cursor: pointer;
    background: var(--accent); color: var(--ink-on-accent); border: none;
    box-shadow: var(--shadow-signal-glow);
    transition: background 160ms ease, box-shadow 160ms ease;
  }
  .primary:hover { background: var(--accent-hover); }
  .primary:disabled { background: var(--accent-muted); color: var(--ink-paper-muted); box-shadow: none; cursor: default; }
  .ghost {
    font-family: var(--font-body); font-size: 0.9rem; font-weight: 500;
    letter-spacing: 0.01em;
    padding: var(--space-2) var(--space-5); border-radius: var(--radius-sm); cursor: pointer;
    background: var(--surface-paper-card); color: var(--ink-paper-primary); border: 1px solid var(--border-canvas);
    transition: background 160ms ease, border-color 160ms ease;
  }
  .ghost:hover { background: var(--surface-paper-hover); border-color: var(--border-canvas-emphasis); }
</style>
