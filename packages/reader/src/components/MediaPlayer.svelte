<script lang="ts">
  // A recording by itself: the stage (MediaStage) with the panel every item has. A click on a note opens it and plays
  // the recording from its moment. What plays does not open notes: it only marks the row that is heard.
  import { transcriptTextOf, type AObject, type Reading, type RightsFields, type W3CAnnotation } from "@render/core";
  import { arrive } from "../lib/focus.js";
  import { createNoteSurface } from "../note-surface.svelte.js";
  import { noteMarks, recordingGroups } from "../note-list.js";
  import type { ReadingSession } from "../reading-session.svelte.js";
  import { useReader } from "../reader.svelte.js";
  import type { Steps } from "./CanvasStepper.svelte";
  import ItemFacts from "./ItemFacts.svelte";
  import MediaStage from "./MediaStage.svelte";
  import NoteControls from "./NoteControls.svelte";
  import NoteLightbox from "./NoteLightbox.svelte";
  import NoteList from "./NoteList.svelte";
  import Panel, { type HiddenPanel } from "./Panel.svelte";
  import PanelHead from "./PanelHead.svelte";

  let { slug, object, annotations, session, readings = [], rights, items, arriving = false, initialSelected = null, initialSeek, onlocus, onup, onopenfinder, onhidden }: {
    slug: string;
    object: AObject;
    annotations: W3CAnnotation[];
    session: ReadingSession;
    readings?: Reading[];
    rights?: RightsFields | undefined;
    items?: Steps | null;
    /** Opened from a page that is gone: see PanelHead. */
    arriving?: boolean;
    initialSelected?: string | null;
    initialSeek?: string | undefined;
    onlocus?: (l: { noteId: string | null; t: string | null }) => void;
    /** Out of the item. Omitted for a single recording. */
    onup?: (() => void) | undefined;
    onopenfinder?: (tag: string) => void;
    onhidden?: (panel: HiddenPanel | null) => void;
  } = $props();
  const reader = useReader();

  let stage = $state<MediaStage>();
  let now = $state<string | null>(null);
  const surface = createNoteSurface({
    annotations: () => annotations,
    textOf: transcriptTextOf,
    eyebrow: () => object.label,
    get onopenfinder() { return onopenfinder; },
    onSelect: (id) => stage?.playNote(id),
  });
  $effect(() => { if (initialSelected) surface.selected = initialSelected; });
  const groups = $derived(recordingGroups(annotations, readings, session.chosen));
  // A recording with nothing written about it is the player alone.
  const says = (r: RightsFields | undefined) => !!(r?.requiredStatement?.value || r?.rights || r?.metadata?.length);
  const hasPanel = $derived(!!items || !!object.summary || annotations.length > 0 || readings.length > 0 || says(rights));
  const titled = $derived(!hasPanel || object.mediaType !== "video");

  function onkey(e: KeyboardEvent) {
    if (surface.lightbox || e.key !== "Escape") return; // the lightbox has its own Escape
    if (surface.selected !== null) surface.close();
    else if (onup) onup();
    else return;
    e.preventDefault();
  }
</script>

<svelte:window onkeydown={reader.keys(onkey)} />

<div class="player" class:stacked={reader.stacked} class:steps={!!items}>
  <main>
    <!-- The name, the player and the map of the notes are one group. A film is a picture: its name is in the panel. -->
    {#if titled}<h1 dir="auto" use:arrive={arriving}>{object.label}</h1>{/if}
    <MediaStage bind:this={stage} bind:now {object} {annotations} marks={noteMarks(groups, readings)} {surface} {initialSelected} {initialSeek} {onlocus} />
  </main>
  {#if hasPanel}<Panel {slug} label="notes" note={surface.selected} steps={items} {onhidden}>
    <PanelHead title={titled ? undefined : object.label} {items} {surface} notes={annotations.length} elsewhere={session.noneHere(object.id)} {arriving}>
      {#snippet controls()}<NoteControls {session} {surface} {readings} {groups} objectId={object.id} />{/snippet}
    </PanelHead>
    <NoteList {groups} {surface} {readings} item={object} {now} />
    <ItemFacts what="recording" summary={object.summary} {rights} />
  </Panel>{/if}
</div>
{#if surface.lightbox}<NoteLightbox {...surface.lightbox} onclose={surface.closeLightbox} />{/if}

<style>
  .player { display: flex; height: 100%; min-height: 0; background: var(--surface-canvas); }
  main { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
  h1:focus:not(:focus-visible) { outline: none; }
  h1:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
  h1 { margin: 0; padding: var(--space-4) var(--space-4) 0; font-family: var(--font-heading); word-spacing: 0.08em; font-size: var(--text-lede); font-weight: 400; color: var(--ink-canvas-primary); }
</style>
