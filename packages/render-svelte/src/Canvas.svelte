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
    onupdate,
    ondelete,
    nativeFetch,
    ...view
  }: Omit<ComponentProps<typeof CanvasView>, "mount" | "keepView"> & {
    /** The canvas IRI that a new note targets. */
    canvasId?: string;
    tool?: DrawTool;
    drawing?: boolean;
    /** The open note's outline can be moved, as a whole or by a corner. */
    editable?: boolean;
    oncreate?: (a: W3CAnnotation) => void;
    onupdate?: (a: W3CAnnotation) => void;
    ondelete?: (id: string) => void;
    /** Desktop-only (Tauri) native-fetch escape hatch, so a remote image / IIIF info.json opens on
     *  CORS-restricted / redirecting hosts. The studio passes it only when isTauri() (see @render/mount NativeFetch). */
    nativeFetch?: NativeFetch;
  } = $props();

  let surface: MountSurface | undefined;
  let drawn = false; // the host selects the mark that the author has just drawn: the view must not move under the hand
  let shell: CanvasView | undefined;
  export const viewRegion = (): string | null => shell?.viewRegion() ?? null;

  /** Show the whole media again. */
  export const fitAll = (): void => surface?.fitAll();

  const mount: ComponentProps<typeof CanvasView>["mount"] = async (el, opts) => {
    surface = await createMount(el, { ...opts, ...(canvasId ? { canvasId } : {}), ...(nativeFetch ? { nativeFetch } : {}) });
    if (oncreate) surface.onCreate((a) => {
      drawn = true;
      oncreate(a);
      void tick().then(() => { drawn = false; });
    });
    if (onupdate) surface.onUpdate(onupdate);
    if (ondelete) surface.onDelete(ondelete);
    // The effects below run on CHANGES only: a state set while the image was opening would be lost.
    surface.setDrawingTool(tool);
    surface.setDrawingEnabled(drawing);
    surface.setOutlineEditable(editable);
    return surface;
  };

  // Read the prop first: `surface` is not reactive (see CanvasView).
  $effect(() => { const t = tool; surface?.setDrawingTool(t); });
  $effect(() => { const d = drawing; surface?.setDrawingEnabled(d); });
  $effect(() => { const e = editable; surface?.setOutlineEditable(e); });
</script>

<CanvasView bind:this={shell} {...view} {mount} keepView={() => drawn} bind:selected />
