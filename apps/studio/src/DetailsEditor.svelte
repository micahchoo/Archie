<script lang="ts" module>
  /** Instance counter — keeps two mounted panels' tab/tabpanel ids distinct. */
  let instances = 0;
</script>

<script lang="ts">
/**
 * @surface paper
 * @composes details-form
 * @variants default, in place (a page: no tabs), readonly
 * @constraint paper surface: warm tokens (--surface-paper, --ink-paper-*); title/description/rights/MetadataEditor — the Object level hides title (label is inline-editable in rail)
 */
  // Per-level "details" form: title + description (identity) + the shared RightsEditor (credit/license).
  // The Library and Exhibit drawers + the Object disclosure all render this, so title/description/rights
  // are editable wherever the level is edited (user ask: nothing was editable once set). The OBJECT hides
  // its title here (`showTitle={false}`) because the object's label is already inline-editable in the rail.
  import type { Snippet } from "svelte";
  import { type MetadataEntry, type RightsFields } from "@render/core";
  import { sizeLine, type KeptItem } from "./pictures-kept.js";
  import GivenValue from "./GivenValue.svelte";
  import RightsEditor from "./RightsEditor.svelte";
  import MetadataEditor from "./MetadataEditor.svelte";
  import { levelOf } from "./metadata-rows.js";
  import { undone } from "./undo-line.svelte.js";

  let {
    showTitle = true,
    title = "",
    summary = "",
    rights,
    scope,
    ontitle,
    onsummary,
    onrights,
    onmetadata,
    unlisted = false,
    onunlisted,
    onremove,
    removeWarning = null,
    readonly = false,
    readonlyWhy = "Read-only — take over editing to make changes.",
    inPlace = false,
    file,
    tab = $bindable("details"),
    children,
  }: {
    showTitle?: boolean;
    title?: string;
    summary?: string;
    rights: RightsFields;
    /** Curator noun for this level ("object" / "exhibit" / "library"), used in field copy. */
    scope: string;
    ontitle?: (v: string) => void;
    onsummary: (v: string) => void;
    onrights: (next: RightsFields) => void;
    /** Persist this level's Dublin Core entries (Archie-458e). The entries themselves ride in
     *  `rights.metadata` (they live on RightsFields), but the write-back is its OWN callback on purpose:
     *  the rights setters are KEYED `{ rights, requiredStatement }` patches (Archie-5a9b audit) and
     *  widening them to a whole-RightsFields replace is exactly the clobber that audit forbids. */
    onmetadata: (next: MetadataEntry[]) => void;
    /** Whether this exhibit is hidden from the public gallery (Archie-bdc0, the Exhibit.unlisted lever). */
    unlisted?: boolean;
    /** Toggle the gallery-visibility lever (Archie-bdc0). PRESENCE renders the checkbox — an exhibit-only
     *  control, so only the exhibit-scope mounts wire it; the library/object mounts render exactly as before.
     *  Writes back to the working-store `unlisted` field, which publish projects onto the exhibits.json card. */
    onunlisted?: (next: boolean) => void;
    /** Destructive remove (Archie-3f4c). Absent → no remove button (e.g. library is not removable). */
    onremove?: () => void;
    /** What the removal changes elsewhere. Given: the button asks first and shows this. Otherwise it acts at once,
     *  and the host offers Undo or asks its own question. */
    removeWarning?: string | null;
    /** Read-only (writer lock, UX-CRITIQUE O1/B3): every field goes disabled (one <fieldset disabled>
     *  covers title/description/rights without touching RightsEditor) behind a short reason line —
     *  free-text here was the most work-investing affordance a locked tab still invited. Callers
     *  should also withhold onremove. Default false: other mounts are untouched. */
    readonly?: boolean;
    /** The reason, in one line. `undefined` cannot take the line away, so "" does: the host says it. */
    readonlyWhy?: string | undefined;
    /** On a page of its own there is room for both parts, so neither waits behind a tab. */
    inPlace?: boolean;
    /** The name that the file of an item had on the disk of the author. */
    /** The item, for what is said of its file. */
    file?: KeptItem | undefined;
    /** The open tab. A host that shows one thing after another binds it, so that it stays open. */
    tab?: "details" | "metadata";
    /** A field of this level only, after the others. */
    children?: Snippet;
  } = $props();

  const uid = `de${(instances += 1)}`;
  /** The word that a person reads. "Object" is the name in the code. */
  const noun = $derived(scope === "object" ? "item" : scope);

  // Inline two-step confirm (3f4c): the button morphs in place to a vermillion guard; the SECOND click
  // commits. No window.confirm (off-brand for the study). Blur / leaving the field cancels the arm.
  let confirming = $state(false);
  let dangerEl = $state<HTMLElement>();
  $effect(() => { if (confirming) dangerEl?.scrollIntoView({ block: "nearest" }); }); // the warning moves the button down
  const removeLabel = $derived(scope === "object" ? "Remove from exhibit" : `Delete ${scope}…`);
  function onRemoveClick() {
    if (!confirming && removeWarning) { confirming = true; return; }
    confirming = false;
    onremove?.();
  }

  // Metadata is a TAB, not another stacked block (Archie-458e, the user's binding constraint): the right
  // panel is already spoken for at every level, so a third block would push the rights fields off-screen
  // in a 380px drawer.
  const TABS = [
    { id: "details", label: "Details" },
    { id: "metadata", label: "Metadata" },
  ] as const;
  const entries = $derived(rights.metadata ?? []);
  const metaCount = $derived(entries.length);
  let tabEls = $state<Array<HTMLButtonElement | undefined>>([]);
  // WAI-ARIA tabs: arrows move (and activate) along the strip, Home/End jump to the ends.
  function onTabKeydown(e: KeyboardEvent, i: number) {
    const to =
      e.key === "ArrowRight" ? (i + 1) % TABS.length
      : e.key === "ArrowLeft" ? (i - 1 + TABS.length) % TABS.length
      : e.key === "Home" ? 0
      : e.key === "End" ? TABS.length - 1
      : -1;
    if (to < 0) return;
    e.preventDefault();
    tab = TABS[to]!.id;
    tabEls[to]?.focus();
  }
