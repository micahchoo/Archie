<script lang="ts">
  // The one row at the picture: how a new note gets its place, and what is needed while it is drawn. It stands above
  // the picture and never over it, and keeps its height, so the picture does not move when a tool is taken. So nothing in
  // it wraps, and the words for a tool have their room beside or in place of "Whole image". Where one line cannot hold
  // the words and the rest together, there are two lines, also with no tool in the hand.
  // On a recording the player has these acts (AvEditor).
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import type { Snippet } from "svelte";
  import { outlineByHand, type DrawTool } from "@render/mount";
  import { zoomLabel, type Reading } from "@render/core";
  import NotesInto from "./NotesInto.svelte";

  let { medium, tool, waiting, redrawing, told, readings, into, zoom, history, ontool, onwhole, onzoomin, onzoomout, onfit, oninto }: {
    medium: "image" | "map";
    /** The tool in the author's hand. Null: a press on the picture chooses a note. */
    tool: DrawTool | null;
    /** The picture has not told its size yet, so nothing can be drawn. The tool works when it has. */
    waiting: boolean;
    /** The words of the note that gets another place. Null: the next drawing makes a new note. */
    redrawing: string | null;
    /** What just came of a key, for a screen reader. Empty most of the time. */
    told: string;
    readings: readonly Reading[];
    /** The reading that a new note goes to, or BASE. */
    into: string;
    zoom: number;
    /** Undo and Redo. */
    history: Snippet;
    ontool: (tool: DrawTool | null) => void;
    onwhole: () => void;
    onzoomin: () => void;
    onzoomout: () => void;
    /** Show the whole picture again. */
    onfit: () => void;
    oninto: (reading: string) => void;
  } = $props();

  const TOOLS = [["rectangle", "Box", icon.square], ["polygon", "Outline", icon.pentagon]] as const;
  /** A tablet or a phone: no Esc and no wheel. A computer with both has a mouse, and its words. */
  const touch = window.matchMedia("(pointer: coarse)").matches;
  /** What the tool in the hand needs. `key` is seen only, and on a phone not even that: the picture's own name tells of the key when Tab comes to it. */
  const need = $derived.by((): { how: string; key: string; end: string } | null => {
    if (!tool) return null;
    if (waiting) return { how: `Wait for the ${medium}…`, key: "", end: "" };
    const move = " Two fingers move the picture.";
    if (tool === "rectangle" && touch) return { how: `Draw a box${redrawing === null ? "" : ` for “${redrawing}”`}.${move}`, key: "", end: redrawing === null ? " Tap Box to stop." : "" };
    if (tool === "rectangle") return { how: `Draw a box on the ${medium}`, key: ", or press Enter on it", end: redrawing === null ? ". Esc to stop." : ` for “${redrawing}”.` };
    const end = `.${touch ? move : ""}${redrawing === null ? "" : ` For “${redrawing}”.`}`;
    return outlineByHand() ? { how: "Tap each corner, then the first", key: ", or draw round it", end } : { how: "Press each corner. To finish, press the first one or Enter", key: "", end };
  });
  // How far in the picture is. Whoever does not see it is told once, when the picture has come to rest, and not at each
  // step (so does ScaleCue in the reader). How a picture opens is no news. The number describes both buttons.
  const zoomId = $props.id();
  const zoomSaid = $derived(zoomLabel(zoom, medium === "map"));
  let zoomTold = $state("");
  let rest: string | undefined;
  $effect(() => {
    const now = zoomSaid, wait = setTimeout(() => {
      if (rest !== undefined && rest !== now) zoomTold = now;
      rest = now;
    }, 500);
    return () => clearTimeout(wait);
  });
</script>

