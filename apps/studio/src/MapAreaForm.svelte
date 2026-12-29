<script lang="ts">
  // “About this map”: another area for a map that has notes. No note moves, because its place is on the world and not in
  // the area. A note that the new area does not show is named before the change.
  import type { AnnotationRecord, XyzTileSource } from "@render/core";
  import MapArea from "./MapArea.svelte";
  import { notesOutside, rememberMapArea } from "./map-area.js";
  import { quoted } from "./removal.js";

  let { map, notes, nameOf, mayWrite, onsave }: {
    map: XyzTileSource;
    /** All notes on this map, also the hidden ones. */
    notes: readonly AnnotationRecord[];
    nameOf: (r: AnnotationRecord) => string;
    mayWrite: () => boolean;
    onsave: (map: XyzTileSource) => void;
  } = $props();

  let open = $state(false);
  let next = $state.raw<XyzTileSource | null>(null);
  const changed = $derived(next !== null && String(next.bounds) !== String(map.bounds));
  const outside = $derived(changed ? notesOutside(notes, next!.bounds!) : []);
  const names = $derived(quoted(outside.slice(0, 3).map(nameOf)) + (outside.length > 3 ? ` and ${outside.length - 3} more` : ""));
  let opener = $state<HTMLButtonElement | null>(null);
  function close() { open = false; opener?.focus(); }
  function save() {
    if (!next || !mayWrite()) return;
    rememberMapArea(next);
    onsave(next);
    close();
  }
</script>

<div class="map-area">
  <button type="button" class="soft-btn" bind:this={opener} aria-expanded={open} onclick={() => { if (open) close(); else if (mayWrite()) open = true; }}>Change the area…</button>
  {#if open}
    <MapArea of={map} bind:source={next} />
    {#if outside.length > 0}
      <p role="status">{outside.length === 1 ? "1 note is" : `${outside.length} notes are`} outside this area: {names}. {outside.length === 1 ? "It stays, but visitors do not see its place." : "They stay, but visitors do not see their places."}</p>
    {/if}
    <div class="acts">
      <button type="button" class="soft-btn" disabled={!changed} onclick={save}>Use this area</button>
      <button type="button" class="text-link" onclick={close}>Cancel</button>
    </div>
  {/if}
</div>

<style>
  .map-area { margin-bottom: var(--space-4); }
  .map-area :global(.extent) { min-width: 0; margin-top: var(--space-3); padding-inline: 0; border: 0; } /* the panel is its frame */
  .map-area :global(.extent legend) { padding: 0; }
  p { margin: 0 0 var(--space-3); font-size: var(--text-note); line-height: 1.5; overflow-wrap: anywhere; }
  .acts { display: flex; align-items: center; gap: var(--space-4); }
</style>
