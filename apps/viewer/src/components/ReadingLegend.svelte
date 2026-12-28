<script lang="ts">
  // The Reading legend (ADR-0007 / Q2 / Q16): a radio of the exhibit's competing
  // interpretive passes. Base-only by default (no camp privileged — scholarly-honest); selecting a
  // reading overlays its (colour-coded) notes on the always-visible base. Docked at the leading end of the
  // host's chrome bar; the active reading's prose lives in ReadingWallText.
  import { readingMarkerStyle } from "@render/core";
  import type { Reading } from "@render/core";
  import { BASE_COLOUR } from "../reading-colour.js";
  import { visibleReadings } from "../reading-walltext.js";

  let { readings, active, onselect, hidden = false, onhiddenchange, count, oninfo }: {
    readings: Reading[];
    active: string | null;
    onselect: (id: string | null) => void;
    /** Hide-all (declutter): when true, the canvas draws no markers — useful on a dense map to read the
     *  basemap itself. Orthogonal to which reading is active; picking any layer below restores them. */
    hidden?: boolean;
    onhiddenchange?: (hidden: boolean) => void;
    /** Per-layer note count on the CURRENT object (id = null → General/base notes; else a reading's id).
     *  Optional — omitted ⇒ no counts render. The host re-mints it per active object so counts stay live. */
    count?: (id: string | null) => number;
    /** Reopen the active reading's wall text (its full voice) — the (i) beside the radios. Gated on the
     *  handler like `onhiddenchange` below: a host that doesn't wire it ships no dead door. */
    oninfo?: () => void;
  } = $props();

  // Picking a layer always means "show me markers" — un-hide, then select (the approved restore path).
  const pick = (id: string | null): void => { if (hidden) onhiddenchange?.(false); onselect(id); };

  // Only readings with notes on THIS object get a chip (amendment 1, plan 2026-07-29) — except the
  // active one, whose radio state must never vanish under the reader. Logic + tests in reading-walltext.ts.
  const visible = $derived(visibleReadings(readings, active, count));

  let row = $state<HTMLElement>();
  let moreBefore = $state(false);
  let moreAfter = $state(false);
  function findHidden(): void {
    if (!row) return;
    moreBefore = row.scrollLeft > 1;
    moreAfter = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
  }
  /** Not `scrollIntoView`: that scrolls every ancestor too, and the outermost one can be a page that shows
   *  the Viewer in a frame. A name wider than the row shows its start. */
  function showChosen(el: HTMLElement): void {
    const chosen = el.querySelector('[aria-checked="true"]')?.getBoundingClientRect();
    if (!chosen) return;
    const frame = el.getBoundingClientRect();
    const edge = 4;
    const before = chosen.left - frame.left - edge;
    const after = chosen.right - frame.right + edge;
    if (before < 0) el.scrollLeft += before;
    else if (after > 0) el.scrollLeft += Math.min(before, after);
  }
  // The observer also reports once when it starts, so this covers a new choice, a new set of readings, and
  // every change of width (the window, the panel, a font that arrives late).
  $effect(() => {
    void active; void visible;
    if (!row) return;
    const el = row;
    const watch = new ResizeObserver(() => {
      showChosen(el);
      findHidden();
    });
    for (const box of [el, ...el.children]) watch.observe(box);
    return () => watch.disconnect();
  });
</script>

