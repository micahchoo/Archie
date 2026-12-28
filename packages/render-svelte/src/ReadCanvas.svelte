<script lang="ts">
  // The canvas a visitor looks at (the Viewer): CanvasView over the read-only mount, so that no drawing code
  // reaches the page (ADR-0019). Every prop is one of CanvasView.
  import type { ComponentProps } from "svelte";
  import { createReadOnlyMount } from "@render/mount/read";
  import CanvasView from "./CanvasView.svelte";

  let { selected = $bindable<string | null>(null), ...view }: Omit<ComponentProps<typeof CanvasView>, "mount" | "keepView"> = $props();

</script>

<CanvasView {...view} mount={createReadOnlyMount} bind:selected />