</script>

{#snippet danger()}
  {#if onremove}
    <div class="danger" bind:this={dangerEl}>
      {#if confirming}<p class="remove-warning" id="{uid}-warning" role="alert">{removeWarning}</p>{/if}
      <button type="button" class="remove" data-one-press class:confirming disabled={readonly} onclick={onRemoveClick} onblur={() => (confirming = false)}
        aria-describedby={confirming ? `${uid}-warning` : undefined}>
        {confirming ? "Remove it anyway" : removeLabel}
      </button>
    </div>
  {/if}
{/snippet}

<div class="details" class:in-place={inPlace}>
  {#if readonly && readonlyWhy}
    <p class="ro-note">{readonlyWhy}</p>
  {/if}
  {#if !inPlace}
  <div class="tabs" role="tablist" aria-label="{noun} details">
    {#each TABS as t, i (t.id)}
      <button
        type="button" role="tab" id="{uid}-tab-{t.id}"
        bind:this={tabEls[i]}
        class:on={tab === t.id}
        aria-selected={tab === t.id}
        aria-controls="{uid}-panel-{t.id}"
        tabindex={tab === t.id ? 0 : -1}
        onclick={() => (tab = t.id)}
        onkeydown={(e) => onTabKeydown(e, i)}
      >{t.label}{#if t.id === "metadata" && metaCount > 0}<span class="tab-count">{metaCount}</span>{/if}</button>
    {/each}
  </div>
  {/if}
  <!-- Both panels stay MOUNTED (hidden, not destroyed): switching tabs mid-edit must not throw away the
       blank rows the metadata editor is holding for you. `hidden` also takes them out of the tab order. -->
  <!-- One <fieldset disabled> covers EVERY form control below (title, description, the whole
       RightsEditor, a remove if present) via native disabled propagation — no per-input wiring,
       no prop threading into RightsEditor. -->
  <div
    class="panel"
    hidden={!inPlace && tab !== "details"}
    role={inPlace ? undefined : "tabpanel"}
    id="{uid}-panel-details"
    aria-labelledby={inPlace ? undefined : `${uid}-tab-details`}
  >
  <fieldset class="fields" disabled={readonly}>
    {#if showTitle}
      <label class="field">
        <span class="field-head">Title</span>
        {#key undone.turn}<input dir="auto" value={title} placeholder="Name this {noun}" oninput={(e) => ontitle?.((e.currentTarget as HTMLInputElement).value)} />{/key}
      </label>
    {/if}
    <GivenValue value={summary} name="Description" head>
    <label class="field">
      <span class="field-head">Description</span>
      {#key undone.turn}<textarea dir="auto" rows="3" value={summary} placeholder="A short description of this {noun}" oninput={(e) => onsummary((e.currentTarget as HTMLTextAreaElement).value)}></textarea>{/key}
    </label>
    </GivenValue>
    <RightsEditor value={rights} scope={noun} onchange={onrights} />
    {#if file && sizeLine(file)}
      <div class="field">
        <span class="field-head">Size</span>
        <span class="file-name">{sizeLine(file)}</span>
      </div>
    {/if}
    {#if file?.fileName}
      <div class="field">
        <span class="field-head">File name</span>
        <span class="file-name" dir="auto">{file.fileName}</span>
        <span class="hint">Not shown to visitors.</span>
      </div>
    {/if}
    {#if onunlisted}
      <!-- Gallery visibility (Archie-bdc0): an exhibit-only lever, so it renders only where a host wires
           onunlisted. Copy leads with what it does for the curator; the mechanic (still reachable by link)
           is the demoted second line. Inside the fieldset, so the writer lock disables it with everything else. -->
      <label class="field visibility" data-one-press>
        <span class="cb-row">
          <input type="checkbox" checked={unlisted} onchange={(e) => onunlisted((e.currentTarget as HTMLInputElement).checked)} />
          <span class="cb-text">Hide this {noun} from the public gallery</span>
        </span>
        <span class="hint">People with the direct link can still open it — it just won’t appear in the gallery, the all-images wall, or the sitemap.</span>
      </label>
    {/if}
    {@render children?.()}
    {#if !inPlace}{@render danger()}{/if}
  </fieldset>
  </div>
  <div
    class="panel"
    hidden={!inPlace && tab !== "metadata"}
    role={inPlace ? "group" : "tabpanel"}
    id="{uid}-panel-metadata"
    aria-labelledby="{uid}-tab-metadata"
  >
    {#if inPlace}<h2 id="{uid}-tab-metadata">Metadata</h2>{/if}
    <fieldset class="fields" disabled={readonly}>
      <MetadataEditor {entries} scope={noun} level={levelOf(scope)} onchange={onmetadata} />
    </fieldset>
  </div>
  {#if inPlace}{@render danger()}{/if}
</div>

<style>
  .details { display: flex; flex-direction: column; gap: var(--space-3); }
  /* The disabled-propagation fieldset is layout-invisible: it takes over .details' column flow (browser
     default fieldset chrome reset), so the form renders identically to the pre-fieldset markup. */
  .fields { display: flex; flex-direction: column; gap: var(--space-3); border: 0; padding: 0; margin: 0; min-width: 0; }
  /* Read-only: the values stay at full strength, because they are there to be read. The fields lose their
     fill, and only the actions dim. */
  .fields:disabled :global(:is(input, textarea, select)) { background: transparent; opacity: 1; }
  .panel { min-width: 0; }
  .panel[hidden] { display: none; }
  .in-place { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 34rem)); align-items: start; gap: var(--space-6) var(--space-12); }
  .in-place > :is(.ro-note, .danger) { grid-column: 1 / -1; }
  .in-place .fields { gap: var(--space-5); }
  .in-place .remove { width: auto; }
  h2 { margin: 0 0 var(--space-3); font-family: var(--font-heading); word-spacing: 0.08em; font-size: 1.25rem; font-weight: 400; line-height: 1.2; }

  /* Tab strip — the CmdK view-switcher idiom (underline, no fill), one level quieter for a drawer. */
  .tabs { display: flex; gap: var(--space-3); border-bottom: 1px solid var(--border-paper); }
  .tabs button {
    background: none; border: none; cursor: pointer; padding: var(--space-1) 0 var(--space-2);
    font-family: var(--font-ui); font-size: var(--text-ui-xs, 0.7rem); color: var(--ink-paper-muted, var(--ink-paper-secondary));
    border-bottom: 2px solid transparent; margin-bottom: -1px;
    transition: color 140ms ease, border-color 140ms ease;
  }
  .tabs button:hover { color: var(--ink-paper-primary); }
  .tabs button.on { color: var(--accent); border-bottom-color: var(--accent); }
  /* How many fields are actually set — the tab carries the same "Set" signal the drawer triggers do. */
  .tab-count { margin-left: var(--space-1); font-size: var(--text-ui-xs); }
  /* Read-only reason (writer lock) — quiet body voice, mirrors the overview's read-only message. */
  .ro-note { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-xs); font-style: italic; color: var(--ink-paper-secondary); }
  .field { display: flex; flex-direction: column; gap: var(--space-1); }
  input, textarea {
    font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-primary);
    background: var(--surface-paper-card); border: 1px solid var(--border-control);
    border-radius: var(--radius-sm); padding: var(--space-2) var(--space-3); width: 100%; box-sizing: border-box;
  }
  textarea { resize: vertical; }

  /* Gallery-visibility lever (Archie-bdc0): a checkbox row + a demoted mechanic line. The checkbox opts out
     of the full-width text-input rule above (it's not a text field) and sits inline with its label. */
  .cb-row { display: flex; flex-direction: row; align-items: flex-start; gap: var(--space-2); }
  .cb-row input[type="checkbox"] {
    width: auto; margin: 2px 0 0; padding: 0; flex: none; accent-color: var(--accent);
  }
  .cb-text { font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-primary); }
  .file-name { font-family: var(--font-ui); font-size: var(--text-ui-sm); overflow-wrap: anywhere; user-select: all; }
  .hint { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-paper-secondary); }

  /* Destructive remove (3f4c): a quiet soft button that warms into a semantic-error fill on the armed second-click guard. */
  .danger { margin-top: var(--space-1); }
  .remove-warning { margin: 0 0 var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.5; color: var(--ink-paper-primary); overflow-wrap: anywhere; }
  .remove {
    font-family: var(--font-ui); font-size: var(--text-ui-sm, 0.8125rem);
    padding: var(--space-2) var(--space-3); cursor: pointer; width: 100%;
    background: var(--surface-paper-card); color: var(--semantic-error);
    border: 1px solid var(--border-paper-emphasis); border-radius: var(--radius-sm);
    transition: background 160ms ease, color 160ms ease;
  }
  .remove:hover { background: var(--semantic-error); color: var(--ink-on-accent); border-color: transparent; }
  .remove.confirming { background: var(--semantic-error); color: var(--ink-on-accent); border-color: transparent; font-weight: 600; }
</style>
