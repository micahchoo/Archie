<script lang="ts">
  // Large pictures, small pictures or a list: one choice of this device, for the library and for every exhibit.
  import { viewPrefs, type OverviewDensity } from "./view-prefs.svelte.js";
  let { label, onview }: { label: string; onview?: () => void } = $props();
  function set(e: Event) {
    const v = (e.currentTarget as HTMLSelectElement).value as "list" | OverviewDensity;
    viewPrefs.setOverviewMode(v === "list" ? "list" : "grid");
    if (v !== "list") viewPrefs.setOverviewDensity(v);
    onview?.();
  }
</script>

<label class="sort-field">
  <select value={viewPrefs.overviewMode === "list" ? "list" : viewPrefs.overviewDensity} onchange={set} aria-label={label}>
    <option value="comfortable">Comfortable</option>
    <option value="compact">Compact</option>
    <option value="list">List</option>
  </select>
</label>
