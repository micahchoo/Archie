<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  /**
   * @surface dialog
   * @composes column-mapper, ColumnMapper, csv-import
   * @variants closed, mapping
   * @constraint the annotation CSV door's opt-in mapping step (Archie-96e6). App.svelte gates on
   *   csvHeaderConforms BEFORE opening this — a conforming header never sees it (the zero-config
   *   invariant). Writes nothing itself: Import hands (file, mapping) back to the host, which runs
   *   flows.importNotesCsv and reports through its import note.
   */
  import { scrimmed, trapFocus, modality } from "./modality.svelte";
  import ColumnMapper from "./ColumnMapper.svelte";
  import { setTargetAt, type MapperOption } from "./column-mapper.js";
  import {
    CSV_ROLES,
    CSV_ROLE_LABELS,
    csvMappingMissing,
    csvRegionPartiallyPointed,
    csvRoleMapping,
    suggestRoleGrid,
    type CsvColumnMapping,
  } from "./csv-import.js";

  let {
    open,
    file,
    header,
    sample,
    onimport,
    onclose,
  }: {
    open: boolean;
    /** The picked file — held by the host while the author maps; Import hands it back untouched. */
    file: File;
    header: string[];
    sample: string[];
    onimport: (file: File, mapping: CsvColumnMapping) => void;
    onclose: () => void;
  } = $props();

  // The grid opens prefilled from whatever the header DOES say by name (suggestRoleGrid), then it is
  // the author's to correct — a guessed mapping beats empty dropdowns. Re-seeded on each open,
  // so a previous file's mapping never carries into the next one.
  let grid = $state<string[]>([]);
  $effect(() => {
    if (!open) return;
    grid = suggestRoleGrid(header);
  });

  const ROLE_OPTIONS: MapperOption[] = CSV_ROLES.map((r) => ({ value: r, label: CSV_ROLE_LABELS[r] }));
  const missing = $derived(csvMappingMissing(header, grid));
  const canImport = $derived(missing.length === 0);
  const regionWarning = $derived(csvRegionPartiallyPointed(header, grid));

  function setGridTarget(column: number, v: string) {
    grid = setTargetAt(grid, column, v, header.length);
  }

  function importNow() {
    if (!canImport) return;
    onimport(file, csvRoleMapping(grid));
    onclose();
  }
</script>

{#if open}
  <div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
  <div
    class="dialog canvas-dialog"
    role="dialog"
    aria-modal="true"
    aria-labelledby="csv-mapping-title"
    tabindex="-1"
    use:scrimmed={{ onClose: onclose }}
    onkeydown={trapFocus}
  >
    <div class="head">
      <h2 id="csv-mapping-title">Map your columns</h2>
      <button type="button" class="close-x" onclick={onclose} aria-label="Close"><Icon of={icon.close} /></button>
    </div>
    <p class="lede">
      “{file.name}” doesn't use Archie's notes columns, so say what each one holds. Nothing is added
      until you choose Import.
    </p>

    <ColumnMapper
      {header}
      {sample}
      targets={grid}
      options={ROLE_OPTIONS}
      ontarget={setGridTarget}
      targetHead="Annotation role"
      targetAria={(h) => `Annotation role for ${h}`}
    />

    {#if missing.length > 0}
      <p class="refusal">
        Not mapped yet: {missing.map((m) => CSV_ROLE_LABELS[m]).join(", ")}. The media-item column says
        which item each note belongs to; the note-text column holds what the note says.
      </p>
    {:else if regionWarning}
      <p class="note">
        If you point a region column, point all four (x, y, w, h) — or none, and draw each box later
        from the list “To place”.
      </p>
    {/if}

    <div class="actions">
      <button type="button" class="btn btn-ghost" onclick={onclose}>Cancel</button>
      <button type="button" class="btn btn-primary" disabled={!canImport} onclick={importNow}>Import</button>
    </div>
  </div>
{/if}

<style>
  /* The rest of the dialog's look is .canvas-dialog in atmosphere.css. */
  .dialog {
    width: min(760px, 94vw);
  }
</style>
