<script lang="ts">
/**
 * @surface gallery
 * @composes GalleryThumb
 * @constraint each row opens the item of the note; a note is changed there
 */
  // The notes that a search of the library found. A row reads as on the Notes page: what the note says, then where it is.
  import GalleryThumb from "./GalleryThumb.svelte";
  import { excerpt, type GalleryImage } from "./gallery-data.js";
  import type { LibraryNote } from "./library-notes.js";

  let { notes, itemOf, query, onopenobject }: {
    notes: readonly LibraryNote[];
    /** The item of a note, as it is in the library now. */
    itemOf: (note: LibraryNote) => GalleryImage;
    query: string;
    onopenobject: (slug: string, objId: string) => void;
  } = $props();
</script>

<ul aria-label="Notes that were found">
  {#each notes as n (n.exhibitSlug + "/" + n.id)}
    {@const item = itemOf(n)}
    <li>
      <button type="button" data-note-id={n.id} data-exhibit={n.exhibitSlug} data-object={item.objectId} onclick={() => onopenobject(n.exhibitSlug, item.objectId)}>
        <span class="picture"><GalleryThumb slug={item.exhibitSlug} source={item.source} mediaType={item.mediaType} tileSource={item.tileSource} alt="" /></span>
        <span class="words">
          <span class="text" dir="auto">{n.text ? excerpt(n.text, query) : "No text yet"}</span>
          <span class="where">{item.title} · {item.exhibitTitle}{#each n.tags as t}{" "}<span class="tag">#{t}</span>{/each}</span>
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
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: var(--radius-sm); }
  .picture { flex: none; width: 5.75rem; }
  .words { min-width: 0; }
  .text { font-family: var(--font-reading); font-size: var(--text-note); line-height: 1.35; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow-wrap: anywhere; }
  .where { display: block; margin-top: 2px; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.35; color: var(--ink-canvas-secondary); overflow-wrap: anywhere; }
  .tag { margin-left: var(--space-1); }
</style>
