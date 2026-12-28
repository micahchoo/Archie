<script lang="ts">
  // The name of an item under its picture. Look-alike items often differ only at the end of a file name
  // ("Untitled_1076_final" and "Untitled_1076_final_edited"), so a name without a space is always whole.
  // A written title says what it is at its start, and stops after three lines.
  let { name }: { name: string } = $props();
  const words = $derived(name.split(/(?<=[_.-])/)); // a file name breaks where its parts end
</script>

<span class="name" class:title={/\s/.test(name.trim())} title={name} dir="auto">{#each words as word}{word}<wbr />{/each}</span>

<style>
  .name { font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.3; color: var(--ink-canvas-primary); overflow-wrap: anywhere; }
  .title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; }
</style>
