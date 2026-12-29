<script lang="ts">
  // The canvas an author draws on (Studio): CanvasView over the Annotorious mount, plus what drawing needs.
  // Everything else is a prop of CanvasView and passes through.
  import { tick, type ComponentProps } from "svelte";
  import { createMount, type DrawTool, type MountSurface, type NativeFetch } from "@render/mount";
  import type { W3CAnnotation } from "@render/core";
  import CanvasView from "./CanvasView.svelte";

  let {
    selected = $bindable<string | null>(null),
    canvasId,
    tool = "rectangle",
    drawing = false,
    editable = false,
    oncreate,
    onplace,
    onupdate,
    ondelete,
    nativeFetch,
    onmeasured,
    onwaiting,
    onsettled,
    annotations = [],
    ...view
  }: Omit<ComponentProps<typeof CanvasView>, "mount" | "keepView"> & {
    /** The canvas IRI that a new note targets. */
    canvasId?: string;
    tool?: DrawTool;
    drawing?: boolean;
    /** The open note's outline can be moved, as a whole or by a corner. */
    editable?: boolean;
    oncreate?: (a: W3CAnnotation) => void;
    /** A place that the keyboard asked for, in the middle of the view. Without this there is none. */
    onplace?: (a: W3CAnnotation) => void;
    onupdate?: (a: W3CAnnotation) => void;
    ondelete?: (id: string) => void;
    /** Desktop-only (Tauri) native-fetch escape hatch, so a remote image / IIIF info.json opens on
     *  CORS-restricted / redirecting hosts. The studio passes it only when isTauri() (see @render/mount NativeFetch). */
    nativeFetch?: NativeFetch;
    /** Whether a place on the canvas is known to be that place on the picture: not yet while only its small copy is here. */
    onmeasured?: (known: boolean) => void;
    /** Whether the picture is still on its way to a size, so that nothing can be drawn on it. Not when it has failed. */
    onwaiting?: (waiting: boolean) => void;
  } = $props();

  let surface: MountSurface | undefined;
  // The small copy has the size that the manifest says. A mark is in the picture's own pixels, and so is what the author
  // draws, so both wait for the picture to tell its size.
  let measured = $state(false);
  $effect(() => onmeasured?.(measured));
  let settled = $state(false);
  const waiting = $derived(!measured && !settled);
  $effect(() => onwaiting?.(waiting));
  async function onSize() {
    measured = true;
    await tick(); // now the marks are there
    if (selected === null || !surface) return;
    surface.setSelected(selected);
    surface.fitBounds(selected);
  }
  let drawn = false; // the host selects the mark that the author has just drawn: the view must not move under the hand
  let shell: CanvasView | undefined;
  export const viewRegion = (): string | null => shell?.viewRegion() ?? null;
  /** One step nearer, or back. */
  export const zoomIn = (): void => shell?.zoomIn();
  export const zoomOut = (): void => shell?.zoomOut();

  /** Put a place in the middle of the view, for a person who does not draw it. False: there is no picture yet. */
  export const placeInMiddle = (how?: DrawTool): boolean => measured && !!surface?.placeInMiddle(how);
  /** Show the whole media again. */
  export const fitAll = (): void => surface?.fitAll();

  const mount: ComponentProps<typeof CanvasView>["mount"] = async (el, opts) => {
    measured = settled = false;
    surface = await createMount(el, { ...opts, onSize, ...(canvasId ? { canvasId } : {}), ...(nativeFetch ? { nativeFetch } : {}) });
    const still = (tell: (a: W3CAnnotation) => void) => (a: W3CAnnotation) => {
      drawn = true;
      tell(a);
      void tick().then(() => { drawn = false; });
    };
    if (oncreate) surface.onCreate(still(oncreate));
    if (onplace) surface.onPlace(still(onplace));
    if (onupdate) surface.onUpdate(onupdate);
    if (ondelete) surface.onDelete(ondelete);
    // The effects below run on CHANGES only: a state set while the image was opening would be lost.
    surface.setDrawingTool(tool);
    if (!opts.small) measured = true;
    surface.setDrawingEnabled(drawing && measured);
    surface.setOutlineEditable(editable);
    return surface;
  };

  // Read the prop first: `surface` is not reactive (see CanvasView).
  $effect(() => { const t = tool; surface?.setDrawingTool(t); });
  $effect(() => { const d = drawing && measured; surface?.setDrawingEnabled(d); });
  $effect(() => { const e = editable; surface?.setOutlineEditable(e); });
</script>

<!-- With a tool in the hand a drag is meant to draw. While that cannot be, it must not move the picture instead. -->
<div class="hand" class:drawing class:wait={drawing && waiting}>
  <CanvasView bind:this={shell} {...view} onsettled={() => { settled = true; onsettled?.(); }} annotations={measured ? annotations : []} {mount} keepView={() => drawn} bind:selected />
</div>

<style>
  .hand { display: contents; }
  .drawing > :global(.archie-canvas-wrap .map-credit) { pointer-events: none; }
  .wait > :global(.archie-canvas-wrap) { cursor: wait; }
  .wait > :global(.archie-canvas-wrap *) { pointer-events: none !important; }
  /* Nothing lies over the picture that an author works on. While the small copy is there, "Loading the image…" is only
     for a screen reader; without the copy it stands in the picture's empty place, as before. */
  :global(.archie-canvas-wrap .overlay.quiet) { inset: 0 auto auto 0; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); animation: none; }
</style>
