<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface dialog
 * @composes bulk-rights
 * @constraint single-scrim invariant: opening REPLACES any prior scrimmed surface; no close-confirmation (autosave makes dismissal lossless)
 */
  // Bulk rights edit (collection-import Phase 2, plan §9 / Archie-d2cc): set ONE license + credit across
  // the SELECTED exhibits or media items at once — the field an institutional bulk import needs to stamp
  // uniformly. Only license + credit are bulk-editable; title/description stay with each one (bulk title is
  // nonsense; bulk description would stomp provenance — plan §9), so they are absent here on purpose.
  //
  // A scrimmed surface via the shared modality helper (Archie-5968, CONTEXT.md → Surfaces): same
  // scrim-click/Esc dismissal + focus trap/return as CreateExhibitDialog. NO close-confirmation — a rights
  // edit has an Undo and autosave makes dismissal lossless. The field set + vocabulary MIRROR the single-exhibit RightsEditor (same `LICENSES` source,
  // same "License" + "Attribution / credit" labels) — not a second rights idiom; the only bulk-specific
  // addition is the per-field "Change …" gate.
  //
  // MIXED-STATE POLICY (bulk-rights.ts): each field is gated by an explicit "Change …" checkbox and its
  // input is DISABLED until checked. Unchecked = leave every one's own value untouched (never silently
  // erased); checked-but-blank = a deliberate clear-for-all. A muted line names the current spread across
  // the selection (all agree / mixed / none set) so the curator sees what an apply would overwrite.
  import { LICENSES, licenseLabel, type RightsFields } from "@render/core";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";
  import {
    EMPTY_BULK_RIGHTS_FORM,
    buildBulkRightsPatch,
    bulkRightsFormDirty,
    summarizeLicenses,
    summarizeCredits,
    type BulkRightsForm,
    type RightsSpread,
    type RightsFieldsPatch,
  } from "./bulk-rights.js";

  let {
    selected,
    noun: one,
    onapply,
    onclose,
  }: {
    /** What is selected: “exhibit” or “media item”. */
    noun: string;
    /** The rights of everything that is selected — drives the count + the current-spread hints. */
    selected: RightsFields[];
    /** Emit the built patch (only the gated fields). The host applies it, with an Undo. */
    onapply: (patch: RightsFieldsPatch) => void;
    onclose: () => void;
  } = $props();

  let form = $state<BulkRightsForm>({ ...EMPTY_BULK_RIGHTS_FORM });

  const count = $derived(selected.length);
  const noun = $derived(count === 1 ? one : `${one}s`);
  const dirty = $derived(bulkRightsFormDirty(form));
  const licenseSpread = $derived(summarizeLicenses(selected));
  const creditSpread = $derived(summarizeCredits(selected));

  function spreadHint(spread: RightsSpread, noneLabel: string, format: (value: string) => string): string {
    if (spread.kind === "none") return `Currently: ${noneLabel}`;
    if (spread.kind === "mixed") return "Currently: mixed";
    return `Currently: ${format(spread.value)}`;
  }
  const licenseHint = $derived(spreadHint(licenseSpread, "no license set", (uri) => licenseLabel(uri) ?? uri));
  const creditHint = $derived(spreadHint(creditSpread, "no credit set", (value) => `“${value}”`));

  // LibraryHome can prune the selection to empty while this dialog is open (a card
  // removed elsewhere) — an apply over zero exhibits is a no-op the button must not offer.
  const canApply = $derived(dirty && count > 0);

  function apply() {
    if (!canApply) return;
    onapply(buildBulkRightsPatch(form));
    onclose();
  }
</script>

<!-- Sibling scrim + dialog (CreateExhibitDialog's shape). scrim-click = Esc via modality.dismiss. -->
<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div
  class="dialog canvas-dialog"
  role="dialog"
  aria-modal="true"
  aria-labelledby="bulk-rights-title"
  tabindex="-1"
  use:scrimmed={{ onClose: onclose }}
  onkeydown={trapFocus}
>
  <div class="head">
    <h2 id="bulk-rights-title">Rights — {count} {noun}</h2>
    <button type="button" class="close-x" onclick={onclose} aria-label="Close"><Icon of={icon.close} /></button>
  </div>
  <p class="lede">
    Set the license and credit for the selected {noun} at once. Anything you leave unchecked keeps each
    {one}'s own value.
  </p>

  <div class="field">
    <label class="gate">
      <input type="checkbox" bind:checked={form.changeLicense} />
      Change license
    </label>
    <label class="control">
      <span class="field-head">License</span>
      <select bind:value={form.license} onchange={() => (form.changeLicense = true)} aria-describedby="bulk-license-spread">
        {#each LICENSES as opt (opt.uri)}
          <option value={opt.uri}>{opt.label}</option>
        {/each}
      </select>
    </label>
    <span class="spread" id="bulk-license-spread">{licenseHint}</span>
  </div>

  <div class="field">
    <label class="gate">
      <input type="checkbox" bind:checked={form.changeCredit} />
      Change attribution
    </label>
    <label class="control">
      <span class="field-head">Attribution / credit</span>
      <textarea
        rows="2"
        bind:value={form.credit}
        oninput={() => (form.changeCredit = true)}
        placeholder="Who to credit when these {noun} are shown or shared"
        aria-describedby="bulk-credit-spread bulk-credit-note"
      ></textarea>
    </label>
    <span class="spread" id="bulk-credit-spread">{creditHint}</span>
    <!-- Deliberate divergence from per-exhibit editing (bulk-rights.ts buildBulkRightsPatch): a uniform
         bulk stamp writes the default "Attribution" label, replacing any per-exhibit custom label. -->
    <span class="note" id="bulk-credit-note">Applies one shared credit — replaces any custom attribution labels.</span>
  </div>

  <div class="actions">
    <button type="button" class="btn btn-ghost" onclick={onclose}>Cancel</button>
    <button type="button" class="btn btn-primary" disabled={!canApply} onclick={apply}>Apply to {count} {noun}</button>
  </div>
</div>

<style>
  /* The rest of the dialog's look is .canvas-dialog in atmosphere.css. */
  .dialog {
    width: min(520px, 92vw);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin-bottom: var(--space-5);
  }
  .gate {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    font-family: var(--font-ui);
    font-size: var(--text-ui-sm);
    font-weight: 600;
    color: var(--ink-canvas-primary);
    cursor: pointer;
  }
  .gate input {
    cursor: pointer;
  }
  .control {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  select,
  textarea {
    width: 100%;
    box-sizing: border-box;
    font-family: var(--font-ui);
    font-size: var(--text-note);
    padding: var(--space-2) var(--space-3);
    background: var(--surface-canvas-raised);
    color: var(--ink-canvas-primary);
    border: 1px solid var(--border-control);
    border-radius: var(--radius-sm);
    transition: border-color 160ms ease, box-shadow 160ms ease, opacity 160ms ease;
  }
  select {
    font-family: var(--font-ui);
    cursor: pointer;
  }
  textarea {
    resize: vertical;
    min-height: 2.6rem;
  }
  select:focus,
  textarea:focus {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-muted);
  }
  select:disabled,
  textarea:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .spread {
    font-family: var(--font-mono);
    font-size: var(--text-ui-xs, 0.7rem);
    color: var(--ink-canvas-secondary);
  }

</style>
