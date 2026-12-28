<script lang="ts">
  // Text that somebody else wrote, with each web address in it as a link. An address breaks where the
  // line ends, so that it stays in its panel.
  let { text }: { text: string } = $props();
  // Every second part is an address. The mark that ends a sentence, or closes a bracket, is not part of it.
  const parts = $derived(text.split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]])/));
</script>

{#each parts as part, i (i)}{#if i % 2}<a class="address text-link" href={part} target="_blank" rel="noopener noreferrer">{part}</a>{:else}{part}{/if}{/each}

<style>
  .address { overflow-wrap: anywhere; }
</style>
