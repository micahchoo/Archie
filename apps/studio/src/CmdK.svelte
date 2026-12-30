<script lang="ts">
/**
 * @surface dialog
 * @composes cmd-k
 * @variants search, browse
 * @constraint scrimmed surface via shared modality helper — scrim-click + Esc + focus trap/return; list-navigation keys (↑↓/↵) stay local
 */
  // ⌘K: find a note, an item or an exhibit of this library, to link to it or to start a section from it. App builds
  // the entries, with the `archie:` ref in each, and does what comes of the choice.
  import CloseMatches from "@render/svelte/CloseMatches.svelte";
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import DialogHead from "./DialogHead.svelte";
  import GalleryThumb from "./GalleryThumb.svelte";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";
  import { entrySearch, type CmdEntry } from "./cmdk-entry.js";

  let {
    entries,
    purpose = "cite",
    onpick,
    onclose,
  }: {
    entries: CmdEntry[];
    /** To link to one of them, or to start a section from a note. */
    purpose?: "cite" | "note";
    onpick: (entry: CmdEntry) => void;
    onclose: () => void;
  } = $props();

  const MOST = 200; // a library can have ten thousand, and nobody scrolls through those

  const cites = $derived(purpose === "cite");
  const noMatch = $derived(cites ? "No note, item or exhibit matches." : "No note matches.");
  let query = $state("");
  let active = $state(0);
  let view = $state<"search" | "browse">("search"); // the same targets, as a list or as pictures

  const look = $derived(entrySearch(entries));
  const result = $derived(look(query));
  const shown = $derived(result.found.slice(0, MOST));
  /** What it is, and where. A list of notes to start from is all of one exhibit. */
  const about = (e: CmdEntry) => (e.kind === "exhibit" || !cites ? e.what : `${e.what} · ${e.here ? "this exhibit" : e.exhibitTitle}`);

  let field: HTMLInputElement;
  let listEl = $state<HTMLElement | null>(null);
  $effect(() => { void query; active = 0; });
  function move(to: number) {
    active = Math.max(0, Math.min(shown.length - 1, to));
    listEl?.children[active]?.scrollIntoView({ block: "nearest" });
  }

  // List navigation only — Esc/scrim-click/focus-trap are the shared helper's (Esc arrives via App's
  // global keydown → modality.handleEsc, so it works whether or not focus is in this input).
  function onKeydown(e: KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); move(active + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(active - 1); }
    else if (e.key === "Enter") { e.preventDefault(); const at = shown[active]; if (at) onpick(at); }
  }
</script>