<!-- V47 (Archie-52a0) — the swatch IS the mark, drawn from the same `readingMarkerStyle` call the
     canvas paints with. It used to be a solid disc of the reading's colour, which the canvas never
     draws: a mark is an outline at 0.95 with an 18% fill, so the legend was promising a saturated
     block and the reader was hunting for a faint outline. Rendering it as SVG rather than
     translating the numbers into CSS is the point — fill/fill-opacity/stroke/stroke-opacity/
     stroke-width are handed over verbatim, so there is no second copy of the constants to drift.
     A square, not a circle, for the same reason: the mark vocabulary is rect and polygon. -->
{#snippet swatch(colour: string)}
  <!-- `{@const}` must be the immediate child of a BLOCK — inside the <svg> it is a parse error. -->
  {@const ms = readingMarkerStyle(colour, "normal")}
  <svg class="sw" viewBox="0 0 14 14" aria-hidden="true">
    <rect
      x="1.5" y="1.5" width="11" height="11"
      fill={ms.fill} fill-opacity={ms.fillOpacity}
      stroke={ms.stroke} stroke-opacity={ms.strokeOpacity} stroke-width={ms.strokeWidth}
    />
  </svg>
{/snippet}

{#if visible.length > 0}
  <!-- aside = complementary landmark (axe region rule: overlay content must live in a landmark) -->
  <aside class="legend" aria-label="Readings">
    <span class="title">Readings</span>
    <div bind:this={row} onscroll={findHidden} class="opts" class:dimmed={hidden} class:more-before={moreBefore} class:more-after={moreAfter} role="radiogroup" aria-label="Readings of this source">
      <button type="button" role="radio" aria-checked={active === null} class="opt" class:on={active === null && !hidden} style="--rd: {BASE_COLOUR}" onclick={() => pick(null)}>
        {@render swatch(BASE_COLOUR)}<span>General notes</span>{#if count}<span class="ct" title="{count(null)} notes on this image">{count(null)}</span>{/if}
      </button>
      {#each visible as r (r.id)}
        <button type="button" role="radio" aria-checked={active === r.id} class="opt" class:on={active === r.id && !hidden} style="--rd: {r.colour ?? BASE_COLOUR}" onclick={() => pick(r.id)}>
          {@render swatch(r.colour ?? BASE_COLOUR)}<span>{r.name}</span>{#if count}<span class="ct" title="{count(r.id)} notes on this image">{count(r.id)}</span>{/if}
        </button>
      {/each}
    </div>
    <!-- The active reading's voice moved OFF the bar: it used to be a one-line gloss clipped at 28ch
         here (`.desc`), which made the description a truncated caption. The full prose now lives in
         the wall text shown at the threshold (ReadingWallText); this (i) is the way back to it. -->
    {#if active !== null && oninfo && !hidden}
      <button type="button" class="info" onclick={() => oninfo()} aria-label="About this reading">i</button>
    {/if}
    <!-- Hide-all: a declutter toggle, separate from the layer radios (visibility ≠ which reading).

         GATED ON THE HANDLER (Archie-4524), and the gate is the point rather than defensive coding.
         This button used to render unconditionally and call `onhiddenchange?.(…)`, so a host that
         mounted the legend without wiring it would ship a control that renders, is enabled, and does
         nothing — the dead-door defect this codebase keeps finding (`MediaPlayer.svelte`'s
         `onopenfinder` gate is the same idiom, for the same reason). The AV surface is that host:
         "hide all the notes" has no honest meaning where the notes ARE the transcript you are reading
         along with, so it wires the radios and not this. Reader and NarrativeReader both pass
         `onhiddenchange`, so nothing changes for them. -->
    {#if onhiddenchange}
      <button type="button" class="hide-toggle" aria-pressed={hidden} onclick={() => onhiddenchange?.(!hidden)}>
        {hidden ? "Show notes" : "Hide all"}
      </button>
    {/if}
  </aside>
{/if}

<style>
  /* DOCKED (2026-07-26, ADR-0019's layout row) — the leading end of the host's canvas chrome bar, not
     an overlay on the image. It was `position: absolute` at the canvas's top-left, cleared below the
     fixed top bar by `--topbar-h` and capped against `100vh` so a contested object's readings could not
     grow off the bottom. None of that survives docking: a row cannot grow off anything, and the reason
     clover-iiif's header can be transparent applies here too — nothing is behind it
     (`Viewer/Viewer/Header.styled.ts:59`; the column that makes header and content siblings is
     `Wrapper` + its `"> div"` rule, `Viewer.styled.tsx:125-127`/`:138-141` — NOT `Main`, which is used
     only inside `<ViewerContent>` at `Content.tsx:128`).

     Its layout flips with its home: the radios ran as a vertical column when it was a panel, and read as
     a HORIZONTAL row of chips in a bar. Same controls, same roles, same swatches. */
  .legend {
    display: flex; align-items: center; flex-wrap: nowrap; gap: var(--space-3);
    min-width: 0; color: var(--ink-canvas-primary);
    font-family: var(--font-body), sans-serif;
  }
  .title {
    font-family: var(--font-ui), monospace; font-size: 0.65rem; font-weight: 500;
    letter-spacing: 0.18em; text-transform: uppercase;
    color: var(--ink-canvas-secondary);
  }
  /* ONE ROW, and the chips SCROLL rather than wrap. The bar's height is the entire cost of docking —
     it comes straight out of the image — so it is the number to be exact about. Measured on the
     narrative at 860px: wrapping chips made this bar 151px of a 698px stage (22%); one scrolling row
     is 34px (5%). The trade is that a reading past the right edge needs a scroll to reach, which is
     the ordinary tab-bar bargain: an edge that hides a reading fades, and the chosen one is always in view. */
  .opts { display: flex; flex: 1 1 auto; min-width: 0; flex-direction: row; flex-wrap: nowrap; align-items: center; gap: var(--space-1); overflow-x: auto; scrollbar-width: thin; transition: opacity 160ms ease; }
  .opts {
    --before: 0px; --after: 0px;
    mask-image: linear-gradient(to right, transparent, #000 var(--before), #000 calc(100% - var(--after)), transparent);
  }
  .opts.more-before { --before: var(--space-4); }
  .opts.more-after { --after: var(--space-4); }
  .opt { flex: none; white-space: nowrap; }
  /* Hidden: the layer choices recede (markers are off the canvas) but stay legible + pickable. */
  .opts.dimmed { opacity: 0.5; }
  .opt {
    display: flex; align-items: center; gap: var(--space-2); text-align: left;
    padding: var(--space-1) var(--space-2); border-radius: var(--radius-sm);
    background: transparent; border: none; color: var(--ink-canvas-secondary); cursor: pointer;
    font: inherit; font-family: var(--font-body), sans-serif; font-size: 0.9rem;
    transition: color 160ms ease, background 160ms ease;
  }
  .opt:hover { color: var(--ink-canvas-primary); }
  /* Selected = the reading's OWN colour (ADR-0007), a bottom rule over a neutral fill — never the
     global accent, and border-only so any user-picked hue stays AA-legible behind ink text. */
  .opt.on { color: var(--ink-canvas-primary); font-weight: 600; background: var(--surface-canvas-overlay); box-shadow: inset 0 -2px 0 var(--rd); }
  /* The swatch is a miniature of the MARK (V47) — its fill/stroke come from readingMarkerStyle, so
     nothing here may restate them. What CSS still owns is the box: a fixed square that never shrinks,
     and a hairline ring so ANY author-picked hue (incl. a pale one that vanishes on the cream pill)
     still reads as a discrete chip — the swatch is identity, so it must always be visible (#6 /
     system.md contrast rule). `overflow: visible` because the mark's stroke is centred on the rect
     edge, exactly as it is on the canvas. */
  .sw { flex: none; width: 14px; height: 14px; overflow: visible; border-radius: 2px; box-shadow: 0 0 0 1px var(--border-canvas-emphasis); }
  /* Per-layer note count on the current image — a quiet tabular figure next to the name it counts.
     Tabular nums so multi-digit counts don't jitter. */
  .ct { flex: none; font-family: var(--font-mono), monospace; font-variant-numeric: tabular-nums; font-size: 0.78rem; color: var(--ink-canvas-muted); }
  /* The (i) — reopen the active reading's wall text. A quiet circled glyph in the bar's UI voice;
     the reading's identity is the CHIP, so this stays neutral rather than taking the reading colour. */
  .info {
    flex: none; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center;
    padding: 0; cursor: pointer; background: none;
    border: 1px solid var(--border-canvas-emphasis); border-radius: 999px;
    font-family: var(--font-ui), sans-serif; font-weight: 600; font-size: 0.72rem;
    color: var(--ink-canvas-secondary);
    transition: color 160ms ease, border-color 160ms ease;
  }
  .info:hover { color: var(--ink-canvas-primary); border-color: var(--ink-canvas-secondary); }
  .info:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 1px; }
  /* Hide-all toggle — a quiet trailing action after a hairline divider, distinct from the layer radios.
     Pressed (notes hidden) flips to the rationed amber connector accent so the off-state reads. */
  .hide-toggle {
    flex: none; padding: var(--space-1) var(--space-2);
    border: none; border-left: 1px solid var(--border-canvas); background: transparent; cursor: pointer;
    text-align: left; font-family: var(--font-ui), monospace; font-size: 0.65rem; font-weight: 500;
    letter-spacing: 0.16em; text-transform: uppercase; color: var(--ink-canvas-muted);
    transition: color 160ms ease;
  }
  .hide-toggle:hover { color: var(--ink-canvas-primary); }
  .hide-toggle[aria-pressed="true"] { color: var(--accent-2); }
</style>
