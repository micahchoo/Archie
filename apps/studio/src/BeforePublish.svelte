<script lang="ts">
  // What the press of Publish does, in the order of a person's questions: what goes, what is taken out, where to,
  // who can see it, what it replaces. Every screen whose button sends the site shows it above that button.
  //
  // Prior art: Google Sites asks for the web address and who can see the site in its Publish box, before the
  // button (support.google.com/sites/answer/6372880).
  import type { Going } from "./publish-flows.svelte.js";
  import { BROWSER_UPLOADS_THAT_FIT, humanBytes, uploadsOf, type ArchiveProbe, type QualityTier } from "./archive-probe.js";
  import { FILES_LOSE } from "./export-surface.js";
  import { namedExhibits } from "./exhibit-names.js";
  import QualityChoice from "./QualityChoice.svelte";

  let { url, probe, tier, names, branch = "gh-pages", isNew = false, going, unscaledSelectors = [], oneByOne = false, onselecttier }: {
    url: string;
    /** Null while the library is being measured, or when that failed. */
    probe: ArchiveProbe | null;
    tier: QualityTier;
    /** Of the exhibits that go. */
    names: readonly string[];
    branch?: string;
    /** Archie makes the place at this publish, so nothing can be there. */
    isNew?: boolean;
    /** What the publish takes away. Null: not known (yet), so the general warning stands. */
    going: Going | null;
    /** A browser sends each file by itself, so GitHub can stop a large publish. The desktop app sends one pack. */
    oneByOne?: boolean;
    unscaledSelectors?: { exhibitSlug: string; reason: string }[];
    onselecttier: (t: QualityTier) => void;
  } = $props();
  const SHOWN = 8;
  /** What is on the branch now is not sent again. Not exact: with another quality than last time, all of it goes. */
  const toSend = $derived(oneByOne && probe ? uploadsOf(probe.tiers[tier]) - (going?.media ?? 0) : 0);
</script>

<section class="before" aria-label="When you press Publish">
  <h3>When you press Publish</h3>
  <dl>
    <dt>What goes</dt>
    <dd>
      {#if probe}
        {probe.folder.mediaFiles.toLocaleString()} {probe.folder.mediaFiles === 1 ? "item" : "items"} in {namedExhibits(names)}, with the notes: {humanBytes(probe.tiers[tier].publishedBytes)}.
        <QualityChoice {probe} {tier} {unscaledSelectors} {onselecttier} />
        {#if toSend > BROWSER_UPLOADS_THAT_FIT}
          <p data-github-limit>{going?.media === undefined ? "A first publish to a place" : "This publish"} sends about {(Math.round(toSend / 10) * 10).toLocaleString()} files. GitHub takes only a limited number in a short time, so it may stop the publish part-way. Then nothing is published, and what is online stays as it is. Archie for desktop sends all files at once.</p>
        {/if}
      {:else}
        All your exhibits, with their items and notes.
      {/if}
    </dd>
    <dt>Private data</dt>
    <dd>{FILES_LOSE}</dd>
    <dt>Where to</dt>
    <dd data-publish-to><strong>{url}</strong></dd>
    <dt>Who can see it</dt>
    <dd>Everybody on the internet. They can read it, but not change it.</dd>
    <dt>What it replaces</dt>
    <dd aria-live="polite" data-replaces={isNew ? "new" : going === null ? "unknown" : going.entries.length === 0 ? "nothing" : "named"}>
      {#if isNew}
        Nothing. Archie makes a new place for this site.
      {:else if going === null}
        <strong>Everything</strong> that is on the <code>{branch}</code> branch of this repository, where the website is kept. A web address of your own stays.
      {:else if going.entries.length === 0}
        The version of your site that is online, if there is one. Archie found no other files there. A web address of your own stays.
      {:else}
        The version of your site that is online. These are not in the new version, so they <strong>go away</strong>:
        <ul>
          {#each going.entries.slice(0, SHOWN) as g (g.name)}<li>{#if g.originalsOf !== undefined}The original photos of “{g.originalsOf}”. An earlier Archie put them there, and no page showed them. Your library keeps them.{:else}<code>{g.name}</code>{#if g.folder}{" "}(a folder){/if}{/if}</li>{/each}
          {#if going.entries.length > SHOWN}<li>…and {going.entries.length - SHOWN} more</li>{/if}
        </ul>
        {#if going.canBeMore}There can be more: Archie could not check all files of this site.{" "}{/if}
        An exhibit that you deleted or renamed is in this list. If you put files there yourself, also in the folders of the site, copy them to another place first. A web address of your own stays.
      {/if}
    </dd>
  </dl>
</section>

<style>
  .before { padding: var(--space-4); background: var(--surface-paper-card); border: 1px solid var(--border-paper); border-radius: var(--radius-md); font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.55; color: var(--ink-paper-secondary); }
  h3 { margin: 0 0 var(--space-2); font-family: var(--font-ui); font-size: var(--text-note); font-weight: 600; color: var(--ink-paper-primary); }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: var(--space-2) var(--space-4); margin: 0; }
  dt { font-weight: 600; color: var(--ink-paper-primary); }
  dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
  strong { color: var(--ink-paper-primary); }
  code { font-family: var(--font-mono); font-size: var(--text-ui-xs); color: var(--ink-paper-primary); }
  p { margin: var(--space-2) 0 0; }
  ul { margin: var(--space-1) 0; padding-left: var(--space-4); }
  @media (max-width: 30rem) { dl { grid-template-columns: 1fr; gap: 0; } dd + dt { margin-top: var(--space-2); } }
</style>
