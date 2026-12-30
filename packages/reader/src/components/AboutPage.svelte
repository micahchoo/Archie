<script lang="ts">
  // What is known about the exhibit as a whole: its description, credit, rights, and the rest of its facts.
  import { metadataRows, type RightsFields } from "@render/core";
  import { arrive } from "../lib/focus.js";
  import { useReader } from "../reader.svelte.js";
  import Credit from "./Credit.svelte";
  import LinkedText from "./LinkedText.svelte";
  import MetadataList from "./MetadataList.svelte";

  let { title, summary, rights, ofLibrary, publishedAt, arriving = false }: {
    arriving?: boolean;
    title: string;
    summary?: string | undefined;
    rights: RightsFields;
    /** What the library says, for an exhibit that names no licence. */
    ofLibrary?: RightsFields | undefined;
    /** When the website was published. */
    publishedAt?: string | undefined;
  } = $props();
  const day = $derived(publishedAt && !Number.isNaN(Date.parse(publishedAt)) ? new Date(publishedAt).toLocaleDateString("en-GB", { dateStyle: "long" }) : "");
  const { natural } = useReader();
  const rows = $derived(metadataRows(rights));
</script>

<main class="about-page" use:natural>
  <article>
    <h1 dir="auto" use:arrive={arriving}>{title}</h1>
    {#if summary}<p class="summary" dir="auto"><LinkedText text={summary} /></p>{/if}
    {#if rights.requiredStatement?.value || rights.rights || ofLibrary}
      <h2>Credit and rights</h2>
      <p><Credit {rights} /></p>
      {#if ofLibrary}<p>The exhibit names no licence. This is that of the whole library: <Credit rights={ofLibrary} /></p>{/if}
    {/if}
    {#if rows.length > 0}
      <h2>Details</h2>
      <MetadataList {rows} />
    {/if}
    {#if day}<p class="day">Last published on {day}</p>{/if}
  </article>
</main>

<style>
  .about-page { height: 100%; overflow-y: auto; box-sizing: border-box; padding: var(--space-6) var(--space-6) var(--space-12); background: var(--surface-paper); color: var(--ink-paper-primary); }
  article { max-width: 44rem; margin: 0 auto; }
  h1 { margin: 0 0 var(--space-4); font-family: var(--font-title); font-size: 1.75rem; font-weight: 500; line-height: 1.2; overflow-wrap: anywhere; }
  h2 { margin: var(--space-6) 0 var(--space-2); font-family: var(--font-ui); font-size: var(--text-note); font-weight: 600; }
  p { margin: 0; }
  .day { margin-top: var(--space-6); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  .summary { white-space: pre-line; font-family: var(--font-reading); font-size: var(--text-lede); line-height: 1.6; }
  @container reader (max-width: 700px) { .about-page { padding-inline: var(--space-4); } }
  @media print { .about-page { height: auto; overflow: visible; } }
</style>
