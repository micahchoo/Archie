<script lang="ts">
/**
 * @surface {paper}
 * @composes {hosted at Library/Exhibit/Object levels; reads/writes RightsFields}
 * @variants {none — credit + license fields only}
 * @constraint {host-agnostic — fields only, chrome belongs to host; curator voice copy}
 */
  // The shared rights/credit form (CONTEXT "Exhibit / Library rights & metadata"; rights grill Q6).
  // ONE component, rendered at THREE levels (Library / Exhibit / Object) — host-agnostic: it renders
  // only the FIELDS; the host supplies the chrome. Mounted through DetailsEditor (a drawer for Library,
  // Exhibit and Object, plus the inline panel in the object editor). Metadata is edited by DetailsEditor,
  // not here. Copy is CURATOR voice — no "requiredStatement"/"metadata" jargon.
  import GivenValue from "./GivenValue.svelte";
  import { undone } from "./undo-line.svelte.js";
  import { LICENSES, licenseLabel, type RightsFields } from "@render/core";

  let {
    value,
    scope,
    onchange,
  }: {
    /** The level's current rights (credit + license). */
    value: RightsFields;
    /** Curator-facing noun for THIS level, used in the helper copy (e.g. "object", "exhibit", "library"). */
    scope: string;
    /** Emit the next RightsFields whenever a field changes — the host merges it into the meta + persists. */
    onchange: (next: RightsFields) => void;
  } = $props();

  // The credit's displayed VALUE; the label stays "Attribution" by default but PRESERVES a custom label
  // already on the record (e.g. an imported "Source"/"Held by") — custom-label editing is the additive phase.
  const creditValue = $derived(value.requiredStatement?.value ?? "");
  const creditLabel = $derived(value.requiredStatement?.label ?? "Attribution");
  // A licence that came with somebody else's collection is not always in the list. Without its own line the menu is blank.
  // One that is only written in another way (https, a deed page) is the one in the list.
  const listed = $derived(LICENSES.find((l) => l.label === licenseLabel(value.rights)));
  const license = $derived(listed?.uri ?? value.rights ?? "");

  function setCredit(text: string) {
    const next: RightsFields = { ...value };
    if (text.trim() === "") delete next.requiredStatement;
    else next.requiredStatement = { label: creditLabel, value: text };
    onchange(next);
  }
  function setLicense(uri: string) {
    const next: RightsFields = { ...value };
    if (uri === "") delete next.rights;
    else next.rights = uri;
    onchange(next);
  }
</script>

<div class="rights">
  <GivenValue value={creditValue} name="Attribution / credit" head>
  <label class="field">
    <span class="field-head">Attribution / credit</span>
    {#key undone.turn}
    <textarea dir="auto"
      rows="2"
      placeholder="Who to credit when this {scope} is shown or shared"
      value={creditValue}
      oninput={(e) => setCredit((e.currentTarget as HTMLTextAreaElement).value)}
    ></textarea>
    {/key}
  </label>
  </GivenValue>

  <label class="field">
    <span class="field-head">Licence</span>
    <select value={license} onchange={(e) => setLicense((e.currentTarget as HTMLSelectElement).value)}>
      {#each LICENSES as opt (opt.uri)}
        <option value={opt.uri}>{opt.label}</option>
      {/each}
      {#if license && !listed}<option value={license}>{licenseLabel(license)}</option>{/if}
    </select>
  </label>

  <p class="hint">Shown to anyone who views or reuses this {scope}.</p>
</div>

<style>
  .rights { display: flex; flex-direction: column; gap: var(--space-3); }
  .field { display: flex; flex-direction: column; gap: var(--space-1); }
  textarea, select {
    font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-primary);
    background: var(--surface-paper-card); border: 1px solid var(--border-control);
    border-radius: var(--radius-sm); padding: var(--space-2) var(--space-3); width: 100%; box-sizing: border-box;
  }
  textarea { resize: vertical; min-height: 2.4rem; }
  select { font-family: var(--font-ui); cursor: pointer; }
  .hint {
    margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.6;
    color: var(--ink-paper-muted, var(--ink-paper-secondary));
  }
</style>
