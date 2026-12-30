<script lang="ts">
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
  // same "Licence" + "Attribution / credit" labels) — not a second rights idiom; the only bulk-specific
  // addition is the per-field "Change …" gate.
  //
  // MIXED-STATE POLICY (bulk-rights.ts): each field is gated by an explicit "Change …" checkbox and its
  // input is DISABLED until checked. Unchecked = leave every one's own value untouched (never silently
  // erased); checked-but-blank = a deliberate clear-for-all. A muted line names the current spread across
  // the selection (all agree / mixed / none set) so the curator sees what an apply would overwrite.
  import { LICENSES, licenseLabel, type RightsFields } from "@render/core";
  import DialogHead from "./DialogHead.svelte";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";
  import {
    EMPTY_BULK_RIGHTS_FORM,
    buildBulkRightsPatch,
    bulkRightsFormDirty,
    summarizeLicenses,
    summarizeCredits,
    countWithout,
    patchWhereNone,
    type BulkRightsForm,
    type RightsSpread,
    type RightsFieldsPatch,
  } from "./bulk-rights.js";
  import { refusedLine } from "./save-queue.svelte.js";

  let {
    selected,
    noun: one,
    items = [],
    onapply,
    onclose,
  }: {
    /** What is selected: “exhibit” or “media item”. */
    noun: string;
    /** The rights of everything that is selected — drives the count + the current-spread hints. */
    selected: RightsFields[];
    /** When exhibits are selected: the rights of all their items, which stay as they are if the person does not ask. */
    items?: readonly RightsFields[];
    /** Emit the built patch (only the gated fields). `alsoItems`: give it also to the items that have none of their own
     *  (patchWhereNone). The host applies it, with an Undo. False: this tab may not write. */
    onapply: (patch: RightsFieldsPatch, alsoItems: boolean) => boolean | void;
    onclose: () => void;
  } = $props();

  let form = $state<BulkRightsForm>({ ...EMPTY_BULK_RIGHTS_FORM });

  let alsoItems = $state(false);
  const without = $derived(countWithout(items));
  const filled = $derived.by(() => { if (!alsoItems) return 0; const patch = buildBulkRightsPatch(form); return items.filter((r) => patchWhereNone(r, patch)).length; });
  const itemsOf = (n: number) => `${n.toLocaleString()} ${n === 1 ? "item" : "items"}`;

  /** Not a license: the list says what an Apply does as long as "Change license" is off. */
  const KEEP = "keep";
  function chooseLicense(v: string) {
    form.changeLicense = v !== KEEP;
    if (form.changeLicense) form.license = v;
  }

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
  const licenseHint = $derived(spreadHint(licenseSpread, "no licence set", (uri) => licenseLabel(uri) ?? uri));
  const creditHint = $derived(spreadHint(creditSpread, "no credit set", (value) => `“${value}”`));

  // LibraryHome can prune the selection to empty while this dialog is open (a card
  // removed elsewhere) — an apply over zero exhibits is a no-op the button must not offer.
  const canApply = $derived(dirty && count > 0);

  let refused = $state("");
  function apply() {
    if (!canApply) return;
    if (onapply(buildBulkRightsPatch(form), filled > 0) === false) refused = refusedLine();
    else onclose();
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
  <DialogHead id="bulk-rights-title" title="Rights — {count} {noun}" {onclose} />
  <p class="lede">
    Set the licence and credit for the selected {noun} at once. Anything you leave unchecked keeps each
    {one}'s own value.
  </p>

  <div class="field">
    <label class="gate">
      <input type="checkbox" bind:checked={form.changeLicense} />
      Change licence
    </label>
    <label class="control">
      <span class="field-head">Licence</span>
      <select bind:value={() => (form.changeLicense ? form.license : KEEP), chooseLicense} aria-describedby="bulk-license-spread">
        <option value={KEEP}>Each {one} keeps its own</option>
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
      <textarea dir="auto"
        rows="2"
        bind:value={form.credit}
        oninput={() => (form.changeCredit = true)}
        placeholder="Who to credit when {count === 1 ? `this ${one} is` : `these ${noun} are`} shown or shared"
        aria-describedby="bulk-credit-spread bulk-credit-note"
      ></textarea>
    </label>
    <span class="spread" id="bulk-credit-spread">{creditHint}</span>
    <!-- Deliberate divergence from per-exhibit editing (bulk-rights.ts buildBulkRightsPatch): a uniform
         bulk stamp writes the default "Attribution" label, replacing any per-exhibit custom label. -->
    <span class="note" id="bulk-credit-note">Applies one shared credit — replaces any custom attribution labels.</span>
  </div>

  {#if items.length > 0}
    <div class="field">
      <p class="items" id="bulk-items">Items keep their own, and visitors do not see the licence or credit of an exhibit on its items.
        Of the {itemsOf(items.length)} here, {without.license.toLocaleString()} {without.license === 1 ? "has" : "have"} no licence and {without.credit.toLocaleString()} {without.credit === 1 ? "has" : "have"} no credit.</p>
      {#if without.license + without.credit > 0}
        <label class="gate"><input type="checkbox" bind:checked={alsoItems} aria-describedby="bulk-items" /> Also give it to the items that have none of their own</label>
      {/if}
    </div>
  {/if}

  <div class="actions">
    {#if refused}<p class="refusal" role="alert">{refused}</p>{/if}
    <button type="button" class="btn btn-ghost" onclick={onclose}>Cancel</button>
    <button type="button" class="btn btn-primary" disabled={!canApply} data-one-press onclick={apply}>Apply to {count} {noun}{filled > 0 ? ` and ${itemsOf(filled)}` : ""}</button>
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
  .items {
    margin: 0;
    font-family: var(--font-ui);
    font-size: var(--text-ui-sm);
    line-height: 1.45;
    color: var(--ink-canvas-primary);
  }
  .gate input {
    cursor: pointer;
  }
  .control {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  /* Off until its box is ticked. */
  select:disabled,
  textarea:disabled {
    opacity: 0.45;
  }
  .spread {
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    color: var(--ink-canvas-secondary);
  }

</style>
