<script lang="ts">
  // The notes and the other texts that a search of the library found, as Studio's library page lists them: what it says,
  // then where it is. A press opens that place.
  import { excerpt, type ImageIndexEntry, type ViewerRoute } from "@render/core";
  import { useReader } from "../reader.svelte.js";
  import MediaThumbnail from "./MediaThumbnail.svelte";

  let { rows, label, query, onopen }: {
    rows: readonly { to: ViewerRoute; text: string; where: string; tags?: readonly string[] | undefined; item?: ImageIndexEntry | undefined }[];
    label: string;
    query: string;
    onopen: (e: MouseEvent & { currentTarget: HTMLAnchorElement }) => void;
  } = $props();
  const { address, library: { publishedAssetUrl } } = useReader();
</script>

<ul aria-label={label}>
  {#each rows as { to, text, where, tags, item } (address(to))}
    {@const picture = publishedAssetUrl(item?.thumbnail) ?? ""}
    <li>
      <a class="found-note" href={address(to)} onclick={onopen}>
        {#if item}<span class="picture" aria-hidden="true"><MediaThumbnail object={{ ...item, thumbnail: picture, source: picture }} width={240} /></span>{/if}
        <span class="words">
          <span class="text" dir="auto">{text ? excerpt(text, query) : "No text"}</span>
          <span class="where" dir="auto">{where}{#each tags ?? [] as tag}{" "}<span class="tag">#{tag}</span>{/each}</span>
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
