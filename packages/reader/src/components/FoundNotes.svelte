<script lang="ts">
  // The notes that a search of the library found, as Studio's library page lists them: what the note says, then where
  // it is. A press opens the note.
  import { excerpt, type ImageIndexEntry } from "@render/core";
  import type { FoundNote } from "../library-search.js";
  import { useReader } from "../reader.svelte.js";
  import MediaThumbnail from "./MediaThumbnail.svelte";

  let { notes, itemOf, exhibitOf, query, onopen }: {
    notes: readonly FoundNote[];
    itemOf: (note: FoundNote) => ImageIndexEntry | undefined;
    exhibitOf: (note: FoundNote) => string;
    query: string;
    onopen: (e: MouseEvent & { currentTarget: HTMLAnchorElement }) => void;
  } = $props();
  const { address, library: { publishedAssetUrl } } = useReader();
</script>

<ul aria-label="Notes that were found">
  {#each notes as note (`${note.exhibitSlug}/${note.id}`)}
    {@const item = itemOf(note)}
    {@const picture = publishedAssetUrl(item?.thumbnail) ?? ""}
    <li>
      <a class="found-note" href={address({ view: "exhibit", slug: note.exhibitSlug, noteId: note.id })} onclick={onopen}>
        {#if item}<span class="picture" aria-hidden="true"><MediaThumbnail object={{ ...item, thumbnail: picture, source: picture }} width={240} /></span>{/if}
        <span class="words">
          <span class="text" dir="auto">{note.text ? excerpt(note.text, query) : "No text"}</span>
          <span class="where" dir="auto">{item?.title || note.itemTitle || "Untitled"} · {exhibitOf(note)}{#each note.tags ?? [] as tag}{" "}<span class="tag">#{tag}</span>{/each}</span>
        </span>
      </a>
    </li>
  {/each}
</ul>

<style>
  ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(26rem, 100%), 1fr)); gap: 0 var(--space-6); }
  li { border-bottom: 1px solid var(--border-canvas); }
  a { height: 100%; box-sizing: border-box; display: flex; align-items: center; gap: var(--space-4); padding: var(--space-3) 0; color: inherit; text-decoration: none; }
  a:hover .text { text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.18em; }
  a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .picture { flex: none; width: 5.75rem; }
  .words { min-width: 0; }
  .text { font-family: var(--font-reading); font-size: var(--text-note); line-height: 1.35; color: var(--ink-paper-primary); overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow-wrap: anywhere; }
  .where { display: block; margin-top: 2px; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.35; color: var(--ink-paper-secondary); overflow-wrap: anywhere; }
  .tag { margin-left: var(--space-1); }
</style>
