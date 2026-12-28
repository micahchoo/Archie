<script lang="ts">
 /**
  * @surface {inline inspector form}
  * @composes {note form}
  * @variants {no links: nothing; one line for each link}
  */
 // The text of a note is a plain field, where a link reads `[name](archie:…)`. Under it, one line for each link says
 // where the link goes, by name, and takes it out.
 import Icon from "@render/svelte/Icon.svelte";
 import * as icon from "@render/svelte/icons";
 import type { Library } from "@render/core";
 import type { CmdEntry } from "./cmdk-entry.js";
 import { linksIn, placeOfLink, slugsOf, withoutLink, type LinkPlace, type NoteLink } from "./note-links.js";

 let { text, openSlug, readonly = false, targets, onremove }: {
  text: string;
  openSlug: string;
  readonly?: boolean;
  /** What a link to these exhibits can go to. */
  targets: (slugs: ReadonlySet<string>) => Promise<{ library: Library; entries: CmdEntry[] }>;
  /** The text without the link, and where the link was. */
  onremove: (text: string, at: number) => void;
 } = $props();

 const links = $derived(linksIn(text));
 const refs = $derived([...new Set(links.map((l) => l.ref))].join("\n")); // a string: typing beside a link reads nothing again
 let places = $state.raw<ReadonlyMap<string, LinkPlace | null>>(new Map());
 $effect(() => {
  const wanted = refs ? refs.split("\n") : [], from = openSlug;
  if (wanted.length === 0) return;
  let late = false;
  void targets(slugsOf(wanted)).then(({ library, entries }) => {
   if (!late) places = new Map(wanted.map((ref) => [ref, placeOfLink(ref, library, entries, from)]));
  });
  return () => { late = true; };
 });
 const facts = (p: LinkPlace) => [p.what, p.where].filter(Boolean).join(", ");
 const remove = (link: NoteLink) => onremove(withoutLink(text, link, places.get(link.ref)?.name), link.from);
</script>

{#if links.some((l) => places.has(l.ref))}
 <ul aria-label="Links in this note">
  {#each links as link (link.from)}
   {@const place = places.get(link.ref)}
   {#if place !== undefined}
    <li>
     <Icon of={icon.link} />
     <span class="goes">
      {#if place}
       {#if place.name !== link.name}<bdi>“{link.name}”</bdi> goes to{:else}Goes to{/if}{" "}<bdi class="name">{place.name}</bdi> <span class="facts">({facts(place)})</span>
      {:else}
       <bdi>“{link.name}”</bdi> goes nowhere: what it named is not in this library. Readers see the words without a link.
      {/if}
     </span>
     {#if !readonly}<button type="button" aria-label="Remove the link “{link.name}”" title="Remove this link" onclick={() => remove(link)}><Icon of={icon.close} /></button>{/if}
    </li>
   {/if}
  {/each}
 </ul>
{/if}

<style>
 ul { list-style: none; margin: 0 0 var(--space-2); padding: 0; }
 li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: start; gap: var(--space-2); padding-left: var(--space-2); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-paper-secondary); }
 li > :global(svg) { margin-top: 0.5rem; }
 .goes { padding-block: 0.35rem; overflow-wrap: anywhere; }
 .name { color: var(--ink-paper-primary); }
 button { display: grid; place-items: center; width: 32px; height: 32px; padding: 0; font: inherit; color: inherit; background: none; border: 0; border-radius: var(--radius-sm); cursor: pointer; }
 button:hover { color: var(--ink-paper-primary); background: var(--surface-paper-card); }
 button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
</style>
