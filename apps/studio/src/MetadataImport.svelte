<script lang="ts">
/**
 * @surface dialog
 * @composes metadata-import, ColumnMapper
 * @variants closed, no list, mapping, preview
 * @constraint single-scrim invariant: opening REPLACES any prior scrimmed surface; no close-confirmation (nothing is written until Import)
 */
  // Bulk metadata import (Archie-3754) — the door for an institution that arrives with its catalogue in a
  // spreadsheet. All the logic is in metadata-import.ts (pure, unit-tested); this file is chrome and a
  // preview, and it writes nothing: `onapply` hands the host a list of already-computed keyed patches.
  // The mapping STEP itself (header × first-row-sample × target dropdown) is the shared
  // ColumnMapper.svelte (Archie-96e6) — the same step the annotation CSV mapper presents when a sheet
  // doesn't speak csv-import's dialect; only the dropdown vocabulary differs.
  //
  // WHY A COLUMN-MAPPING STEP, when csv-import.ts's annotation dialect is deliberately zero-config for
  // conforming sheets: an annotation sheet is authored TO Archie's spec, a catalogue export is not. The
  // reasoning is recorded in the ticket and in metadata-import.ts's header so it is not re-litigated here.
  //
  // Both doors from the ticket's "BOTH DOORS SHIP IN V1" live in this one surface: the author's own list, pasted
  // or from a file (table-source.ts) and the starter spreadsheet (fill in Archie's own shape, which carries the item ids
  // so a re-import matches with no mapping at all).
  //
  // The dialog is a scrimmed surface via the shared modality helper (Archie-5968) — the same
  // scrim-click/Esc dismissal, focus trap and focus return as BulkRightsDialog, whose field/actions dress
  // this reuses rather than inventing a second dialog idiom.
  import { tick } from "svelte";
  import DialogHead from "./DialogHead.svelte";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";
  import {
    METADATA_TEMPLATE_COLUMNS,
    buildMetadataCsvTemplate,
    dctermsFieldOptions,
    fieldTargetValue,
    parseFieldTargetValue,
    planMetadataImport,
    suggestMapping,
    splitAt,
    suggestMatchColumn,
    tagsWithComma,
    tagSeparatorsIn,
    targetLabel,
    type ImportObject,
    type MatchKey,
    type MetadataImportPlan,
    type PlannedUpdate,
    type TagSeparator,
  } from "./metadata-import.js";
  import { buildLibraryTemplate, listed, planLibraryImport, type ImportExhibit } from "./library-import.js";
  import { NoTableError, tableFromFile, tableFromPaste, type Table } from "./table-source.js";
  import { triggerBlobDownload } from "./binding.js";
  import { setTargetAt, type MapperOption } from "./column-mapper.js";
  import ColumnMapper from "./ColumnMapper.svelte";

  let {
    open,
    exhibit,
    others = [],
    objects = [],
    library,
    onapply,
    onclose,
  }: {
    open: boolean;
    /** The one that is updated. Its title and address also find its rows in a list of the whole archive. */
    exhibit?: { title: string; slug: string };
    /** The other exhibits of the library, to see that a list is about one of them. */
    others?: readonly { title: string; slug: string }[];
    objects?: ImportObject[];
    /** Instead of one exhibit: all own ones, for one list. Each update then has the `slug` of its exhibit. */
    library?: readonly ImportExhibit[];
    /** The planned updates, each carrying a KEYED PARTIAL patch. The host forwards each to
     *  lib.patchObjects — it must NOT reconstruct anything from them
     *  (.claude/rules/metadata-rights-keyed-writebacks.md). */
    onapply: (updates: PlannedUpdate[]) => void;
    onclose: () => void;
  } = $props();

  // --- the list ---
  // App mounts this dialog afresh per open, so a previous list's mapping never carries into the next one.
  let table = $state.raw<Table | null>(null);
  let from = $state(""); // what the list is, for the line that says so
  let readError = $state("");
  let targets = $state<string[]>([]);
  let matchKey = $state<MatchKey>("filename");
  let matchColumn = $state(-1);

  const header = $derived(table?.rows[0] ?? []);

  const MATCH_KEYS: { key: MatchKey; label: string; hint: string }[] = [
    { key: "filename", label: "File name", hint: "Matches the name each file had when you added it." },
    { key: "path", label: "File path or URL", hint: "Matches the whole path or address, so two files with the same name stay apart." },
    { key: "identifier", label: "Identifier already in Archie", hint: "Matches the Identifier a previous import wrote." },
    { key: "archieId", label: "Archie item id", hint: "What the starter spreadsheet puts in its first column." },
  ];
  const matchHint = $derived(MATCH_KEYS.find((k) => k.key === matchKey)?.hint ?? "");

  /** What the field dropdown offers, in render order: "Don't import" flat, then the four native
   *  fields, then the Dublin Core run that doesn't collide with them (dctermsFieldOptions). */
  const MAPPING_OPTIONS: MapperOption[] = [
    { value: "", label: "Don't import" },
    { value: "native:label", label: targetLabel({ kind: "native", field: "label" }), group: "Archie's own fields" },
    { value: "native:summary", label: targetLabel({ kind: "native", field: "summary" }), group: "Archie's own fields" },
    { value: "native:rights", label: targetLabel({ kind: "native", field: "rights" }), group: "Archie's own fields" },
    { value: "native:credit", label: targetLabel({ kind: "native", field: "credit" }), group: "Archie's own fields" },
    ...dctermsFieldOptions().map((p) => ({ value: p.property, label: p.label, group: "Dublin Core" })),
  ];

  // The grid the shared ColumnMapper edits is the dropdown's native string language; the FieldTargets
  // the planner consumes are derived (metadata-import.ts parseFieldTargetValue).
  function setTarget(column: number, v: string) {
    targets = setTargetAt(targets, column, v, header.length);
  }

  let another = $state<HTMLButtonElement>();
  let pasteBox = $state<HTMLTextAreaElement>();
  let reading = 0; // a large file can still be read when the next list is there
  async function take(name: string, read: () => Table | Promise<Table>) {
    const mine = ++reading;
    readError = "";
    let taken: Table;
    try {
      taken = await read();
    } catch (e) {
      if (mine !== reading) return;
      if (!(e instanceof NoTableError)) console.error("The list could not be read", e);
      readError = e instanceof NoTableError ? e.message : "Couldn't read that list. Copy the table and paste it here.";
      return;
    }
    if (mine !== reading) return;
    const head = taken.rows[0]!;
    // Open the step filled in — a guessed mapping the curator corrects beats twenty empty dropdowns.
    targets = suggestMapping(head).map(fieldTargetValue);
    // Archie's own id first: it is exact, and the file names of IIIF items are all "info.json".
    const guessed = [...MATCH_KEYS].sort((a, b) => Number(b.key === "archieId") - Number(a.key === "archieId")).map((k) => ({ key: k.key, column: suggestMatchColumn(head, k.key) })).find((g) => g.column >= 0);
    matchKey = guessed?.key ?? "filename";
    matchColumn = guessed?.column ?? -1;
    chosenSign = undefined;
    commasToo = false;
    allTheSame = false;
    from = name;
    table = taken;
    await tick();
    another?.focus(); // the box that had the focus is gone
  }
  function pickFile(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const f = el.files?.[0];
    el.value = "";
    if (f) void take(`“${f.name}”`, () => tableFromFile(f));
  }
  /** Anywhere in the dialog, because Ctrl+V does not need a box. A copied file is as good as a chosen one. */
  function onPaste(e: ClipboardEvent) {
    const data = e.clipboardData;
    if (table || !data) return;
    e.preventDefault();
    const html = data.getData("text/html"), text = data.getData("text/plain"), file = data.files[0];
    // Excel also gives a picture of the cells, so a file counts only when there is no text.
    if (file && html === "" && text === "") void take(`“${file.name}”`, () => tableFromFile(file));
    else void take("The table that you pasted", () => tableFromPaste(html, text));
  }
  async function useAnother() {
    table = null;
    await tick();
    pasteBox?.focus();
  }

  const fields = $derived(targets.map(parseFieldTargetValue));
  const tagSigns = $derived(table && tagSeparatorsIn(table.rows, fields));
  let chosenSign = $state<Exclude<TagSeparator, ";,">>(); // undefined: the person did not say it
  const sign = $derived(tagSigns ? chosenSign ?? tagSigns.first : "");
  const withComma = $derived(table && sign === ";" ? tagsWithComma(table.rows, fields) : []);
  let commasToo = $state(false);
  const tagSeparator = $derived<TagSeparator>(withComma.length > 0 && commasToo ? ";," : sign);
  const SIGNS: Record<Exclude<TagSeparator, ";,">, string> = { ";": "Semicolon ( ; )", ",": "Comma ( , )", "": "Nothing: each cell is one tag" };

  const mapping = $derived({ targets: fields, matchColumn, matchKey, tagSeparator });
  const all = $derived(table && library ? planLibraryImport(table.rows, mapping, { exhibits: library, above: table.above }) : null);
  const plan = $derived<MetadataImportPlan | null>(all ?? (table && planMetadataImport(table.rows, mapping, { objects, ...(exhibit ? { exhibit } : {}), others, above: table.above })));
  const exhibitsOf = (n: number) => (n === 1 ? "1 exhibit" : `${n} exhibits`);
  const titleOf = (u: PlannedUpdate) => library?.find((e) => e.slug === u.slug)?.title;
  /** The first row that is used, shown beside each column so the curator maps against real values, not guesses. In a list of
   *  the whole archive the first row of all is about another exhibit. */
  const sample = $derived([...(plan?.chosen?.first ?? table?.rows[1] ?? [])]);
  const tagExample = $derived((plan?.chosen && tagSeparatorsIn([header, sample], fields)?.example) || tagSigns?.example || "");
  const rowsOf = (n: number) => (n === 1 ? "1 row" : `${n} rows`);
  const chosenTogether = (column: string) => {
    const name = table?.rows[0]?.[matchColumn]?.trim() || `Column ${matchColumn + 1}`;
    return column === name ? `Matched on the folder and the name in ${name}.` : `Matched on ${column} and ${name} together.`;
  };
  const loses = (u: PlannedUpdate) => u.changes.reduce((n, c) => n + (c.removes ?? 0), 0);
  const losing = $derived(plan?.updates.filter((u) => loses(u) > 0) ?? []);
  const lost = $derived(losing.reduce((n, u) => n + loses(u), 0));
  // The items that lose something come first, because only the first few are shown.
  const preview = $derived([...losing, ...(plan?.updates.filter((u) => loses(u) === 0) ?? [])].slice(0, 5));
  let allTheSame = $state(false); // the person says that a list about another folder is right for this exhibit
  const elsewhere = $derived(allTheSame ? undefined : plan?.elsewhere && listed(plan.elsewhere.names));
  const canImport = $derived(!!plan && !plan.refusal && plan.updates.length > 0 && !elsewhere);
  let importButton = $state<HTMLButtonElement>();
  async function useAllTheSame() {
    allTheSame = true;
    await tick();
    importButton?.focus(); // the button that had the focus is gone
  }

  function downloadTemplate() {
    const csv = library ? buildLibraryTemplate(library) : buildMetadataCsvTemplate(objects);
    triggerBlobDownload(new Blob([csv], { type: "text/csv;charset=utf-8" }), `${exhibit?.title || (library ? "library" : "exhibit")}-metadata.csv`, 60_000);
  }

  function importNow() {
    if (!plan || !canImport) return;
    onapply(plan.updates);
    onclose();
  }
