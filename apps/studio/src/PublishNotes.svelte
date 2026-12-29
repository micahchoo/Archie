<script lang="ts">
  // What the author has to know before any copy for visitors, whichever way it goes: which items stay here, what their
  // absence does to the rest, and what two people changed and nobody chose. None of it stops a publish.
  //
  // Prior art: WordPress lists its suggestions in the panel that asks "Ready to publish?", above the button
  // (PluginPrePublishPanel), and the button stays on.
  import type { Snippet } from "svelte";
  import { elsewhereText } from "./elsewhere-items.js";
  import { HIDE_TOO, stillNamed } from "./hidden-items.js";
  import { emptyExhibitsText, emptyGalleryText, hiddenStayText, leftLinksText, lostLinksText, namesText, sectionsStayText } from "./hidden-texts.js";
  import { sameShownText, type ShownToo } from "./same-picture.js";
  import { serializePlace } from "./place.js";
  import type { ToKnow } from "./publish-flows.svelte.js";
  import { TO_REVIEW, twoVersionsText } from "./two-versions-text.js";

  let { toKnow, among = false, onreview, onhidetoo, onleave, children }: {
    toKnow: ToKnow | null;
    /** Open Review for this exhibit. Absent: the sentence names Review, and there is no button. */
    onreview?: ((slug: string) => void) | undefined;
    /** Hide the same pictures in the other exhibits as well. Absent: this tab can only read. */
    onhidetoo?: ((same: readonly ShownToo[]) => void) | undefined;
    /** Above a list with the working copy in it. */
    among?: boolean;
    /** Close this window, because a link in it leads to a page of Studio. */
    onleave?: (() => void) | undefined;
    /** One more line, when something is hidden. */
    children?: Snippet | undefined;
  } = $props();
  const lines = $derived(toKnow ? [hiddenStayText(toKnow.hidden, among), sectionsStayText(toKnow.hidden), emptyExhibitsText(toKnow.hidden)].filter((line) => line !== null) : []);
  const lost = $derived(toKnow ? [lostLinksText(toKnow.hidden), leftLinksText(toKnow.left ?? [])].filter((l) => l !== null) : []), same = $derived(toKnow?.same ?? []), alsoShown = $derived(sameShownText(same));
  const named = $derived(toKnow?.named ?? []), SHOWN = 3;
  const two = $derived(toKnow?.twoVersions), unseen = $derived(toKnow?.unseen ?? []), gallery = $derived(emptyGalleryText(unseen)), signed = $derived(namesText(toKnow?.names ?? [])), away = $derived(among ? elsewhereText(toKnow?.elsewhere ?? []) : null);
</script>

{#if lines.length > 0 || lost.length > 0 || two || gallery || away || signed}
  <div class="know" role="status" data-to-know>
    {#if away}<p data-elsewhere>{away}</p>{/if}
    {#if gallery}<p>{gallery}{#if unseen.length === 1}{" "}<a class="text-link" href={serializePlace({ kind: "about", slug: unseen[0]!.slug })} onclick={onleave}>Open About</a>{/if}</p>{/if}
    {#each lines as line, i}
      <p>{line}</p>
      {#if i === 0 && alsoShown}<p data-same-picture>{alsoShown}{#if onhidetoo}{" "}<button type="button" class="text-link" onclick={() => onhidetoo(same)}>{HIDE_TOO}</button>{/if}</p>{/if}
    {/each}
    {#each named.slice(0, SHOWN) as n (n.slug)}
      {@const isSection = !n.byTitle && !n.byAddress}
      <p>{stillNamed(n)}{" "}<a class="text-link" href={serializePlace(isSection ? { kind: "narrative", slug: n.slug, sectionId: n.section!.id } : { kind: "about", slug: n.slug })} onclick={onleave}>{isSection ? "Open the section" : "Open About"}</a></p>
    {/each}
    {#if named.length > SHOWN}<p>{named.length - SHOWN} more {named.length - SHOWN === 1 ? "exhibit has" : "exhibits have"} the name of a hidden file.</p>{/if}
    {#each lost as { says, links } (says)}<details><summary>{says}</summary><ul>{#each links as link}<li>{link}</li>{/each}</ul></details>{/each}
    {#if signed}<p data-names>{signed}</p>{/if}
    {#if toKnow?.hidden.items.length}{@render children?.()}{/if}
    {#if two}
      {@const slug = two.undecided?.slug}
      <p>{twoVersionsText(two)}{#if onreview && slug !== undefined}{" "}<button type="button" class="text-link" onclick={() => onreview(slug)}>{TO_REVIEW}</button>{/if}</p>
    {/if}
  </div>
{/if}

<style>
  .know { display: flex; flex-direction: column; gap: var(--space-2); margin-bottom: var(--space-3); padding: var(--space-3) var(--space-4); background: var(--surface-canvas-overlay); border-left: 3px solid var(--ink-paper-muted); border-radius: var(--radius-sm); }
  .know > :global(p) { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.6; color: var(--ink-paper-secondary); overflow-wrap: anywhere; }
  details { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.6; color: var(--ink-paper-secondary); overflow-wrap: anywhere; }
  summary { cursor: pointer; }
  ul { margin: var(--space-1) 0 0; padding-left: var(--space-5); }
  .text-link { font: inherit; }
</style>
