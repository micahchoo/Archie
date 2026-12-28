<script lang="ts">
  import Icon from "./Icon.svelte";
  import * as icon from "./icons.js";
  // A draggable divider between a fixed-width side panel and the flexible main area, plus a
  // collapse toggle (image-first looking). The MATH lives in @render/core's panel-resize
  // (headless-tested); this component only measures the live panel width, projects the new width
  // onto a bindable `width`, and draws the handle — the measure-in-shell / solve-in-core pattern
  // (same shape as the studio marginalia rail, Marginalia.svelte ↔ layoutMarginalia).
  //
  // The resting width is the CSS `clamp()` default (responsive); `width` is the user's px OVERRIDE
  // (null ⇒ default). The host applies it via a CSS custom property on the panel and persists it.
  // The divider measures its adjacent panel via the DOM (previous/next sibling per `side`), so it
  // never needs the host to thread a ref through.
  import { resizePanelWidth, stepPanelWidth, type PanelSide, type ResizeBounds } from "@render/core";

  let {
    width = $bindable(null),
    collapsed = $bindable(false),
    side = "right",
    min = 280,
    max = 720,
    label = "panel",
    collapsible = true,
    oncommit,
  }: {
    /** User width OVERRIDE in px; null ⇒ the CSS clamp() default. Bindable. */
    width?: number | null;
    /** Whether the panel is collapsed to nothing. Bindable. */
    collapsed?: boolean;
    /** Which side of the divider the resized panel sits on (drag-sign depends on it). */
    side?: PanelSide;
    min?: number;
    max?: number;
    /** Human name of the panel, for the divider + collapse-button aria/title. */
    label?: string;
    /** Whether the divider offers a collapse toggle. Default true. Set false for a panel that must always
     *  stay visible (Archie-b671: the docked note editor is resizable but NOT minimizable — only the rail
     *  is). When false the collapse chevron is not rendered, so the divider is a pure resize handle. */
    collapsible?: boolean;
    /** Fired on pointer-up / reset / collapse so the host can persist {width, collapsed}. */
    oncommit?: (state: { width: number | null; collapsed: boolean }) => void;
  } = $props();

  const STEP = 24; // keyboard nudge, px

  let el = $state<HTMLElement | null>(null);
  /** The width that the panel has without an override, for a screen reader. */
  let resting = $state(0);
  const now = $derived(Math.round(Math.min(max, Math.max(min, width ?? resting))));
  let dragging = $state(false);
  let startX = 0;
  let startWidth = 0;

  const bounds = (): ResizeBounds => ({ min, max });

  /** The live rendered width of the adjacent panel (honours the clamp() default when width is null). */
  function measurePanel(): number {
    const panel = (side === "left" ? el?.previousElementSibling : el?.nextElementSibling) as HTMLElement | null;
    return panel ? panel.getBoundingClientRect().width : (width ?? min);
  }

  $effect(() => { if (width === null && !collapsed) resting = measurePanel(); });

  function down(e: PointerEvent) {
    if (collapsed) return; // collapsed ⇒ the handle only expands (the button), no drag
    dragging = true;
    startX = e.clientX;
    startWidth = measurePanel();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function move(e: PointerEvent) {
    if (!dragging) return;
    width = resizePanelWidth(startWidth, e.clientX - startX, side, bounds());
  }
  function up(e: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    oncommit?.({ width, collapsed });
  }

  /** Double-click ⇒ forget the override, fall back to the responsive clamp() default. */
  function reset() {
    width = null;
    oncommit?.({ width, collapsed });
  }

  function key(e: KeyboardEvent) {
    if (collapsed) return;
    const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (dir === 0) return;
    e.preventDefault();
    width = stepPanelWidth(width ?? measurePanel(), dir as 1 | -1, STEP, side, bounds());
    oncommit?.({ width, collapsed });
  }

  function toggleCollapse() {
    collapsed = !collapsed;
    oncommit?.({ width, collapsed });
  }

  // Chevron points toward the panel's hidden direction: it shows where the panel went / will go.
  const chevron = $derived(side === "right" ? (collapsed ? icon.chevronLeft : icon.chevronRight) : (collapsed ? icon.chevronRight : icon.chevronLeft));
</script>

<!-- A focusable role="separator" with aria-valuenow IS the ARIA "window splitter" pattern — the spec
     makes a focusable separator interactive, so the keyboard handler + tabindex are correct here.
     Svelte's a11y linter is conservative about role=separator; these two are intentional. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div bind:this={el} class="resize-divider" class:dragging class:collapsed>
<div
  class="handle"
  role="separator"
  aria-orientation="vertical"
  aria-label={`Resize ${label}`}
  aria-valuenow={now}
  aria-valuemin={min}
  aria-valuemax={max}
  tabindex="0"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  ondblclick={reset}
  onkeydown={key}
>
  <span class="grip" aria-hidden="true"></span>
</div>
  <!-- Beside the separator and not in it: a control inside another one is lost to a screen reader. -->
  {#if collapsible}
    <button
      type="button"
      class="collapse"
      aria-pressed={collapsed}
      aria-label={collapsed ? `Show ${label}` : `Hide ${label}`}
      title={collapsed ? `Show ${label}` : `Hide ${label} — image-first`}
      onclick={toggleCollapse}
    ><Icon of={chevron} /></button>
  {/if}
</div>

<style>
  /* A thin warm seam, not a hard rule — quiet until you reach for it (hover/focus lift the accent). */
  .resize-divider {
    position: relative; flex: 0 0 auto; width: 10px; align-self: stretch;
    /* A 10px handle is comfortable with a mouse and unusable with a thumb. It cannot simply grow —
       it takes its width from the panes it divides on EVERY pointer — so widen it to the WCAG 2.2
       SC 2.5.8 floor only where the pointer is a finger (Archie-cf4a). The rule lives here rather
       than in the app's global sheet because Svelte's scoped hash class outranks a bare
       `.resize-divider` selector, so a global version silently lost. */
    user-select: none; background: transparent;
  }
  .handle { display: flex; align-items: center; justify-content: center; height: 100%; cursor: col-resize; touch-action: none; }
  .handle:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; border-radius: var(--radius-sm); }
  .grip {
    width: 2px; height: 28px; border-radius: 999px;
    background: var(--border-canvas-emphasis, var(--border-canvas));
    transition: background 160ms ease, height 160ms ease;
  }
  .resize-divider:hover .grip,
  .handle:focus-visible .grip { background: var(--accent-2); height: 44px; }
  .resize-divider.dragging .grip { background: var(--accent); height: 100%; border-radius: 0; }
  .resize-divider.collapsed .handle { cursor: default; }
  .resize-divider.collapsed .grip { opacity: 0; }

  /* Collapse chevron — a small quiet disc centred on the seam; always reachable so the panel can
     never be permanently hidden (anti-trap). Amber hover, never the rationed emerald. */
  .collapse {
    position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
    display: flex; align-items: center; justify-content: center;
    width: 20px; height: 20px; padding: 0;
    font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1;
    color: var(--ink-canvas-secondary);
    background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas);
    border-radius: 999px;
    cursor: pointer; opacity: 0; transition: opacity 160ms ease, color 160ms ease;
  }
  .resize-divider:hover .collapse,
  .resize-divider:focus-within .collapse,
  .resize-divider.collapsed .collapse { opacity: 1; }
  .collapse:hover { color: var(--accent-2); }
  .collapse:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 1px; opacity: 1; }

  @media (prefers-reduced-motion: reduce) {
    .grip, .collapse { transition: none; }
  }

  @media (pointer: coarse) {
    .resize-divider { width: 24px; }
  }
</style>
