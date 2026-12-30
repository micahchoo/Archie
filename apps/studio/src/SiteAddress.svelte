<script lang="ts">
  // The one question before a website is written to a folder. It can stay empty: only other viewers need the answer.
  import { asSiteAddress } from "./site-address.js";

  let { value = $bindable() }: { value: string } = $props();
  const address = $derived(asSiteAddress(value));
</script>

<label>Address where the site will be (optional)
  <input type="url" dir="auto" placeholder="https://…/my-library/" bind:value autocomplete="off" spellcheck="false" data-site-address aria-invalid={address === null} aria-describedby="site-address-what" />
</label>
<p id="site-address-what" role={address === null ? "alert" : undefined}>
  {#if address === null}This is not the address of a website. It looks like https://example.org/my-library/. You can also leave it empty.
  {:else if address === ""}Without it the site works for visitors. But other IIIF viewers can't open its exhibits, and its pages do not tell search engines and citations their address.
  {:else}Put the files at {address}. Other IIIF viewers can then open each exhibit.{/if}
</p>

<style>
  label { display: flex; flex-direction: column; gap: var(--space-1); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-primary); }
  p { margin: var(--space-1) 0 0; font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.5; color: var(--ink-paper-secondary); overflow-wrap: anywhere; }
</style>