<!-- Always here: a screen reader does not tell a status that comes together with its words. -->
<div class="heard" role="status">{need ? need.how + need.end : ""}</div>
<div class="heard" role="status">{told}</div>
<div class="heard" role="status">{zoomTold}</div>
<div class="mark-tools">
<div class="lines">
  <div class="line make" class:taken={tool !== null}>
    <span class="lead">{redrawing === null ? "New note" : "New place"}</span>
    {#each TOOLS as [id, name, sign] (id)}
      <button type="button" class="tool" aria-pressed={tool === id} onclick={() => ontool(tool === id ? null : id)}
        title={tool === id ? "Put it away (Esc)" : id === "rectangle" ? `Draw boxes on the ${medium} (B)` : `Trace outlines on the ${medium} (O)`}><span class="sign" aria-hidden="true"><Icon of={sign} /></span> {name}</button>
    {/each}
    {#if redrawing === null}
      <button type="button" class="tool whole" onclick={onwhole} title={`A note on all of the ${medium}, without a mark`}><span class="sign" aria-hidden="true"><Icon of={icon.scan} /></span> Whole {medium}</button>
    {/if}
    {#if need}<span class="say" class:named={redrawing !== null} class:touch aria-hidden="true">{need.how}<span class="keys">{need.key}</span>{need.end}</span>{/if}
  </div>
  <!-- The tool stays in the hand from note to note, so all that is needed between two notes stays too. -->
  <div class="line rest">
    {#if tool && redrawing !== null}
      <button type="button" class="cancel" onclick={() => ontool(null)}>Cancel <kbd>Esc</kbd></button>
    {:else}
      {#if readings.length > 0}
        <NotesInto {readings} {into} {oninto} />
      {/if}
      {@render history()}
    {/if}
    <span class="zoom" id={zoomId} aria-hidden="true">{zoomSaid}</span>
    <button type="button" class="step" onclick={onzoomout} aria-label="Zoom out" aria-describedby={zoomId} title="Zoom out">−</button>
    <button type="button" class="step" onclick={onzoomin} aria-label="Zoom in" aria-describedby={zoomId} title="Zoom in">+</button>
    <button type="button" onclick={onfit} title={`Show the whole ${medium} again`}>Fit</button>
  </div>
</div>
</div>

<style>
  .mark-tools {
    user-select: none; container: mark-tools / inline-size; flex: none; box-sizing: border-box; padding: 1px var(--space-3);
    background: var(--surface-canvas-raised); border-bottom: 1px solid var(--border-canvas); font-family: var(--font-ui); font-size: var(--text-ui-md); color: var(--ink-canvas-primary);
  }
  .lines { display: flex; }
  .line { display: flex; align-items: center; gap: var(--space-1); min-width: 0; min-height: 37px; }
  .make { flex: 1 0 auto; }
  .rest { flex: 0 1 auto; justify-content: flex-end; margin-left: var(--space-2); }
  .lead { flex: none; margin-right: var(--space-1); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
  button { flex: none; min-height: 32px; padding: 0 var(--space-2); font: inherit; white-space: nowrap; color: inherit; background: none; border: 1px solid transparent; border-radius: var(--radius-sm); cursor: pointer; }
  button:hover:not(:disabled) { background: var(--surface-canvas-overlay); }
  .tool { font-weight: 600; }
  /* In the hand. The darker amber carries the light text at AA. */
  .tool[aria-pressed="true"], .tool[aria-pressed="true"]:hover { background: var(--accent-2-paper-hover); color: var(--ink-on-accent); }
  /* The system's colours make a transparent line visible, so each tool would look like the one in the hand. */
  @media (forced-colors: active) {
    button { border-color: Canvas; }
    .tool[aria-pressed="true"], .tool[aria-pressed="true"]:hover { forced-color-adjust: none; background: Highlight; color: HighlightText; border-color: Highlight; outline-color: CanvasText; }
  }
  /* It takes the room that is left, and asks for no more than two lines need: a long text would push the rest away. */
  .say { flex: 1 0 0; min-width: 11.5rem; contain: inline-size; margin-left: var(--space-1); font-size: var(--text-ui-sm); line-height: 1.3; color: var(--ink-canvas-secondary); overflow-wrap: anywhere; }
  /* The words of a note can be many, and stand last. A screen reader gets them all. */
  .named { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .heard { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .cancel { border-color: var(--border-canvas-emphasis); }
  kbd { margin-left: var(--space-1); font-family: var(--font-mono); font-size: 0.7rem; color: var(--ink-canvas-secondary); }
  .step { min-width: 32px; padding: 0; font-size: 1.15rem; line-height: 1; }
  .zoom { margin-inline: var(--space-2) var(--space-1); font-size: var(--text-ui-xs); font-variant-numeric: tabular-nums; color: var(--ink-canvas-secondary); white-space: nowrap; }
  /* What gives way first is what the picture shows anyway. The name of a reading is cut before anything goes. */
  @container mark-tools (max-width: 58rem) { .lead, .zoom, .sign { display: none; } }
  @container mark-tools (max-width: 48rem) { .taken .whole { display: none; } }
  @container mark-tools (max-width: 40rem) { .make > button { padding-inline: 6px; } }
  @container mark-tools (max-width: 35rem) {
    .touch .keys { display: none; }
    .lines { flex-direction: column; }
    .rest { margin-left: 0; }
    .say { min-width: 0; }
  }
</style>
