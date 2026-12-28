<script lang="ts">
/**
 * @surface canvas
 * @composes Canvas (image, map), AvEditor (sound, video)
 * @variants showing, setting the view, no item, item removed; read-only
 * @constraint the only viewer on the narrative page: it changes what it shows, and never multiplies
 */
  // The item that the section at work shows, as a visitor sees it, and the controls that change it.
  import { tick, untrack } from "svelte";
  import { formatClock, fragmentSelector, mediaFragmentValue, parseTimeFragment, timeFragmentValue, type Section, type W3CAnnotation } from "@render/core";
  import type { MarkerStyle, NativeFetch, SmallPicture } from "@render/mount";
  import type { ObjectMeta } from "./store.js";
  import { isAsset, ASSET_PREFIX } from "./store.js";
  import { lazyComponent } from "./lazy.svelte.js";
  import { serializePlace } from "./place.js";

  export interface StageMedia {
    /** The item that all of this is of. It follows the section a moment later. */
    objectId: string;
    ready: boolean;
    source: string;
    /** What the canvas shows until the picture is here. */
    small: SmallPicture | undefined;
    canvasId: string;
    annotations: W3CAnnotation[];
    marks: { id: string; colour: string; label: string }[];
    styleOf: (id: string) => MarkerStyle | undefined;
    nativeFetch: NativeFetch | undefined;
  }

  let { slug, section, number, item, media, canWrite, canChange, onsetview, onwhole, onchangeitem }: {
    slug: string;
    section: Pick<Section, "id" | "objectId" | "start" | "title">;
    number: number;
    /** Undefined when the item was removed from the exhibit. */
    item: ObjectMeta | undefined;
    media: StageMedia;
    canWrite: boolean;
    /** There is another item to choose. */
    canChange: boolean;
    onsetview: (start: string) => void;
    onwhole: () => void;
    onchangeitem: () => void;
  } = $props();

  const CanvasLazy = lazyComponent(() => import("@render/svelte/Canvas.svelte"));
  const AvEditorLazy = lazyComponent(() => import("./AvEditor.svelte"));

  const ready = $derived(media.ready && media.objectId === item?.id);
  const isAv = $derived(item?.mediaType === "sound" || item?.mediaType === "video");
  const kind = $derived(isAv ? "recording" : item?.tileSource?.kind === "xyz" ? "map" : "image");
  const view = $derived.by(() => {
    if (!section.start) return `Whole ${kind}`;
    if (!isAv) return `Part of the ${kind}, in the frame`;
    const t = parseTimeFragment(section.start);
    return t ? `${formatClock(t.start)} – ${formatClock(t.end ?? t.start)}` : "A moment";
  });

  let settingId = $state<string | null>(null);
  const setting = $derived(canWrite && settingId === section.id);
  let moving = $state(false); // in that mode: a drag moves the picture, and does not draw a box
  let whole = $state(true); // all of the picture is on the screen
  let canvas = $state<{ viewRegion: () => string | null } | null>(null);
  let av = $state<{ moment: (at?: number) => { start: number; end: number } } | null>(null);
  let root = $state<HTMLElement>();

  // The canvas fits a region and cuts it to the size of the image, so one that is larger than any image is all of it.
  const ALL = "xywh=0,0,1000000000,1000000000";
  let moved = $state(false); // by the author's hand, since the section's view was shown
  let atAll = $state(false);
  const focus = $derived(setting && atAll ? ALL : (section.start ?? ALL));
  $effect(() => { void section.id; void section.start; void section.objectId; untrack(() => { moved = false; }); });

  function startSetting() {
    // A close view leaves no room to draw a larger one. But the author who has moved the image is looking at what to show.
    atAll = !moved;
    settingId = section.id;
    moving = false;
    void focusButton("[data-stop-setting]");
  }
  export function stopSetting(): boolean {
    if (!setting) return false;
    settingId = null;
    void focusButton("[data-set-view]");
    return true;
  }
  /** The button that was pressed is gone, and the keyboard must not start again at the top of the page. */
  async function focusButton(selector: string) {
    await tick();
    root?.querySelector<HTMLElement>(selector)?.focus();
  }
  let drawn = $state(0); // the box that the author drew is not a note: a new list of notes takes it off the canvas
  function set(start: string | null | undefined) {
    stopSetting();
    drawn++;
    if (start) onsetview(start);
    else if (start === null) onwhole();
  }

  // --- What is drawn on the item ---
  // The notes are not part of what a section shows, and look like its view. They come when the author asks.
  let notesOn = $state(false);
  const notes = $derived(notesOn ? media.annotations : []);
  // The view, as a mark that nobody sees: the canvas tells where a mark is on the screen, and the frame goes there.
  const VIEW = "archie:section-view";
  const viewMark = $derived<W3CAnnotation[]>(!section.start || isAv ? [] : [{
    "@context": "http://www.w3.org/ns/anno.jsonld", id: VIEW, type: "Annotation", body: [],
    target: { type: "SpecificResource", source: media.canvasId, selector: fragmentSelector(section.start) },
  } as unknown as W3CAnnotation]);
  const annotations = $derived((void drawn, [...notes, ...viewMark]));
  const HIDDEN: MarkerStyle = { fillOpacity: 0, strokeOpacity: 0, strokeWidth: 0 };
  const styleOf = $derived((id: string) => (id === VIEW ? HIDDEN : media.styleOf(id)));
  let picture = $state(false);
  let measured = $state(false); // what is on the screen is a known part of the picture
  let waiting = $state(true); // for the picture: nothing can be drawn on it yet
  let mediaBox = $state<HTMLElement>();
  let frame = $state<{ left: number; top: number; width: number; height: number } | null>(null);
  function onRects(rects: Record<string, { left: number; top: number; right: number; bottom: number } | null>) {
    const at = rects[VIEW], box = mediaBox?.getBoundingClientRect();
    frame = at && box ? { left: at.left - box.left, top: at.top - box.top, width: at.right - at.left, height: at.bottom - at.top } : null;
  }
  $effect(() => { if (viewMark.length === 0) frame = null; });
  function onMoment(start: number, end?: number, box?: { x: number; y: number; w: number; h: number }) {
    const time = end === undefined ? av!.moment(start) : { start, end };
    set(box ? mediaFragmentValue({ time, box, unit: "percent" }) : timeFragmentValue(time.start, time.end));
  }
