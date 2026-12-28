<script lang="ts">
  // A note's number in its reading's shape and colour: the pin that stands at its mark on the picture
  // (render-mount/src/pin.ts), here at its row, and without a number beside the reading's name.
  import { PIN_PATH } from "@render/core";
  import type { ReadingLook } from "../reading-colour.js";

  let { look, text = "" }: { look: ReadingLook; text?: string } = $props();
</script>

<svg class="note-mark" viewBox="-14 -15 28 29" aria-hidden="true">
  <path d={PIN_PATH[look.shape]} fill="#fff" stroke={look.colour} stroke-width="2.5" />
  <text text-anchor="middle" y={look.shape === "triangle" ? 7 : 4} font-size={text.length > 2 ? 8 : 11}>{text}</text>
</svg>

<style>
  .note-mark { flex: none; width: 28px; height: 29px; }
  text { fill: #1a1a1a; font-family: system-ui, sans-serif; font-weight: 700; }
</style>
