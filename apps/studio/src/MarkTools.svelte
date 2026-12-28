<script lang="ts">
  // The one row at the picture: how a new note gets its place, and what is needed while it is drawn. It stands above
  // the picture and never over it, and keeps its height, so the picture does not move when a tool is taken.
  // On a recording the player has these acts (AvEditor).
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import type { Snippet } from "svelte";
  import { formatZoomRatio, outlineByDragging, type DrawTool } from "@render/mount";
  import { readingLook, type Reading } from "@render/core";
  import NoteMark from "@render/svelte/NoteMark.svelte";
  import { BASE } from "./reading-state.svelte.js";

  let { medium, tool, waiting, redrawing, readings, into, zoom, history, ontool, onwhole, onfit, oninto }: {
    medium: "image" | "map";
    /** The tool in the author's hand. Null: a press on the picture chooses a note. */
    tool: DrawTool | null;
    /** The picture has not told its size yet, so nothing can be drawn. The tool works when it has. */
    waiting: boolean;
    /** The words of the note that gets another place. Null: the next drawing makes a new note. */
    redrawing: string | null;
    readings: readonly Reading[];
    /** The reading that a new note goes to, or BASE. */
    into: string;
    zoom: number;
    /** Undo and Redo. */
    history: Snippet;
    ontool: (tool: DrawTool | null) => void;
    onwhole: () => void;
    /** Show the whole picture again. */
    onfit: () => void;
    oninto: (reading: string) => void;
  } = $props();

  const TOOLS = [["rectangle", "Box", icon.square], ["polygon", "Outline", icon.pentagon]] as const;
</script>

<div class="mark-tools">
  <span class="lead">{redrawing === null ? "New note" : "New place"}</span>
  {#each TOOLS as [id, name, sign] (id)}
    <button type="button" class="tool" aria-pressed={tool === id} onclick={() => ontool(tool === id ? null : id)}
      title={id === "rectangle" ? `Draw a box on the ${medium}` : `Trace an outline on the ${medium}`}><span class="sign" aria-hidden="true"><Icon of={sign} /></span> {name}</button>
  {/each}
  {#if tool}
    <span class="say" role="status">{#if waiting}Wait for the {medium}…
      {:else if tool === "rectangle"}Draw a box on the {medium} for {redrawing === null ? "your new note" : `“${redrawing}”`}.
      {:else}{outlineByDragging() ? "Drag from corner to corner. To finish, end on the first one" : "Press each corner. To finish, press the first one or Enter"}.{redrawing === null ? "" : ` For “${redrawing}”.`}{/if}</span>
    <button type="button" class="cancel" onclick={() => ontool(null)}>Cancel <kbd>Esc</kbd></button>
  {:else}
    <button type="button" class="tool" onclick={onwhole} title={`A note on all of the ${medium}, without a mark`}><span class="sign" aria-hidden="true"><Icon of={icon.scan} /></span> Whole {medium}</button>
    {#if readings.length > 0}
      <label class="into" title="New notes go to this reading"><span class="in">in</span> <NoteMark look={readingLook(into, readings)} />
        <select aria-label="New notes go to" value={into} onchange={(e) => oninto(e.currentTarget.value)}>
          <option value={BASE}>General notes</option>
          {#each readings as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
        </select>
      </label>
    {/if}
    <span class="rest">
      {@render history()}
      <span class="zoom" aria-live="polite">Zoom {formatZoomRatio(zoom)}</span>
      <button type="button" disabled={Math.abs(zoom - 1) < 0.05} onclick={onfit} title={`Show the whole ${medium} again`}>Fit</button>
    </span>
  {/if}
</div>

<style>
  .mark-tools {
    container: mark-tools / inline-size; display: flex; align-items: center; gap: var(--space-1); flex: none; height: 40px; box-sizing: border-box; padding: 0 var(--space-3);
    background: var(--surface-canvas-raised); border-bottom: 1px solid var(--border-canvas); font-family: var(--font-ui); font-size: var(--text-ui-md); color: var(--ink-canvas-primary);
  }
  .lead { flex: none; margin-right: var(--space-1); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
  button { flex: none; min-height: 32px; padding: 0 var(--space-2); font: inherit; white-space: nowrap; color: inherit; background: none; border: 1px solid transparent; border-radius: var(--radius-sm); cursor: pointer; }
  button:hover:not(:disabled) { background: var(--surface-canvas-overlay); }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 1px; }
  button:disabled { opacity: 0.32; cursor: default; }
  .tool { font-weight: 600; }
  /* In the hand. The darker amber carries the light text at AA. */
  .tool[aria-pressed="true"], .tool[aria-pressed="true"]:hover { background: var(--accent-2-paper-hover); color: var(--ink-on-accent); }
  .say { flex: 0 1 auto; min-width: 0; margin-left: var(--space-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cancel { border-color: var(--border-canvas-emphasis); }
  kbd { margin-left: var(--space-1); font-family: var(--font-mono); font-size: 0.7rem; color: var(--ink-canvas-secondary); }
  .into { flex: 0 1 auto; display: flex; align-items: center; gap: var(--space-1); min-width: 0; color: var(--ink-canvas-secondary); }
  .into :global(.note-mark) { width: 18px; height: 19px; }
  select { flex: 0 1 auto; min-width: 2.5rem; max-width: 14rem; min-height: 32px; padding: 0 var(--space-1); font: inherit; color: var(--ink-canvas-primary); background: none; border: 1px solid transparent; border-radius: var(--radius-sm); text-overflow: ellipsis; cursor: pointer; }
  select:hover { background: var(--surface-canvas-overlay); }
  .rest { flex: none; display: flex; align-items: center; margin-left: auto; }
  .zoom { margin-left: var(--space-2); font-size: var(--text-ui-xs); font-variant-numeric: tabular-nums; color: var(--ink-canvas-secondary); white-space: nowrap; }
  /* The container is the row itself, so its children answer. What gives way first is what the picture shows anyway. */
  @container mark-tools (max-width: 44rem) { .zoom, .sign { display: none; } }
  @container mark-tools (max-width: 34rem) {
    .lead, .in { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    /* No room for a name that can be read: the shape alone, and the menu lies over it. */
    .into { position: relative; flex: none; justify-content: center; width: 32px; height: 32px; border-radius: var(--radius); }
    .into select { position: absolute; inset: 0; width: 100%; min-width: 0; opacity: 0; }
    .into:has(:focus-visible) { outline: 2px solid var(--accent-2); outline-offset: 1px; }
    .cancel { margin-left: auto; }
    .mark-tools > button { padding-inline: 6px; }
    .say { font-size: var(--text-ui-sm); }
  }
</style>