</script>

<section class="stage" aria-label={`What section ${number} shows`} bind:this={root}>
  <div class="bar" role="group" aria-label="View and item">
    {#if setting}
      <p class="ask" role="status">{isAv ? "Mark the part that this section plays." : waiting ? `Wait for the ${kind}…` : moving ? `Zoom and drag until you see what this section shows.` : `Drag a box around what this section shows, or zoom to it.`}</p>
      {#if !isAv}
        <button type="button" class="act" aria-pressed={moving} onclick={() => (moving = !moving)}>Move the {kind}</button>
        <button type="button" class="act" disabled={!measured} onclick={() => set(canvas?.viewRegion())}>{whole ? `Use the whole ${kind}` : "Use what is on screen"}</button>
      {/if}
      <button type="button" class="act quiet" data-stop-setting onclick={stopSetting}>Cancel</button>
    {:else}
      <p class="what">
        {#if item}<a class="name" href={serializePlace({ kind: "editor", slug, objectId: item.id })} title="Open this item and its notes">{item.label}</a> <span class="view">{view}</span>
        {:else}<span class="name">Media item removed</span>{/if}
      </p>
      {#if canWrite}
        {#if item}
          <button type="button" class="act" data-set-view onclick={startSetting}>{isAv ? "Set the moment" : "Set the view"}</button>
        {/if}
        {#if canChange}
          <button type="button" class="act" onclick={onchangeitem}>{!item ? "Choose an item" : kind === "image" ? "Change image" : "Change item"}</button>
        {/if}
        {#if item && section.start}<button type="button" class="act quiet" onclick={() => set(null)}>Show whole {kind}</button>{/if}
      {/if}
      {#if ready && media.annotations.length > 0}
        <button type="button" class="act quiet" onclick={() => (notesOn = !notesOn)}>{notesOn ? "Hide notes" : `Show ${media.annotations.length === 1 ? "1 note" : `${media.annotations.length} notes`}`}</button>
      {/if}
    {/if}
  </div>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="media" class:setting bind:this={mediaBox} onwheelcapture={() => (moved = true)} onpointerdowncapture={() => (moved = true)} onkeydowncapture={() => (moved = true)}>
    {#if !item}
      <p class="none">The item that this section showed is no longer in the exhibit. The text is still here.</p>
    {:else if !ready}
      <p class="none">Loading…</p>
    {:else if isAv}
      {#key media.canvasId}
        {#if AvEditorLazy.current}
          <AvEditorLazy.current bind:this={av} source={media.source} mediaType={item.mediaType} {slug} objectId={item.id}
            assetName={isAsset(item.source) ? item.source.slice(ASSET_PREFIX.length) : null}
            annotations={notes} marks={notesOn ? media.marks : []} purpose={setting ? "moment" : "play"} oncreate={onMoment}
            section={{ title: section.title || `Section ${number}`, ...(section.start ? { start: section.start } : {}) }} />
        {:else}{@render loading(AvEditorLazy)}{/if}
      {/key}
    {:else}
      {#key media.canvasId}
        {#if CanvasLazy.current}
          <CanvasLazy.current bind:this={canvas} source={media.source} small={media.small} canvasId={media.canvasId} {annotations} {focus} {styleOf} rectIds={[VIEW]} onmarkerrects={onRects} onpicture={(here) => (picture = here)} onmeasured={(known) => (measured = known)} onwaiting={(on) => (waiting = on)} onzoom={() => (whole = canvas?.viewRegion() == null)}
            {...item.tileSource ? { tileSource: item.tileSource } : {}} {...media.nativeFetch ? { nativeFetch: media.nativeFetch } : {}}
            drawing={setting && !moving} oncreate={(a) => set((a.target as { selector?: { value?: string } }).selector?.value)} />
        {:else}{@render loading(CanvasLazy)}{/if}
      {/key}
      {#if frame && picture && !setting}<div class="view-frame" aria-hidden="true"><div style={`left:${frame.left}px;top:${frame.top}px;width:${frame.width}px;height:${frame.height}px`}></div></div>{/if}
      {#if item.tileSource?.kind === "xyz" && item.tileSource.attribution}<p class="attribution">{item.tileSource.attribution}</p>{/if}
    {/if}
  </div>
</section>

{#snippet loading(part: { readonly failed: boolean })}
  <p class="none">{part.failed ? "This part of Archie didn't load. Reload to try again." : "Loading…"}</p>
{/snippet}

<style>
  .stage { display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100%; background: var(--surface-canvas); }
  .bar { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); min-height: 36px; padding: var(--space-2) var(--space-4); background: var(--surface-canvas-raised); border-bottom: 1px solid var(--border-canvas); }
  .bar p { flex: 1 0 100%; min-width: 0; margin: 0; font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.35; color: var(--ink-canvas-primary); overflow-wrap: anywhere; }
  a.name { color: inherit; text-decoration-thickness: 1px; text-underline-offset: 0.2em; }
  .view { margin-left: var(--space-2); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
  .act { flex: none; min-height: 32px; cursor: pointer; padding: 0 var(--space-3); font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 500; color: var(--ink-canvas-primary); background: var(--surface-canvas); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); transition: border-color 120ms ease; }
  .act:disabled { opacity: 0.5; cursor: default; }
  .act:not(:disabled):hover { border-color: var(--accent-2); }
  .act[aria-pressed="true"] { color: var(--ink-on-accent); background: var(--accent-2-paper-hover); }
  .act.quiet { padding-inline: var(--space-1); background: none; border-color: transparent; text-decoration: underline; text-underline-offset: 0.2em; }
  .media { position: relative; flex: 1; min-height: 0; }
  .media.setting { outline: 3px solid var(--accent-2); outline-offset: -3px; }
  .media :global(.av) { height: 100%; box-sizing: border-box; }
  /* What is outside the view is dimmed. A visitor sees the view as large as it fits. */
  .view-frame { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
  .view-frame div { position: absolute; box-sizing: border-box; outline: 3px solid var(--accent-2); box-shadow: 0 0 0 200vmax rgb(20 28 22 / 0.5), inset 0 0 0 1px #fff; }
  .none { display: flex; align-items: center; justify-content: center; height: 100%; margin: 0; padding: var(--space-5); box-sizing: border-box; text-align: center; font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.6; color: var(--ink-canvas-secondary); }
  .attribution { position: absolute; right: 0; bottom: 0; margin: 0; padding: 2px var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-canvas-secondary); background: var(--surface-canvas-raised); }
  @media (max-width: 760px) { .act.quiet { padding-inline: 0; } }
  @media (pointer: coarse) { .act { min-height: 44px; } }
</style>
