<script lang="ts">
  // The area of a map, in the dialog that makes one and in “About this map”. A small map to drag on, over number fields
  // that the keyboard uses: the svg is decoration, and its presses are taken by the box around it.
  import { fillXyzTemplate, lngLatToPixel, pixelToLngLat, type XyzTileSource } from "@render/core";
  import { untrack } from "svelte";
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
  import { BASEMAP, lastMapArea, REGIONS, type Bounds } from "./map-area.js";

  let { of, source = $bindable(null) }: {
    /** The map whose area changes. Its tiles stay, and so does its deepest zoom, because the places of the notes are
     *  counted in the pixels of that. Not given: a new map. */
    of?: XyzTileSource;
    /** The map as it is chosen here. Null: this is not an area that can be shown. */
    source?: XyzTileSource | null;
  } = $props();

  let [west, south, east, north] = $state<Bounds>(untrack(() => (of ? of.bounds ?? REGIONS[0]!.bounds : lastMapArea())));
  let maxZoom = $state(14);
  let useCustom = $state(false);
  let customTemplate = $state("");
  let customAttribution = $state("");

  // Many map makers give their credit as HTML, and the map shows text. Nothing in a parsed document runs or loads.
  const plainText = (html: string): string => (new DOMParser().parseFromString(html, "text/html").body.textContent ?? "").replace(/\s+/g, " ").trim();
  const credit = $derived(of ? of.attribution ?? "" : useCustom ? plainText(customAttribution) : BASEMAP.attribution);
  const template = $derived(of?.template ?? (useCustom ? customTemplate.trim() : BASEMAP.template));
  const templateOk = $derived(!useCustom || (/\{z\}/.test(customTemplate) && /\{x\}/.test(customTemplate) && /\{y\}/.test(customTemplate)));
  const valid = $derived(east > west && north > south && west >= -180 && east <= 180 && Math.max(-south, north) <= 85.06 && maxZoom >= 1 && maxZoom <= 22 && templateOk);
  $effect.pre(() => {
    source = !valid ? null : { ...(of ?? { kind: "xyz", tileSize: 256, minZoom: 0, maxZoom, template, ...(credit ? { attribution: credit } : {}) }), bounds: [west, south, east, north] };
  });

  // Locator (mini slippy map): pixel↔lng/lat at a chosen zoom; pan + zoom for precise clamping.
  let room = $state(320);
  const S = $derived(Math.min(320, room)); // locator viewport (px): the panel of an item can be narrower
  const clampN = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
  const ext = (z: number): { tileSize: number; maxZoom: number } => ({ tileSize: 256, maxZoom: z });
  const llToWorld = (lng: number, lat: number, z: number) => lngLatToPixel({ lng, lat }, ext(z));
  const worldToLL = (x: number, y: number, z: number) => pixelToLngLat({ x, y }, ext(z));

  let locZoom = $state(0);
  let locCenter = $state<{ lng: number; lat: number }>({ lng: 0, lat: 0 });

  const origin = $derived.by(() => { const c = llToWorld(locCenter.lng, locCenter.lat, locZoom); return { x: c.x - S / 2, y: c.y - S / 2, z: locZoom }; });
  const screenToLL = (sx: number, sy: number) => worldToLL(origin.x + sx, origin.y + sy, origin.z);
  const inWorld = (p: { lng: number; lat: number }) => ({ lng: clampN(p.lng, -180, 180), lat: clampN(p.lat, -85, 85) });
  const llToScreen = (lng: number, lat: number) => { const w = llToWorld(lng, lat, origin.z); return { x: w.x - origin.x, y: w.y - origin.y }; };
  const tiles = $derived.by(() => {
    const z = origin.z, n = 2 ** z;
    const t = template;
    const out: Array<{ key: string; url: string; left: number; top: number }> = [];
    for (let tx = Math.floor(origin.x / 256); tx <= Math.floor((origin.x + S) / 256); tx++) {
      for (let ty = Math.floor(origin.y / 256); ty <= Math.floor((origin.y + S) / 256); ty++) {
        if (tx < 0 || ty < 0 || tx >= n || ty >= n) continue;
        const url = fillXyzTemplate(t, z, tx, ty);
        if (/\{[zxy]\}/.test(url)) continue; // unfilled (invalid custom template) → skip
        out.push({ key: `${z}/${tx}/${ty}`, url, left: tx * 256 - origin.x, top: ty * 256 - origin.y });
      }
    }
    return out;
  });
  const boxPx = $derived.by(() => { const nw = llToScreen(west, north); const se = llToScreen(east, south); return { x: nw.x, y: nw.y, w: se.x - nw.x, h: se.y - nw.y }; });

  type DragMode = "move" | "pan" | "nw" | "ne" | "sw" | "se";
  const HANDLES: Array<{ m: DragMode; fx: (b: { x: number; y: number; w: number; h: number }) => number; fy: (b: { x: number; y: number; w: number; h: number }) => number }> = [
    { m: "nw", fx: (b) => b.x, fy: (b) => b.y },
    { m: "ne", fx: (b) => b.x + b.w, fy: (b) => b.y },
    { m: "sw", fx: (b) => b.x, fy: (b) => b.y + b.h },
    { m: "se", fx: (b) => b.x + b.w, fy: (b) => b.y + b.h },
  ];
  let locatorEl = $state<HTMLDivElement | null>(null);
  let drag = $state<{ mode: DragMode; ox: number; oy: number } | null>(null);
  // Hover-only mode (no active drag); drives locatorCursor below.
  let hoverMode = $state<DragMode | null>(null);
  function ptr(e: MouseEvent): { x: number; y: number } { const r = locatorEl!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  function order(): void { if (west > east) [west, east] = [east, west]; if (south > north) [south, north] = [north, south]; }
  function dragDown(mode: DragMode, e: PointerEvent): void { if (!locatorEl) return; e.preventDefault(); locatorEl.setPointerCapture(e.pointerId); const p = ptr(e); drag = { mode, ox: p.x, oy: p.y }; }
  // Shared hit-test (which drag mode a press/hover at p resolves to: handle / box move / pan) — used by
  // both locatorDown (press) and dragMove's hover branch (cursor feedback) so they can never disagree.
  function hitTest(p: { x: number; y: number }): DragMode {
    const b = boxPx;
    if (b.x < 0 && b.y < 0 && b.x + b.w > S && b.y + b.h > S) return "pan"; // the area is larger than what is seen
    for (const h of HANDLES) {
      if (Math.abs(p.x - h.fx(b)) <= 6 && Math.abs(p.y - h.fy(b)) <= 6) return h.m;
    }
    const inBox = p.x >= Math.min(b.x, b.x + b.w) && p.x <= Math.max(b.x, b.x + b.w) && p.y >= Math.min(b.y, b.y + b.h) && p.y <= Math.max(b.y, b.y + b.h);
    return inBox ? "move" : "pan";
  }
  // The ONE pointerdown for the whole locator: hit-test which drag mode the press starts (handle / box
  // move / pan), so the svg + rects stay handler-free decoration (their a11y warnings die). The zoom
  // buttons are excluded — a press there is not a locator gesture. Container coords == the inset:0 svg's coords.
  function locatorDown(e: PointerEvent): void {
    if (!locatorEl || (e.target as HTMLElement).closest(".zoom-ctrls")) return;
    dragDown(hitTest(ptr(e)), e);
  }
  function dragMove(e: PointerEvent): void {
    if (!locatorEl) return;
    if (!drag) {
      // Not dragging — just update the hover-driven cursor (skip over the zoom controls, which
      // have their own default cursor and aren't locator gestures).
      hoverMode = (e.target as HTMLElement).closest(".zoom-ctrls") ? null : hitTest(ptr(e));
      return;
    }
    const p = ptr(e);
    if (drag.mode === "pan") {
      const c = llToWorld(locCenter.lng, locCenter.lat, origin.z);
      locCenter = worldToLL(c.x - (p.x - drag.ox), c.y - (p.y - drag.oy), origin.z);
      drag.ox = p.x; drag.oy = p.y;
    } else if (drag.mode === "move") {
      const nw = llToScreen(west, north), se = llToScreen(east, south);
      const world = 256 * 2 ** origin.z; // the area stays in it
      const dx = clampN(p.x - drag.ox, -origin.x - nw.x, world - origin.x - se.x), dy = clampN(p.y - drag.oy, -origin.y - nw.y, world - origin.y - se.y);
      const a = screenToLL(nw.x + dx, nw.y + dy), bb = screenToLL(se.x + dx, se.y + dy);
      west = a.lng; north = a.lat; east = bb.lng; south = bb.lat;
      drag.ox = p.x; drag.oy = p.y;
    } else {
      const ll = inWorld(screenToLL(p.x, p.y));
      if (drag.mode.includes("w")) west = ll.lng;
      if (drag.mode.includes("e")) east = ll.lng;
      if (drag.mode.includes("n")) north = ll.lat;
      if (drag.mode.includes("s")) south = ll.lat;
      order();
    }
  }
  function dragUp(): void { drag = null; }
  function locatorLeave(): void { if (!drag) hoverMode = null; }
  // Cursor feedback lives here because the svg + rects are handler-free: a handle reads "pointer", the
  // box body "move", the background "grab"/"grabbing" while panning.
  const locatorCursor = $derived.by(() => {
    if (drag) return drag.mode === "pan" ? "grabbing" : drag.mode === "move" ? "move" : "pointer";
    switch (hoverMode) {
      case "nw": case "ne": case "sw": case "se": return "pointer";
      case "move": return "move";
      default: return "grab";
    }
  });
  // Zoom keeping the geographic point under (mx,my) fixed on screen — "zoom at mouse", not at centre.
  function zoomAt(mx: number, my: number, d: number): void {
    const nz = clampN(locZoom + d, 0, 18);
    if (nz === locZoom) return;
    const g = screenToLL(mx, my);
    const gw = llToWorld(g.lng, g.lat, nz);
    locZoom = nz;
    locCenter = worldToLL(gw.x - mx + S / 2, gw.y - my + S / 2, nz);
  }
  const zoomBy = (d: number): void => zoomAt(S / 2, S / 2, d); // the ± buttons zoom at centre
  function onWheel(e: WheelEvent): void { e.preventDefault(); const p = ptr(e); zoomAt(p.x, p.y, e.deltaY < 0 ? 1 : -1); }
  function selectCurrent(): void { const nw = inWorld(screenToLL(0, 0)), se = inWorld(screenToLL(S, S)); west = nw.lng; north = nw.lat; east = se.lng; south = se.lat; }
  function fitToBox(): void {
    locCenter = { lng: (west + east) / 2, lat: (south + north) / 2 };
    for (let z = 18; z >= 0; z--) {
      const w = llToWorld(east, south, z).x - llToWorld(west, north, z).x;
      const h = llToWorld(west, south, z).y - llToWorld(east, north, z).y;
      if (w <= S * 0.85 && h <= S * 0.85) { locZoom = z; return; }
    }
    locZoom = 0;
  }
  function applyRegion(b: Bounds) { [west, south, east, north] = b; fitToBox(); }
  $effect.pre(() => { void S; untrack(fitToBox); });
</script>

<fieldset class="extent">
  <legend class="field-head">Area shown to visitors</legend>
  <div class="presets" bind:clientWidth={room}>
    {#each REGIONS as r}<button type="button" onclick={() => applyRegion(r.bounds)}>{r.name}</button>{/each}
    <button type="button" class="preset-action" onclick={selectCurrent} title="Set the area to exactly what the map below shows right now"><span aria-hidden="true">⊡</span> Use view</button>
    <button type="button" onclick={fitToBox} title="Recentre the map below so the whole area fits in view">Fit <Icon of={icon.expand} /></button>
  </div>
  <div class="locator" bind:this={locatorEl} role="application"
    aria-label="Region locator — drag to set the visible area, or type exact edges below"
    style="width:{S}px;height:{S}px" style:cursor={locatorCursor}
    onpointerdown={locatorDown} onpointermove={dragMove} onpointerup={dragUp} onpointercancel={dragUp} onpointerleave={locatorLeave} onwheel={onWheel}>
    <div class="tiles" aria-hidden="true">{#each tiles as t (t.key)}<img src={t.url} alt="" draggable="false" style="left:{t.left}px;top:{t.top}px" />{/each}</div>
    <svg width={S} height={S} aria-hidden="true">
      <rect class="sel" x={boxPx.x} y={boxPx.y} width={Math.max(0, boxPx.w)} height={Math.max(0, boxPx.h)} />
      {#each HANDLES as h}
        <rect class="handle" x={h.fx(boxPx) - 5} y={h.fy(boxPx) - 5} width="10" height="10" />
      {/each}
    </svg>
    <div class="zoom-ctrls">
      <button type="button" onclick={() => zoomBy(1)} aria-label="Zoom in" title="Zoom in"><Icon of={icon.plus} /></button>
      <button type="button" onclick={() => zoomBy(-1)} aria-label="Zoom out" title="Zoom out">−</button>
    </div>
    <span class="loc-z">z{locZoom}{credit && ` · ${credit}`}</span>
  </div>
  <div class="bounds">
    <label>W<input type="number" step="any" bind:value={west} /></label>
    <label>S<input type="number" step="any" bind:value={south} /></label>
    <label>E<input type="number" step="any" bind:value={east} /></label>
    <label>N<input type="number" step="any" bind:value={north} /></label>
    {#if !of}<label>Max&nbsp;zoom<input type="number" min="1" max="22" bind:value={maxZoom} /></label>{/if}
  </div>
  <p class="map-hint">Drag the box to resize · drag the map to move · scroll to zoom, then “Use view” · or type exact edges above.</p>
  {#if !valid}<p class="map-hint" role="status">{templateOk ? "This is no area. West is less than east, south is less than north, and both are on the world." : "The address of the tiles needs {z}, {x} and {y}."}</p>{/if}
</fieldset>
{#if !of}<details class="map-advanced" bind:open={useCustom}>
  <summary>Advanced: custom tile URL</summary>
  <input bind:value={customTemplate} placeholder={"https://…/{z}/{x}/{y}.png"} />
  <input bind:value={customAttribution} placeholder="Attribution (e.g. © Provider)" />
  <p class="map-hint">Most providers require an attribution.</p>
</details>{/if}

<style>
  .extent {
    border: 1px solid var(--border-canvas);
    border-radius: var(--radius-md);
    padding: var(--space-3) var(--space-4) var(--space-4);
    margin: 0 0 var(--space-4);
  }
  /* The map is 320px wide. A phone has room for it only without the frame. */
  @media (max-width: 640px) {
    .extent { min-width: 0; padding-inline: 0; border: 0; }
  }
  .extent legend {
    padding: 0 var(--space-1);
  }
  .presets {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin-bottom: var(--space-2);
  }
  .presets button {
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    padding: 3px var(--space-3);
    border: 1px solid var(--border-canvas-emphasis);
    border-radius: 999px;
    background: var(--surface-canvas-raised);
    color: var(--ink-canvas-primary);
    cursor: pointer;
  }
  .presets button:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .presets .preset-action {
    margin-left: auto;
  }
  .locator {
    position: relative;
    margin: var(--space-2) auto;
    border: 1px solid var(--border-canvas-emphasis);
    border-radius: var(--radius-sm);
    overflow: hidden;
    touch-action: none;
    background: #aadaff;
  }
  .locator .tiles {
    position: absolute;
    inset: 0;
  }
  .locator .tiles img {
    position: absolute;
    width: 256px;
    height: 256px;
    user-select: none;
    -webkit-user-drag: none;
  }
  .locator svg {
    position: absolute;
    inset: 0;
    pointer-events: none; /* decoration only — the container owns the drag (a11y: real inputs below) */
  }
  .locator .sel {
    fill: var(--accent);
    fill-opacity: 0.2;
    stroke: var(--accent);
    stroke-width: 1.5;
  }
  .locator .handle {
    fill: var(--surface-canvas-raised);
    stroke: var(--accent);
    stroke-width: 1.5;
  }
  .zoom-ctrls {
    position: absolute;
    top: 6px;
    left: 6px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .zoom-ctrls button {
    width: 24px;
    height: 24px;
    font-size: var(--text-note);
    line-height: 1;
    border: 1px solid var(--border-canvas-emphasis);
    background: rgba(255, 255, 255, 0.92);
    border-radius: var(--radius-sm);
    cursor: pointer;
    color: #2a2722;
  }
  .loc-z {
    position: absolute;
    pointer-events: none; /* the credit lies over the map — a press here still drags the map or a box corner */
    bottom: 6px;
    left: 6px;
    font: 0.7rem var(--font-mono);
    background: rgba(0, 0, 0, 0.55);
    color: #fff;
    padding: 1px 5px;
    border-radius: var(--radius);
  }
  .bounds {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .bounds label {
    display: flex;
    align-items: center;
    gap: 4px;
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    color: var(--ink-canvas-secondary);
  }
  .bounds input {
    width: 5.5rem;
    font-family: var(--font-ui);
    font-size: var(--text-ui-sm);
    padding: var(--space-1) var(--space-2);
    background: var(--surface-canvas-raised);
    color: var(--ink-canvas-primary);
    border: 1px solid var(--border-control);
    border-radius: var(--radius-sm);
  }
  .map-hint {
    margin: var(--space-2) 0 0;
    font-family: var(--font-ui);
    font-size: var(--text-ui-xs);
    color: var(--ink-canvas-secondary);
  }
  .map-advanced {
    margin-bottom: var(--space-4);
    font-family: var(--font-ui);
    font-size: var(--text-ui-sm);
  }
  .map-advanced summary {
    cursor: pointer;
    color: var(--ink-canvas-secondary);
  }
  .map-advanced input {
    display: block;
    width: 100%;
    box-sizing: border-box;
    margin-top: var(--space-2);
    font-family: var(--font-ui);
    font-size: var(--text-note);
    padding: var(--space-2) var(--space-3);
    background: var(--surface-canvas-raised);
    color: var(--ink-canvas-primary);
    border: 1px solid var(--border-control);
    border-radius: var(--radius-sm);
  }
</style>
