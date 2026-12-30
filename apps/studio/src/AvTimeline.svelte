<script lang="ts">
/**
 * @surface canvas
 * @composes av-annotation
 */
  // The time map of a recording: a scale, one bar for each timed note, and the playhead. The waveform of an
  // audio recording is its first row, so one place on the page is one time in every row.
  // Prior art: Audacity's label track (a waveform, its labels below, one ruler for both).
  import type { Snippet } from "svelte";
  import { formatClock, noteRows, NUMBERED_BAR, PLAIN_BAR, type MarkerPin } from "@render/core";
  import { scaleTimes } from "./av-timeline.js";

  interface TimedNote { id: string; start: number; end: number; label: string; colour: string; pin?: MarkerPin | undefined }
  let {
    duration,
    currentTime,
    notes,
    selected,
    marked,
    section,
    onselect,
    onseek,
    ontime,
    waveform,
  }: {
    /** Seconds; 0 until it is known. */
    duration: number;
    currentTime: number;
    /** In time order. */
    notes: readonly TimedNote[];
    selected: string | null;
    /** The stretch that the next note will cover, once its start is marked. */
    marked: { start: number; end: number } | null;
    /** The stretch that the open section of the story shows. */
    section: { start: number; end: number; title: string } | null;
    onselect: (note: TimedNote) => void;
    onseek: (time: number) => void;
    /** Another start or end for the selected note. Absent when it cannot change. */
    ontime?: ((time: { start: number; end: number }) => void) | undefined;
    waveform?: Snippet;
  } = $props();

  // A finger hits a bar of 24 px (WCAG 2.5.8), and 44 px, the size of our other buttons, would lie over the next bar and
  // over Play. So with a finger every bar keeps that size, and many rows scroll in the height that they have.
  const finger = matchMedia("(pointer: coarse)").matches;
  const LABEL_FITS = 96; // px: below this a label is only its first letters
  const ROWS_HEIGHT = 104; // px: with many overlaps the rows get lower, the recording does not
  let width = $state(0);

  const at = (t: number) => Math.max(0, Math.min(100, (t / duration) * 100));
  const narrowest = $derived(Math.max(finger ? 24 : 0, notes.some((n) => n.pin) ? NUMBERED_BAR : PLAIN_BAR));
  const px = (n: TimedNote) => ((Math.min(n.end, duration) - n.start) / duration) * width;
  const place = (r: { start: number; end: number }) => `left:${at(r.start)}%;width:${at(r.end) - at(r.start)}%`;
  const rows = $derived(noteRows(notes, width ? (narrowest * duration) / width : 0, duration || undefined));
  const rowCount = $derived(Math.max(1, ...rows.map((r) => r + 1)));
  const rowHeight = $derived(finger ? 26 : Math.min(26, ROWS_HEIGHT / rowCount));
  const times = $derived(scaleTimes(duration, width / 72));
  const selectedNote = $derived.by(() => { const n = notes.find((n) => n.id === selected); return n && pulled ? { ...n, ...pulled.to } : n; });

  // The two ends of the selected stretch. Prior art: Audacity, where a label is made longer by a pull at its end.
  // One change for one pull, or for one key that is held; Escape gives it up (outline-handles.ts of @render/mount).
  const SHORTEST = 0.1; // seconds, as for a new stretch
  type Edge = "start" | "end";
  let axis = $state<HTMLElement>();
  let rowsBox = $state(0);
  let pulled = $state<{ edge: Edge; to: { start: number; end: number } } | null>(null);
  $effect(() => { void selected; pulled = null; });
  function moveEdge(edge: Edge, t: number) {
    const { start, end } = selectedNote!, at = Math.round(t * 100) / 100;
    // Past the end of a shorter file that took the place of the first one: the end comes back, and brings the start along.
    const from = Math.min(start, Math.max(0, duration - SHORTEST));
    pulled = { edge, to: edge === "start" ? { start: Math.max(0, Math.min(at, end - SHORTEST)), end } : { start: from, end: Math.min(duration, Math.max(at, from + SHORTEST)) } };
  }
  function giveEdge() {
    const to = pulled?.to;
    pulled = null;
    if (to) ontime?.(to);
  }
  function holdEdge(edge: Edge, e: PointerEvent & { currentTarget: HTMLElement }) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const line = axis!.getBoundingClientRect();
    held = { edge, dx: line.left + (at(selectedNote![edge]) / 100) * width - e.clientX };
  }
  let held: { edge: Edge; dx: number } | null = null;
  function pullEdge(edge: Edge, e: PointerEvent) {
    if (held?.edge === edge) moveEdge(edge, ((e.clientX + held.dx - axis!.getBoundingClientRect().left) / width) * duration);
  }
  function dropEdge() { held = null; giveEdge(); }
  function escapeEdge(e: KeyboardEvent) {
    if (e.key !== "Escape" || !pulled) return;
    e.preventDefault();
    e.stopImmediatePropagation(); // it would close the note
    held = pulled = null;
  }
  function onEdgeKey(edge: Edge, e: KeyboardEvent) {
    const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (by === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation(); // the recording has these keys too
    moveEdge(edge, selectedNote![edge] + by);
  }

  function seekAt(e: MouseEvent & { currentTarget: HTMLElement }) {
    if (!duration) return;
    const r = e.currentTarget.getBoundingClientRect();
    onseek(Math.max(0, Math.min(duration, ((e.clientX - r.left) / r.width) * duration)));
  }

  // Seconds for each key, as APG's media seek slider has them, with its steps made five seconds: the step of the players
  // that browsers and YouTube have. The other arrow keys of a recording go from note to note, so these stop here.
  const STEPS: Record<string, number> = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 60, PageDown: -60, Home: -Infinity, End: Infinity };
  function onScaleKey(e: KeyboardEvent) {
    const by = STEPS[e.key];
    if (by === undefined || !duration || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    onseek(Math.max(0, Math.min(duration, currentTime + by)));
  }
</script>

<svelte:window onkeydowncapture={escapeEdge} />

<div class="timeline" class:fill={waveform}>
  <div class="axis" bind:this={axis} bind:clientWidth={width}>
    {@render waveform?.()}
    <div class="scale" role="slider" aria-label="Place in the recording" tabindex={duration ? 0 : -1} aria-disabled={!duration}
      aria-valuemin="0" aria-valuemax={Math.floor(duration)} aria-valuenow={Math.floor(currentTime)} aria-valuetext={`${formatClock(currentTime)} of ${formatClock(duration)}`}
      title="Go to a time. The arrow keys go five seconds, Page Up and Page Down one minute" onclick={seekAt} onkeydown={onScaleKey}>
      {#each times as t (t)}
        <span class="tick" style:left={`${at(t)}%`}>{#if (1 - t / duration) * width > 40}{formatClock(t)}{/if}</span>
      {/each}
    </div>
    <div role="group" aria-label="Notes timeline" class="all-rows" bind:clientHeight={rowsBox} style:max-height={`${ROWS_HEIGHT}px`}>
      <div class="rows" role="presentation" style:height={`${rowCount * rowHeight}px`} onclick={seekAt}>
      {#if duration}
        {#each notes as n, i (n.id)}
          {@const labelled = px(n) >= LABEL_FITS && rowHeight >= 20}
          <button type="button" class="bar" class:labelled class:sel={n.id === selected} aria-pressed={n.id === selected}
            style={`left:min(${at(n.start)}%, calc(100% - ${narrowest}px));width:max(${narrowest}px, ${at(n.end) - at(n.start)}%);top:${rows[i]! * rowHeight}px;height:${rowHeight - 2}px;--note:${n.colour}`}
            title={`${formatClock(n.start)}–${formatClock(n.end)} · ${n.label}`}
            aria-label={`${n.label}, ${formatClock(n.start)} to ${formatClock(n.end)}`}
            onclick={(e) => { e.stopPropagation(); onselect(n); }}>{#if n.pin && rowHeight >= 14}<b aria-hidden="true">{n.pin.text}</b>{/if}{#if labelled}<bdi>{n.label}</bdi>{/if}</button>
        {/each}
      {/if}
      </div>
    </div>
    {#if duration}
      <div class="marks">
        {#if section}
          <div class="stretch section" style={place(section)}><span dir="auto" class:end={at(section.start) > 60}>{section.title}</span></div>
        {/if}
        {#if selectedNote}<div class="stretch selected" style={`${place(selectedNote)};--note:${selectedNote.colour}`}></div>{/if}
        {#if marked}<div class="stretch marked" style={place(marked)}></div>{/if}
        {#if selectedNote && ontime}
          <!-- Not over the rows: there a finger presses the notes beside this one. -->
          <div class="edges" style:bottom={`${rowsBox}px`}>
            {#each ["start", "end"] as const as edge (edge)}
              <div class={`edge ${edge}`} role="slider" tabindex="0" aria-label={edge === "start" ? "Start of the note" : "End of the note"} title={`Pull it, or press an arrow key, to change the ${edge}`}
                aria-valuemin="0" aria-valuemax={Math.floor(duration)} aria-valuenow={Math.floor(selectedNote[edge])} aria-valuetext={formatClock(selectedNote[edge])}
                style:left={`${at(selectedNote[edge])}%`} style:--note={selectedNote.colour} onmousedown={(e) => e.preventDefault()}
                onpointerdown={(e) => holdEdge(edge, e)} onpointermove={(e) => pullEdge(edge, e)} onpointerup={dropEdge} onpointercancel={() => (held = pulled = null)}
                onkeydown={(e) => onEdgeKey(edge, e)} onkeyup={(e) => { if (e.key.startsWith("Arrow")) giveEdge(); }} onblur={giveEdge}>{#if pulled?.edge === edge}<span>{formatClock(selectedNote[edge])}</span>{/if}</div>
            {/each}
          </div>
        {/if}
        <div class="playhead" style:left={`${at(currentTime)}%`}></div>
      </div>
    {/if}
  </div>
</div>

<style>
  .timeline { flex: none; display: flex; padding: var(--space-2) var(--space-5); background: var(--surface-canvas-raised); }
  .timeline.fill { flex: 1; min-height: min-content; align-items: center; } /* in a low window the editor scrolls: any lower, this lies over Play */
  .fill .axis { height: 100%; max-height: 26rem; } /* a loud recording, any higher, is a wall of bars */
  .axis { position: relative; flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .scale { flex: none; position: relative; height: 1.375rem; cursor: pointer; }
  .tick { position: absolute; top: 0; bottom: 0; padding-left: var(--space-1); border-left: 1px solid var(--border-canvas-emphasis); font-family: var(--font-ui); font-size: var(--text-ui-xs); font-variant-numeric: tabular-nums; line-height: 1.375rem; color: var(--ink-canvas-secondary); }
  .all-rows { overflow: hidden auto; }
  .rows { position: relative; cursor: pointer; }
  .bar { position: absolute; z-index: 1; padding: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; text-align: left; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1; color: var(--ink-canvas-primary); background: color-mix(in srgb, var(--note) 28%, var(--surface-canvas-raised)); border: 1px solid var(--note); border-radius: var(--radius); cursor: pointer; }
  .bar b { display: inline-block; min-width: 18px; text-align: center; font-variant-numeric: tabular-nums; }
  .bar.labelled b { margin-right: var(--space-1); text-align: left; min-width: 0; }
  .bar.labelled { padding: 0 var(--space-2); }
  .bar:hover { background: color-mix(in srgb, var(--note) 45%, var(--surface-canvas-raised)); }
  .bar.sel { background: color-mix(in srgb, var(--note) 45%, var(--surface-canvas-raised)); border: 2px solid var(--ink-canvas-primary); z-index: 2; }
  .bar:focus-visible { z-index: 3; }

  /* Drawn over every row, so a stretch of time reads down from the waveform to the notes. */
  .marks { position: absolute; inset: 0; pointer-events: none; }
  .stretch { position: absolute; top: 0; bottom: 0; box-sizing: border-box; }
  .stretch.selected { background: color-mix(in srgb, var(--note) 22%, transparent); border-inline: 2px solid var(--note); }
  .stretch.marked { background: var(--accent-2-muted); border-left: 2px solid var(--accent-2); }
  .stretch.section { border: 2px dashed var(--accent-2); }
  .section span { position: absolute; left: 0; top: 0; padding: 2px var(--space-2); white-space: nowrap; font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-on-accent); background: var(--accent-2); }
  .section span.end { left: auto; right: 0; }
  .edges { position: absolute; inset: 0; }
  /* More of it outside the stretch than inside, so that both ends of a short one can be taken. */
  .edge { position: absolute; z-index: 5; top: 0; bottom: 0; width: 14px; pointer-events: auto; touch-action: none; cursor: ew-resize; }
  .edge.start { margin-left: -10px; }
  .edge.end { margin-left: -4px; }
  .edge::after { content: ""; position: absolute; top: 50%; width: 6px; height: min(28px, 80%); transform: translate(-50%, -50%); box-sizing: border-box; border: 1px solid #1a1a1a; border-radius: 3px; background: var(--ink-canvas-primary); }
  .edge.start::after { left: 11px; }
  .edge.end::after { left: 3px; }
  @media (pointer: coarse) { .edge { width: 28px; } .edge.start { margin-left: -22px; } .edge.end { margin-left: -6px; } .edge.start::after { left: 23px; } .edge.end::after { left: 5px; } }
  .edge span { position: absolute; top: 0; padding: 2px var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-sm); font-variant-numeric: tabular-nums; color: var(--ink-canvas-primary); background: var(--surface-canvas-overlay); }
  .edge.start span { right: 100%; }
  .edge.end span { left: 100%; }
  .playhead { position: absolute; z-index: 4; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--ink-canvas-primary); }
</style>
