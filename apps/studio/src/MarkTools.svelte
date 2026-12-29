<script lang="ts">
  // The one row at the picture: how a new note gets its place, and what is needed while it is drawn. It stands above
  // the picture and never over it, and keeps its height, so the picture does not move when a tool is taken.
  // On a recording the player has these acts (AvEditor).
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import type { Snippet } from "svelte";
  import { formatZoomRatio, outlineByDragging, type DrawTool } from "@render/mount";
  import type { Reading } from "@render/core";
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
  /** What the tool in the hand needs. `key` is seen only: the picture's own name tells of the key when Tab comes to it. */
  const need = $derived.by((): { how: string; key: string; end: string } | null => {
    if (!tool) return null;
    if (waiting) return { how: `Wait for the ${medium}…`, key: "", end: "" };
    if (tool === "rectangle") return { how: `Draw a box on the ${medium}`, key: ", or press Enter on it", end: redrawing === null ? ". Esc to stop." : ` for “${redrawing}”.` };
    return { how: `${outlineByDragging() ? "Drag corner to corner, back to the first" : "Press each corner. To finish, press the first one or Enter"}.`, key: "", end: redrawing === null ? "" : ` For “${redrawing}”.` };
  });
  // How far in the picture is. Whoever does not see it is told once, when the picture has come to rest, and not at each
  // step (so does ScaleCue in the reader). How a picture opens is no news. The number describes both buttons.
  const zoomId = $props.id();
  const zoomSaid = $derived(`Zoom ${formatZoomRatio(zoom)}`);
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
<div class="mark-tools" class:outlining={tool === "polygon" && redrawing === null} class:waiting={tool !== null && waiting}>
  <span class="lead">{redrawing === null ? "New note" : "New place"}</span>
  {#each TOOLS as [id, name, sign] (id)}
    <button type="button" class="tool" aria-pressed={tool === id} onclick={() => ontool(tool === id ? null : id)}
      title={tool === id ? "Put it away (Esc)" : id === "rectangle" ? `Draw boxes on the ${medium} (B)` : `Trace outlines on the ${medium} (O)`}><span class="sign" aria-hidden="true"><Icon of={sign} /></span> {name}</button>
  {/each}
  {#snippet say()}<span class="say" aria-hidden="true">{need?.how}<span class="keys">{need?.key}</span>{need?.end}</span>{/snippet}
  {#if tool && redrawing !== null}
    {@render say()}
    <button type="button" class="cancel" onclick={() => ontool(null)}>Cancel <kbd>Esc</kbd></button>
  {:else}
    <!-- The tool stays in the hand from note to note, so all that is needed between two notes stays too. -->
    <button type="button" class="tool whole" onclick={onwhole} title={`A note on all of the ${medium}, without a mark`}><span class="sign" aria-hidden="true"><Icon of={icon.scan} /></span> Whole {medium}</button>
    {#if readings.length > 0}
      <NotesInto {readings} {into} {oninto} />
    {/if}
    {#if tool}{@render say()}{/if}
    <span class="rest">
      {@render history()}
      <span class="zoom" id={zoomId} aria-hidden="true">{zoomSaid}</span>
      <button type="button" class="step" onclick={onzoomout} aria-label="Zoom out" aria-describedby={zoomId} title="Zoom out">−</button>
      <button type="button" class="step" onclick={onzoomin} aria-label="Zoom in" aria-describedby={zoomId} title="Zoom in">+</button>
      <button type="button" onclick={onfit} title={`Show the whole ${medium} again`}>Fit</button>
    </span>
  {/if}
</div>

<style>
  .mark-tools {
    user-select: none; container: mark-tools / inline-size; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1); flex: none; min-height: 40px; box-sizing: border-box; padding: 1px var(--space-3);
    background: var(--surface-canvas-raised); border-bottom: 1px solid var(--border-canvas); font-family: var(--font-ui); font-size: var(--text-ui-md); color: var(--ink-canvas-primary);
  }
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
  .outlining :is(.whole, .zoom) { display: none; } /* how an outline ends takes more words */
  /* A basis, or a long text would go to a line of its own while there is room beside the tools. */
  .say { flex: 1 1 8rem; color: var(--ink-canvas-secondary); min-width: 0; margin-left: var(--space-2); font-size: var(--text-ui-sm); line-height: 1.3; } /* two lines have room in the row */
  .heard { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  @media (pointer: coarse) { .keys { display: none; } }
  .cancel { border-color: var(--border-canvas-emphasis); }
  kbd { margin-left: var(--space-1); font-family: var(--font-mono); font-size: 0.7rem; color: var(--ink-canvas-secondary); }
  .rest { flex: none; display: flex; align-items: center; margin-left: auto; }
  .step { min-width: 32px; padding: 0; font-size: 1.15rem; line-height: 1; }
  .zoom { margin-inline: var(--space-2) var(--space-1); font-size: var(--text-ui-xs); font-variant-numeric: tabular-nums; color: var(--ink-canvas-secondary); white-space: nowrap; }
  /* The container is the row itself, so its children answer. What gives way first is what the picture shows anyway. */
  @container mark-tools (max-width: 44rem) { .zoom, .sign, .mark-tools:not(.outlining, .waiting) > .say:not(:has(~ .cancel)) { display: none; } .lead:has(~ :global(.into)) { display: none; } } /* the reading needs that room for its name */
  /* With the name of a reading in the row these widths are as narrow. The row must not get higher, or the picture moves. */
  @container mark-tools (max-width: 64rem) { .mark-tools:has(> :global(.into)) .keys { display: none; } }
  @container mark-tools (max-width: 58rem) { .mark-tools:has(> :global(.into)) :is(.lead, .zoom, .sign) { display: none; } }
  @container mark-tools (max-width: 49rem) { .mark-tools:not(.outlining, .waiting):has(> :global(.into)) .say, :is(.outlining, .waiting) > :global(.into) { display: none; } }
  @container mark-tools (max-width: 34rem) {
    .lead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .cancel { margin-left: auto; }
    :is(.outlining, .waiting) > :is(.whole, .rest, :global(.into)) { display: none; } /* these words matter more */
    .mark-tools:has(> :global(.into)) .step { display: none; } /* a phone has no room for both, and its fingers zoom */
    .mark-tools > button { padding-inline: 6px; }
  }
</style>
