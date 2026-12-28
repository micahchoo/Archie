<script lang="ts">
  // The canvas a visitor looks at (the Viewer): CanvasView over the read-only mount, so that no drawing code
  // reaches the page (ADR-0019). Every prop is one of CanvasView.
  import type { ComponentProps } from "svelte";
  import { createReadOnlyMount } from "@render/mount/read";
  import CanvasView from "./CanvasView.svelte";

  let { selected = $bindable<string | null>(null), ...view }: Omit<ComponentProps<typeof CanvasView>, "mount" | "keepView"> = $props();

  // CanvasView moves the camera on a selection (`zoomOnSelect`), and its host draws the frame (`frame`).
  const mount: ComponentProps<typeof CanvasView>["mount"] = (el, opts) =>
    createReadOnlyMount(el, { ...opts, ...(opts.locator ? { locator: "zoomed" as const } : {}), fitOnSelect: false, hostFrame: true });
</script>

<CanvasView {...view} {mount} bind:selected />
