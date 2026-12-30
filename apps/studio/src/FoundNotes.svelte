<script lang="ts">
/**
 * @surface gallery
 * @composes GalleryThumb
 * @constraint each row opens the note on its item, as on the Notes page; a note is changed there
 */
  // The notes, or the sections of narratives, that a search of the library found. A row reads as on the Notes page: what the note says, then where it is.
  import GalleryThumb from "./GalleryThumb.svelte";
  import { excerpt, type GalleryImage } from "./gallery-data.js";
  import type { LibraryNote, LibrarySection } from "./library-notes.js";

  let { notes = [], sections = [], itemAt, query, onopenobject, onopensection }: {
    notes?: readonly LibraryNote[];
    sections?: readonly LibrarySection[];
    /** An item as it is in the library now. */
    itemAt: (slug: string, objId: string) => GalleryImage | undefined;
    query: string;
    onopenobject?: (slug: string, objId: string, noteId: string) => void;
    onopensection?: (slug: string, sectionId: string) => void;
  } = $props();
</script>

{#snippet picture(item: GalleryImage | undefined)}
  <span class="picture">{#if item}<GalleryThumb slug={item.exhibitSlug} source={item.source} mediaType={item.mediaType} tileSource={item.tileSource} alt="" />{/if}</span>
{/snippet}

<ul aria-label={sections.length > 0 ? "Sections that were found" : "Notes that were found"}>
  {#each sections as s (s.exhibitSlug + "/" + s.id)}
    <li>
      <button type="button" data-section-id={s.id} data-exhibit={s.exhibitSlug} onclick={() => onopensection?.(s.exhibitSlug, s.id)}>
        {@render picture(itemAt(s.exhibitSlug, s.objectId))}
        <span class="words">
          <span class="text" dir="auto">{s.text ? excerpt(s.text, query) : s.title}</span>
          <span class="where">Section “<bdi>{s.title}</bdi>” · <bdi>{s.exhibitTitle}</bdi></span>
        </span>
      </button>
    </li>
  {/each}
  {#each notes as n (n.exhibitSlug + "/" + n.id)}
    {@const item = itemAt(n.exhibitSlug, n.object.id)!}
    <li>
      <button type="button" data-note-id={n.id} data-exhibit={n.exhibitSlug} data-object={item.objectId} onclick={() => onopenobject?.(n.exhibitSlug, item.objectId, n.id)}>
        {@render picture(item)}
        <span class="words">
          <span class="text" dir="auto">{n.text ? excerpt(n.text, query) : "No text yet"}</span>
          <span class="where"><bdi>{item.title}</bdi> · <bdi>{item.exhibitTitle}</bdi>{#each n.tags as t}{" "}<bdi class="tag">#{t}</bdi>{/each}</span>
        </span>
      </button>
    </li>
  {/each}
</ul>

<style>
  ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(26rem, 100%), 1fr)); gap: 0 var(--space-6); }
  li { border-bottom: 1px solid var(--border-canvas); }
  button { width: 100%; height: 100%; display: flex; align-items: center; gap: var(--space-4); padding: var(--space-3) 0; cursor: pointer; text-align: left; color: inherit; background: none; border: 0; }
  button:hover .text { text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.18em; }
  .picture { flex: none; width: 5.75rem; }
  .words { min-width: 0; }
  .text { font-family: var(--font-reading); font-size: var(--text-note); line-height: 1.35; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow-wrap: anywhere; }
  .where { display: block; margin-top: 2px; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.35; color: var(--ink-canvas-secondary); overflow-wrap: anywhere; }
  .tag { margin-left: var(--space-1); }
</style>