</script>

{#if open}
  <div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
  <div
    class="dialog canvas-dialog"
    role="dialog"
    aria-modal="true"
    aria-labelledby="metadata-import-title"
    tabindex="-1"
    use:scrimmed={{ onClose: onclose }}
    onkeydown={trapFocus}
    onpaste={onPaste}
  >
    <DialogHead id="metadata-import-title" title="Import metadata" {onclose} />
    {#if !table}<p class="lede">
      Add titles, dates, creators and rights to {exhibit ? `the items in ${exhibit.title}` : "the items of all your exhibits"} from a list that you have.
      {#if library}A column with the name of the exhibit, or of its folder, tells pictures with the same file name apart.{/if}
      You say what each column means. Archie only changes the fields you point at, and nothing is written
      until you choose Import.
    </p>{/if}

    {#if table}
      <div class="field" role="status">
        <p class="list-from">{from}: {table.rows.length - 1} {table.rows.length === 2 ? "row" : "rows"}, {header.length} columns.</p>
        {#each table.notes as said (said)}<p class="note">{said}</p>{/each}
        <button type="button" class="text-link" bind:this={another} onclick={useAnother}>Use another list</button>
      </div>
    {:else}
      <div class="field">
        <label class="control">
          <span class="field-head">Paste your table</span>
          <span class="note">In Excel, Word or a web page, select the table with the row that names the columns. Copy it, and paste it here.</span>
          <textarea rows="3" bind:this={pasteBox} placeholder="Paste here"></textarea>
        </label>
        <label class="control">
          <span class="field-head">Or choose a file</span>
          <span class="note">Excel (.xlsx) or CSV.</span>
          <!-- No `accept`: a picker would grey out a Word file and not say why. Archie says what to do with it. -->
          <input type="file" onchange={pickFile} />
        </label>
        {#if readError}<p class="refusal" role="alert">{readError}</p>{/if}
      </div>
      <div class="field">
        <span class="field-head">No list yet?</span>
        <button type="button" class="text-link" onclick={downloadTemplate}>
          Download a starter spreadsheet for {library ? "all exhibits" : "this exhibit"}
        </button>
        <span class="note">
          It already lists {library ? "all your" : "this exhibit's"} items with their ids, so filling it in and adding it back
          matches every row exactly. Its columns are {METADATA_TEMPLATE_COLUMNS.join(", ")}.
          Several values stand in one cell, with | between them: harbour | boats.
        </span>
      </div>
    {/if}

    {#if header.length > 0}
      <div class="field">
        <span class="field-head">Match rows to items by</span>
        <div class="match-row">
          <label class="control">
            <span class="sr-only">What to match on</span>
            <select bind:value={matchKey}>
              {#each MATCH_KEYS as k (k.key)}
                <option value={k.key}>{k.label}</option>
              {/each}
            </select>
          </label>
          <label class="control">
            <span class="sr-only">Which column holds it</span>
            <select bind:value={matchColumn}>
              <option value={-1}>Pick a column…</option>
              {#each header as h, i (i)}
                <option value={i}>{h || `Column ${i + 1}`}</option>
              {/each}
            </select>
          </label>
        </div>
        <span class="note">{matchHint}</span>
      </div>

      <ColumnMapper
        {header}
        {sample}
        {targets}
        options={MAPPING_OPTIONS}
        ontarget={setTarget}
        targetHead="Archie field"
        targetAria={(h) => `Archie field for ${h}`}
      />
      {#if tagSigns}
        {@const n = splitAt(tagExample, tagSeparator).length}
        <div class="field">
          <label class="control">
            <span class="field-head">Tags in one cell are separated by</span>
            <select value={sign} onchange={(e) => (chosenSign = e.currentTarget.value as typeof chosenSign)}>
              {#each [...tagSigns.found, ""] as (keyof typeof SIGNS)[] as one (one)}<option value={one}>{SIGNS[one]}</option>{/each}
            </select>
          </label>
          <span class="note">“{tagExample}” becomes {n === 1 ? "one tag" : `${n} tags`}.</span>
          {#if withComma.length > 0}
            <label class="also"><input type="checkbox" bind:checked={commasToo} />
              <span>{withComma.length === 1 ? "1 tag has a comma" : `${withComma.length} tags have a comma`}, such as “{withComma[0]}”. Divide {withComma.length === 1 ? "it" : "these"} too</span></label>
          {/if}
        </div>
      {/if}
    {/if}

    {#if plan}
      <div class="field">
        <span class="field-head">Preview</span>
        {#if plan.refusal}
          <p class="note">{plan.refusal}</p>
        {:else}
          <p class="spread">
            {#if all}{plan.updates.length === 1 ? "1 item" : `${plan.updates.length} items`} in {exhibitsOf(all.changed)} {plan.updates.length === 1 ? "changes" : "change"}{:else}{plan.updates.length} to update{/if} · {plan.unchanged} already match · {plan.skipped.length} skipped
          </p>
          {#if all && all.strange.length > 0}
            <p class="note">{rowsOf(plan.chosen!.others)} {plan.chosen!.others === 1 ? "is" : "are"} about {listed(all.strange)}, and no exhibit here has that name.</p>
          {:else if plan.chosen && plan.chosen.others > 0}<p class="note">{plan.chosen.others === 1 ? "1 other row is" : `${plan.chosen.others} other rows are`} {plan.chosen.value === undefined ? "from a folder that no item here has" : "for other exhibits"}.</p>{/if}
          {#if all && plan.updates.length > 0 && all.lacking.length > 0}<p class="note">{exhibitsOf(all.lacking.length)} {all.lacking.length === 1 ? "has" : "have"} no row in the list: {listed(all.lacking)}.</p>{/if}
          {#if preview.length > 0}
            <table class="preview">
              <thead>
                <tr><th scope="col">Item</th><th scope="col">Field</th><th scope="col">Now</th><th scope="col">After</th></tr>
              </thead>
              <tbody>
                {#each preview as u (`${u.slug}/${u.objectId}`)}
                  {#each u.changes as c, ci (ci)}
                    <tr>
                      <th scope="row">{#if ci === 0}{u.objectLabel}{#if library}<span class="of">{titleOf(u)}</span>{/if}{/if}</th>
                      <td>{c.field}</td>
                      <td class="from" class:whole={c.removes}>{c.from ?? "—"}</td>
                      <td>{#if c.values}<span class="values">{#each c.values as v, vi (vi)}<span>{v}</span>{/each}</span>{:else}{c.to}{/if}{#if c.removes}<br /><strong>Removes {c.removes}</strong>{/if}</td>
                    </tr>
                  {/each}
                {/each}
              </tbody>
            </table>
            {#if plan.updates.length > preview.length}
              <span class="note">Showing the first {preview.length} of {plan.updates.length}.</span>
            {/if}
          {:else}
            <p class="note">Nothing to change yet. Point a column at a field, or check the match column.</p>
          {/if}
          {#if plan.skipped.length > 0}
            <ul class="skipped">
              {#each plan.skipped.slice(0, 5) as s (s.row)}
                <li>Line {s.row}: {s.reason}</li>
              {/each}
              {#if plan.skipped.length > 5}
                <li>…and {plan.skipped.length - 5} more.</li>
              {/if}
            </ul>
          {/if}
        {/if}
      </div>
    {/if}

    <div class="actions">
      <!-- Beside the button, because the preview can be below the edge of the window. -->
      <p class="need" role="status">{#if elsewhere}This list is about {elsewhere}, {exhibit ? `not “${exhibit.title}”` : "and no exhibit here has that name"}. {:else}{#if plan?.chosen?.value !== undefined}Used the {rowsOf(plan.chosen.rows)} whose {plan.chosen.column} is “{plan.chosen.value}”. {:else if plan?.chosen}{chosenTogether(plan.chosen.column)} {/if}{#if plan?.repeated}Left out {rowsOf(plan.repeated.rows)}: {plan.repeated.items === 1 ? "a name is" : `${plan.repeated.items} names are`} in the list more than once{#if !plan.chosen}, and no column says which rows are for {exhibit ? `“${exhibit.title}”` : "which exhibit"}. Add a column with the name of the exhibit{/if}. {/if}{#if all && all.unclear > 0}{all.unclear === 1 ? "1 row" : `${all.unclear} rows`} can mean more than one item{#if !all.chosen}: add a column with the name of the exhibit{/if}. {/if}{#if lost > 0}Removes {lost} {lost === 1 ? "value" : "values"} from {losing.length} {losing.length === 1 ? "item" : "items"}: your list has fewer than Archie. A new starter spreadsheet has them all.{/if}{/if}</p>
      {#if elsewhere}<button type="button" class="btn btn-ghost" onclick={useAllTheSame}>Use these rows all the same</button>{/if}
      <button type="button" class="btn btn-ghost" onclick={onclose}>Cancel</button>
      <button type="button" class="btn btn-primary" bind:this={importButton} disabled={!canImport} onclick={importNow}>
        {plan && plan.updates.length > 0 ? `Import ${plan.updates.length} item${plan.updates.length === 1 ? "" : "s"}` : "Import"}
      </button>
    </div>
  </div>
{/if}

<style>
  /* The rest of the dialog's look is .canvas-dialog in atmosphere.css. */
  .dialog {
    width: min(760px, 94vw);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin-bottom: var(--space-5);
  }
  .control {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .match-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-3);
  }
  .spread {
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    color: var(--ink-canvas-secondary);
  }
  .list-from {
    margin: 0;
    font-family: var(--font-ui);
    font-size: var(--text-ui-sm);
    overflow-wrap: anywhere;
  }
  .text-link {
    align-self: flex-start;
    padding: 6px 0;
    font-size: var(--text-ui-sm);
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
  }
  th,
  td {
    text-align: left;
    padding: var(--space-1) var(--space-2);
    border-bottom: 1px solid var(--border-canvas);
    vertical-align: middle;
  }
  thead th {
    font-size: var(--text-ui-xs, 0.7rem);
    color: var(--ink-canvas-muted);
    font-weight: 500;
  }
  tbody th {
    font-weight: 600;
    color: var(--ink-canvas-primary);
  }
  .from {
    color: var(--ink-canvas-secondary);
    max-width: 16ch;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .from.whole { max-width: 28ch; overflow: visible; white-space: normal; overflow-wrap: anywhere; }
  .values { display: flex; flex-wrap: wrap; gap: 4px; }
  .values > span { padding: 0 6px; border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); overflow-wrap: anywhere; }
  .need { flex: 1 1 14rem; margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.5; }
  .also { display: flex; align-items: baseline; gap: var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.5; overflow-wrap: anywhere; cursor: pointer; }
  .of { display: block; font-weight: 400; color: var(--ink-canvas-secondary); }
  .skipped {
    margin: 0;
    padding-left: 1.1rem;
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    line-height: 1.5;
    color: var(--ink-canvas-secondary);
  }
  /* Four columns do not fit a phone: the item, then under it the field, what it says now, and what it will say. */
  @media (max-width: 640px) {
    .need { flex-basis: 100%; }
    .need:empty { flex-basis: 0; } /* or it pushes Import under Cancel */
    .preview thead { display: none; }
    .preview tr { display: block; padding: var(--space-2) 0; border-bottom: 1px solid var(--border-canvas); }
    .preview :is(th, td) { display: block; padding: 0; border: 0; overflow-wrap: anywhere; }
    .from { max-width: none; white-space: normal; }
    .from::before { content: "Now: "; }
    .from + td::before { content: "After: "; }
  }
</style>