{#snippet picture(e: CmdEntry)}
  {@const media = e.picture?.mediaType}
  <span class="picture" class:sound={media === "sound"} aria-hidden="true">
    <!-- A film has the picture that was made of it. The player's sign says that it is one. -->
    {#if e.picture && media !== "sound"}{#key e.id}<GalleryThumb slug={e.exhibitSlug} source={e.picture.source} tileSource={e.picture.tileSource} />{/key}{/if}
    {#if media === "sound" || media === "video"}<span class="media"><Icon of={media === "video" ? icon.play : icon.music} /></span>{/if}
  </span>
{/snippet}

<div class="veil" role="presentation" onclick={() => modality.dismiss()}>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="cmdk-title" tabindex="-1"
    use:scrimmed={{ onClose: onclose }} onkeydown={trapFocus} onclick={(e) => e.stopPropagation()}>
    <DialogHead id="cmdk-title" title={cites ? "Cite a note or exhibit" : "Start a section from a note"} {onclose} />
    <p class="lead">{cites ? "It becomes a link in your text. Items can be cited too." : "The new section shows the note's place and starts with its text. The note stays."}</p>

    <label class="search">
      <Icon of={icon.search} />
      <!-- svelte-ignore a11y_autofocus (what a person came for; the × is before it) -->
      <input dir="auto"
        autofocus bind:this={field}
        data-scratch
        bind:value={query}
        onkeydown={onKeydown}
        type="text"
        role="combobox" aria-expanded="true" aria-controls="cmdk-results" aria-activedescendant={view === "search" && shown[active] ? `cmdk-${active}` : undefined}
        aria-label={cites ? "Search for a note, item or exhibit" : "Search your notes"}
        placeholder={cites ? "Search for a note, item or exhibit" : "Search your notes"}
        spellcheck="false"
        autocomplete="off"
      />
    </label>
    <div class="views" role="tablist" aria-label="Find it by">
      <button type="button" role="tab" class:on={view === "search"} aria-selected={view === "search"} onclick={() => (view = "search")}>List</button>
      <button type="button" role="tab" class:on={view === "browse"} aria-selected={view === "browse"} onclick={() => (view = "browse")}>Pictures</button>
    </div>

    <div class="close"><CloseMatches search={result.search} {query} texts={result.texts} count={(q) => look(q).found.length} ontry={(q) => { query = q; field.focus(); }} /></div>
    {#if shown.length === 0}
      <p class="empty">{noMatch}</p>
    {:else}
      <div class="scroll">
        {#if view === "search"}
          <div class="results" id="cmdk-results" role="listbox" aria-label="Results" bind:this={listEl}>
            {#each shown as e, i (e.id)}
              <button type="button" role="option" id={`cmdk-${i}`} aria-selected={i === active} class:active={i === active} tabindex="-1" onmousemove={() => (active = i)} onclick={() => onpick(e)}>
                {@render picture(e)}
                <span class="words"><bdi class="label">{e.label}</bdi><span class="about">{about(e)}</span></span>
              </button>
            {/each}
          </div>
        {:else}
          <div class="browse" id="cmdk-results">
            {#each shown as e (e.id)}
              <button type="button" class="tile" onclick={() => onpick(e)}>
                {@render picture(e)}
                <bdi class="label">{e.label}</bdi><span class="about">{about(e)}</span>
              </button>
            {/each}
          </div>
        {/if}
        {#if result.found.length > MOST}<p class="more">These are the first {MOST} of {result.found.length.toLocaleString()}. Type a word to find the others.</p>{/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .veil {
    position: fixed; inset: 0; z-index: 60;
    display: flex; justify-content: center; align-items: flex-start;
    padding-top: 10vh; background: var(--scrim-dim);
  }
  .drawer {
    width: min(600px, 100vw - 2 * var(--space-4)); max-height: 78dvh; box-sizing: border-box; display: flex; flex-direction: column;
    padding: var(--space-4) var(--space-5) 0; overflow: hidden;
    background: var(--surface-canvas-raised); color: var(--ink-canvas-primary); font-family: var(--font-ui);
    border-radius: var(--radius-lg); box-shadow: var(--shadow-lift-mid);
  }
  .drawer:focus-visible { outline: none; }
  .lead { margin: 0 0 var(--space-3); font-size: var(--text-ui-sm); line-height: 1.5; color: var(--ink-canvas-secondary); }

  .search { flex: none; display: flex; align-items: center; gap: var(--space-2); min-height: 40px; padding: 0 var(--space-3); background: var(--surface-canvas-raised); border: 1px solid var(--border-control); border-radius: var(--radius-sm); color: var(--ink-canvas-secondary); }
  .search:focus-within { outline: 2px solid var(--accent-2); outline-offset: -1px; }
  .search input { flex: 1; min-width: 0; border: none; background: none; outline: none; font: inherit; font-size: var(--text-note); color: var(--ink-canvas-primary); }
  .search input::placeholder { color: var(--ink-canvas-secondary); }

  .views { flex: none; display: flex; gap: var(--space-2); margin: var(--space-2) 0; }
  .views button { min-height: 28px; padding: 0 var(--space-2); background: none; border: none; border-bottom: 2px solid transparent; border-radius: 0; font: inherit; font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); cursor: pointer; }
  .views button.on { color: var(--ink-canvas-primary); border-bottom-color: var(--accent); }

  .close { flex: none; color: var(--ink-canvas-secondary); }
  .scroll { min-height: 0; margin: 0 calc(-1 * var(--space-5)); padding: 0 var(--space-3) var(--space-3); overflow-y: auto; overscroll-behavior: contain; border-top: 1px solid var(--border-canvas); }
  .results { padding-top: var(--space-2); scroll-padding: var(--space-2); }
  .results button { display: flex; align-items: center; gap: var(--space-3); width: 100%; box-sizing: border-box; padding: var(--space-1) var(--space-2); text-align: left; font: inherit; color: inherit; background: none; border: none; border-radius: var(--radius-sm); cursor: pointer; }
  .results button.active { background: var(--accent-muted); }
  .results .picture { width: 56px; }
  .words { flex: 1; min-width: 0; }
  .label { display: block; font-size: var(--text-note); line-height: 1.35; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .about { display: block; font-size: var(--text-ui-sm); line-height: 1.35; color: var(--ink-canvas-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .picture { position: relative; flex: none; display: block; aspect-ratio: 4 / 3; border-radius: var(--radius-sm); background: var(--surface-canvas-overlay); overflow: hidden; }
  .media { position: absolute; inset: 0; margin: auto; display: grid; place-items: center; width: 1.6em; height: 1.6em; border-radius: 50%; background: var(--surface-canvas-raised); color: var(--accent-2-paper); }
  .sound .media { background: none; font-size: 1.2em; }

  .browse { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: var(--space-3); padding: var(--space-3) var(--space-2) 0; }
  .tile { min-width: 0; padding: 0; text-align: left; font: inherit; color: inherit; background: none; border: none; border-radius: var(--radius-sm); cursor: pointer; }
  .tile .label { margin-top: var(--space-1); font-size: var(--text-ui-sm); }
  .tile:hover { background: var(--surface-canvas-overlay); }

  .empty, .more { margin: 0; padding: var(--space-4) var(--space-2); font-size: var(--text-note); line-height: 1.5; color: var(--ink-canvas-secondary); }
  @media (max-width: 600px) { .veil { padding-top: var(--space-4); } .drawer { max-height: calc(100dvh - 2 * var(--space-4)); padding-inline: var(--space-4); } }
</style>
