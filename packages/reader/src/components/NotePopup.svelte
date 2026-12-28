<script lang="ts">
  // THE NOTE (annomea popup) — the viewer's ONE note-content renderer, at two sizes.
  //
  // Archie-c982 settled that a note has a single home. Three surfaces, three jobs: the sidebar list is
  // the INDEX (it locates, it never re-reads), this component is THE NOTE, and `ReadingSheet` is this
  // component at `size="sheet"` inside a focus-trapped shell. The sheet is not a second content surface,
  // so V64 — the expanded view carrying LESS identity than the card it came from — cannot recur: one
  // renderer cannot have two headers. Prior art: annomea's NarrativePane (ADR-0021) is ONE pane at
  // mini/half/full, and its ADR-0007 is explicit that the popup IS the note surface, popup OR drawer,
  // one at a time.
  //
  // Still ONE component across both readers (grid Reader and NarrativeReader) — the mode difference is
  // the eyebrow's CONTENT (object, vs "section · object"), which is data. Pure presentational: the HOST
  // owns selection and expand; this reflects content and calls back.
  //
  // The stepper on the card steps NOTES, the noun of its container. (Archie-01a6 removed one that stepped
  // items or sections from here: those are stepped in the top bar and over the canvas.)
  import ProseCites from "./ProseCites.svelte";
  import NoteMedia from "./NoteMedia.svelte";
  import CanvasStepper from "./CanvasStepper.svelte";
  import type { NotePlace } from "../note-surface.svelte.js";
  import { noteSurfaceName } from "../product-copy.js";
  import { focusedIn } from "../lib/focus.js";
  import { useReader } from "../reader.svelte.js";
  import type { NoteMediaItem } from "@render/core";

  let {
    eyebrow,
    text = "",
    media = [],
    tags = [],
    geoCoord = null,
    size = "card",
    place = null,
    onstep,
    onclose,
    onexpand,
    onopenfinder,
    onmedia,
  }: {
    /** Orientation label (eyebrow-first rhythm #4): grid = object label; narrative = "Section · object". */
    eyebrow: string;
    /** The media-stripped note prose (rendered rich, with cite link-scent). Empty ⇒ no body / no ⤢. */
    text?: string;
    media?: NoteMediaItem[];
    tags?: string[];
    geoCoord?: string | null;
    /** `"card"` = the note docked in the host's row below the canvas (the default).
     *  `"sheet"` = the SAME note at reading size — wider measure, larger type, paper ink — for
     *  `ReadingSheet` to centre inside its dialog shell. The card's own chrome (close,
     *  expand-to-read, the focus pull) belongs to the card: at sheet size the shell owns
     *  dismissal and focus, and ⤢ would offer to expand what is already expanded. */
    size?: "card" | "sheet";
    /** Where this note is in the list. Null ⇒ no Previous and Next. */
    place?: NotePlace | null;
    onstep?: (delta: -1 | 1) => void;
    onclose: () => void;
    /** Expand to the centred reading sheet (prose) / lightbox (media-only) — the host decides which. */
    onexpand: () => void;
    onopenfinder?: (tag: string) => void;
    onmedia?: (idx: number) => void;
  } = $props();

  const reader = useReader();
  const isCard = $derived(size === "card");

  // V61/V62 — the card had no role, no accessible name, and no focus behaviour at all. Measured on the
  // MARKER path, `document.activeElement` stayed `.openseadragon-canvas` after the card appeared, so a
  // screen-reader user got no announcement and no focus change: the sidebar's own instruction ("Select a
  // note, or a marker on the image") led to silence. And dismissing via `×` dropped focus on
  // `document.body`, while Escape correctly returned it.
  //
  // This is deliberately NOT a modal: the card floats beside a still-usable canvas, so `aria-modal` and a
  // focus trap would be a lie in the other direction. A named region that can take programmatic focus is
  // the honest shape.
  //
  // Card-only. At `size="sheet"` the surrounding `ReadingSheet` is a real modal: `use:dialog` moves
  // focus in, traps Tab and returns focus on close. A second focus-grab from inside it would fight the
  // trap for the initial landing spot, and the "return focus to the trigger" teardown would fire on a
  // trigger the dialog is already restoring.
  let root = $state<HTMLElement | null>(null);
  let body = $state<HTMLElement | null>(null);
  $effect(() => { void text; void media; if (body) body.scrollTop = 0; if (root) root.scrollTop = 0; }); // another note starts at its first line
  $effect(() => {
    const el = root;
    if (!el || !isCard) return;
    const trigger = focusedIn(el);
    // Only pull focus when it is sitting on the CANVAS — i.e. the card was opened by activating a marker,
    // the path that announced nothing. Opening from a sidebar card leaves focus where the reader put it,
    // so the existing keyboard flow through the notes list is untouched.
    const fromMarker = !!trigger?.closest?.(".openseadragon-canvas, .openseadragon-container");
    if (fromMarker) el.focus({ preventScroll: true });
    return () => {
      // Return focus on ANY dismissal (× or Escape or selection change), not just the one that happened to
      // work. Guarded so we never yank focus the reader has since moved somewhere else deliberately.
      const active = focusedIn(reader.root ?? el); // the card itself has left the page by now
      const strandedOrInside = active === document.body || active === null || el.contains(active);
      if (trigger?.isConnected && strandedOrInside) trigger.focus({ preventScroll: true });
    };
  });
