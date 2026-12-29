<script lang="ts">
  // A note's number at the corner of its box on a film, as a mark on a picture has it. Put it beside the box, in the
  // element that is as large as the film. It stays on the film when the box goes to its edge.
  import type { Box, ReadingLook } from "@render/core";
  import NoteMark from "./NoteMark.svelte";

  let { box, look, text }: { /** In percent of the film. */ box: Box; look: ReadingLook; text: string } = $props();
</script>

<span class="box-number" style:left={`clamp(14px, ${box.x}%, 100% - 14px)`} style:top={`clamp(15px, ${box.y}%, 100% - 15px)`}><NoteMark {look} {text} /></span>

<style>
  .box-number { position: absolute; display: grid; transform: translate(-50%, -50%); line-height: 0; pointer-events: none; }
</style>