</script>

<!-- Root classes, and why there are three of them:
     `note-surface` = the content renderer, shared by both sizes — every type/media/tag rule keys off it.
     `note-pop`     = the docked CARD's box (padding, fill, accent edge), and the class the e2e specs
                      select. Sheet size deliberately does NOT carry it.
     `sheet-size`   = the reading-size overrides (measure, type scale, paper ink).
     `tabindex="-1"` = programmatically focusable, never a tab stop of its own. Kept STATIC on both
     sizes: `use:dialog`'s focusable query excludes `[tabindex="-1"]`, so inside the sheet it changes
     nothing, and a dynamic expression here is a value svelte-check cannot prove is negative. -->
<div
  class="note-surface"
  class:note-pop={isCard}
  class:sheet-size={!isCard}
  bind:this={root}
  tabindex="-1"
  role={isCard ? "region" : undefined}
  aria-label={isCard ? noteSurfaceName(eyebrow) : undefined}
>
  <header class="np-head">
    <p class="np-eyebrow">{eyebrow}</p>
    {#if isCard}
      <!-- Card-only chrome. The sheet's shell owns its own × (and is the thing Escape closes); ⤢ would
           offer to expand a note that is already at reading size. -->
      <div class="np-actions">
        {#if text}<button class="np-icon expand" onclick={onexpand} title="Expand to read" aria-label="Expand note to a reading sheet">⤢</button>{/if}
        <button class="np-icon close" onclick={onclose} aria-label="Close note" title="Close note">×</button>
      </div>
    {/if}
  </header>
  <!-- Live on the card: Previous, Next and a change of reading replace the note while the focus stays on the
       control that was used. -->
  <div class="np-body" bind:this={body} aria-live={isCard ? "polite" : undefined}>
    {#if text}<div class="note-body prose-body"><ProseCites {text} /></div>{/if}
    <NoteMedia {media} onopen={(idx) => onmedia?.(idx)} />
    {#if geoCoord}<p class="geo-coord" title="Longitude / latitude">{geoCoord}</p>{/if}
    <!-- Tag chips are clickable (Q-4): open the finder pre-scoped with that tag as a facet. -->
    {#if tags.length}<div class="tags">{#each tags as t}<button type="button" class="tag tag-btn" onclick={() => onopenfinder?.(t)}>#{t}</button>{/each}</div>{/if}
  </div>
  {#if isCard && place && onstep}
    <div class="np-steps"><CanvasStepper unit="note" {...place} {onstep} /></div>
  {/if}
</div>

<style>
  /* ONE note surface at two sizes (Archie-dbbc). The shared rules live on `.note-surface`; `.note-pop`
     adds only the CARD's box, `.sheet-size` only the reading-size overrides. Anything
     added below the fold here lands in the sheet the same day it lands in the card — which is the
     structural half of the fix for V64 (the expanded view carrying less than the card it came from).

     The ink split rides three custom properties rather than duplicated rule bodies: the card uses
     canvas ink, the sheet sits on warm paper inside its shell (paper ink), and every rule between them
     names the variable, not the palette. */
  .note-surface {
    --np-ink: var(--ink-canvas-primary);
    --np-ink-2: var(--ink-canvas-secondary);
    --np-ink-muted: var(--ink-canvas-muted);
    --np-body-size: 1rem;
    display: flex; flex-direction: column; gap: var(--space-3);
    color: var(--np-ink);
  }

  /* THE SAME NOTE AT READING SIZE — no box of its own (ReadingSheet's shell supplies
     the paper, the padding and the shadow), a generous measure and a step up in type. It fills the
     shell so `.np-body` keeps the scroll the retired `.sheet-body` used to own. */
  .sheet-size {
    --np-ink: var(--ink-paper-primary);
    --np-ink-2: var(--ink-paper-secondary);
    --np-ink-muted: var(--ink-paper-muted);
    --np-body-size: 1.15rem;
    flex: 1; min-height: 0;
    max-width: 62ch;
  }

  /* THE CARD — a warm paper callout in the host's note row, BELOW the canvas. A header (eyebrow +
     ⤢/× icons) tops the card and the note body scrolls if tall. Green (--accent) left edge = the note
     signal.

     DOCKED (2026-07-26, ADR-0019's layout row). Its whole positional history was a chase: z-index 5 →
     30 to stop the Filmstrip painting over its media tiles and eating their clicks (Archie-b42d), then
     a `--strip-h` offset because winning the z-fight still left it covering SIX of twelve filmstrip
     frames (V71/Archie-40fe), and it was STILL the surface clipping a height-constrained fitted region
     (Archie-c30a) because the reservation could only slide a region sideways. In flow it has no z-index,
     no offsets and no reservation: the surfaces it kept colliding with are its siblings.

     Height comes from the host's row (`.note-dock`, or `.note-slot` in MediaPlayer), which caps it — a docked
     card must not be able to squeeze the image to nothing. */
  .note-pop {
    display: flex; flex-direction: column; min-height: 0;
    padding: var(--space-4) var(--space-5);
    background: var(--surface-canvas-raised);
    border: none; border-left: 2px solid var(--accent);
  }
  /* The steps stand beside the text, in the lower corner: they take nothing from the height of the image, and
     that corner stands still while the card's height follows the text, so Next stays under the pointer. */
  .note-pop:has(.np-steps) { display: grid; grid-template: "eyebrow actions" auto "body steps" minmax(0, 1fr) / minmax(0, 1fr) auto; }
  .note-pop:has(.np-steps) .np-head { display: contents; }
  .np-actions { grid-area: actions; justify-self: end; }
  .np-body { grid-area: body; }
  .np-steps { grid-area: steps; align-self: end; margin-right: calc(-1 * var(--space-2)); }
  /* Where width or height is scarce the steps take the top row, in place of the item's name, which stands
     above the list. 1099.98 px is where stacked.css gives the canvas controls a row each. */
  @container reader (max-width: 1099.98px) or (max-height: 640px) {
    .note-pop:has(.np-steps) { grid-template: "steps actions" auto "body body" minmax(0, 1fr) / 1fr auto; row-gap: var(--space-2); align-items: center; }
    .note-pop:has(.np-steps) .np-eyebrow { display: none; }
    .np-steps { align-self: center; margin: 0 0 0 calc(-1 * var(--space-2)); }
    .np-body { align-self: stretch; }
  }
  /* In a very short window, as at 200% zoom, a fixed top row would leave one line for the text: the whole card
     scrolls. */
  @container reader (max-height: 480px) {
    .note-pop { padding-block: var(--space-2); overflow-y: auto; }
    .note-pop:has(.np-steps) { grid-template-rows: auto auto; row-gap: 0; }
    .note-pop .np-body { flex: none; overflow-y: visible; }
  }
  /* Header — eyebrow on the left, the ⤢ expand / × close icons on the right (flowed in a row, not
     absolutely positioned over the body's first line). At sheet size the icons are absent and the
     eyebrow becomes the sheet's visible title — the same string the dialog is NAMED by (V64). */
  .np-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-3); }
  .np-eyebrow { margin: 0; font-family: var(--font-ui); font-size: 0.7rem; font-weight: 500; text-transform: uppercase; letter-spacing: 0.16em; color: var(--np-ink-2); line-height: 1.4; }
  /* Reading size gives the identity a little more room and a rule under it, so the sheet OPENS by
     saying what you are reading rather than dropping you into prose (quire: expanded views lead with
     the work's identity). Padding-right clears the shell's own × in the same corner. */
  .sheet-size .np-eyebrow { width: 100%; font-size: 0.75rem; padding-right: var(--space-6); padding-bottom: var(--space-3); border-bottom: 1px solid var(--border-paper-emphasis); }
  .np-actions { display: inline-flex; align-items: center; gap: var(--space-3); flex: none; }
  .np-icon { background: none; border: none; cursor: pointer; padding: 0; line-height: 1; color: var(--np-ink-muted); transition: color 160ms ease; }
  .np-icon.close { font-size: 1.2rem; }
  .np-icon.close:hover { color: var(--accent); }
  /* Expand-to-read — quiet affordance beside the close, opens the centred reading sheet. */
  .np-icon.expand { font-size: 0.95rem; }
  .np-icon.expand:hover { color: var(--accent-2); }
  /* The note body scrolls if tall, while the header stays put. */
  .np-body { flex: 1; min-height: 0; overflow-y: auto; }
  .note-body { font-family: var(--font-body); font-size: var(--np-body-size); line-height: 1.65; color: var(--np-ink); }
  .sheet-size .note-body { line-height: 1.7; }
  .note-body :global(strong) { font-weight: 600; }
  /* Caps images splitNoteMedia could not classify and left in the prose; the rest are NoteMedia tiles. */
  .note-body :global(img) { display: block; max-width: 100%; max-height: 180px; height: auto; margin-top: var(--space-2); border-radius: var(--radius-sm); }
  .geo-coord { margin: var(--space-2) 0 0; font-family: var(--font-mono); font-size: 0.72rem; letter-spacing: 0.08em; color: var(--np-ink-muted); }
  .tags { margin-top: var(--space-3); display: flex; flex-wrap: wrap; gap: var(--space-3); }
  .tag { font-family: var(--font-ui); font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.14em; color: var(--np-ink-2); }
  /* Clickable tag chip (Q-4 facet trigger) — button reset over the chip look; hover lifts to the
     connector accent (the cross-cutting discovery affordance). */
  .tag-btn { background: none; border: none; padding: 0; cursor: pointer; transition: color 160ms ease; }
  .tag-btn:hover { color: var(--accent-2); }
</style>
