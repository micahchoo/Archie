<!--
 * @surface dialog
 * @constraint while the file is drawn or stored nothing else can be touched: a box that is drawn meanwhile would be on the old one
-->
<script lang="ts">
  // “About this image”: turn it by a quarter, or give the item another file. The notes go along (turn-picture.ts).
  import type { Quarter } from "@render/core";
  import { outlineIsBegun } from "@render/mount";
  import { tick } from "svelte";
  import { scrimmed } from "./modality.svelte.js";
  import ReplaceFileDialog from "./ReplaceFileDialog.svelte";
  import { canReplace, canTurn, type ReplaceQuestion } from "./turn-picture.js";
  import type { ObjectMeta } from "./store.js";
  import { undone } from "./undo-line.svelte.js";

  let { item, mayWrite, onturn, onreplace }: {
    item: ObjectMeta;
    mayWrite: () => boolean;
    /** Null when it is turned, or why it is not. */
    onturn: (quarter: Quarter) => Promise<string | null>;
    /** Null when it is replaced, or the answer was no; or why it is not. */
    onreplace: (file: File, ask: (about: ReplaceQuestion) => Promise<boolean>) => Promise<string | null>;
  } = $props();
  const media = $derived(item.mediaType ?? "image"), what = $derived(media === "image" ? "picture" as const : "file" as const);

  let running = $state<"Turning" | "Replacing" | null>(null);
  let asking = $state.raw<{ about: ReplaceQuestion; answer: (go: boolean) => void } | null>(null);
  let problem = $state<string | null>(null);
  let chooser = $state<HTMLInputElement>();
  // The Undo of an act goes with its line, and the focus with it. It comes to the button, where the author can go on.
  let used: HTMLElement | null = null;
  $effect(() => {
    void undone.turn;
    const button = used;
    used = null;
    if (button) void tick().then(() => { if (document.activeElement === document.body) button.focus(); });
  });
  async function change(kind: "Turning" | "Replacing", button: HTMLElement, act: () => Promise<string | null>) {
    if (running || !mayWrite()) return;
    if (outlineIsBegun()) {
      problem = `You are drawing an outline, and ${kind === "Turning" ? "a turn" : "another picture"} would drop it. Finish it at its first corner, or put the Outline tool away. Then ${kind === "Turning" ? "turn" : "replace"} the picture.`;
      return;
    }
    running = kind;
    problem = null;
    try {
      problem = await act();
      used = problem === null ? button : null;
    } catch (e) {
      console.error("[picture] it failed", e);
      problem = "That did not work. Reload the page, then try again.";
    }
    running = null;
  }
  const turn = (e: MouseEvent, quarter: Quarter) => change("Turning", e.currentTarget as HTMLElement, () => onturn(quarter));
  function take(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = ""; // the same file can be chosen again
    if (file) void change("Replacing", input.previousElementSibling as HTMLElement, () => onreplace(file, (about) => new Promise((resolve) => { asking = { about, answer: (go) => { asking = null; resolve(go); } }; })));
  }
</script>

{#if canReplace(item)}
  <div class="acts">
    {#if canTurn(item)}
      <button type="button" class="soft-btn" onclick={(e) => turn(e, -1)}>Turn left</button>
      <button type="button" class="soft-btn" onclick={(e) => turn(e, 1)}>Turn right</button>
    {/if}
    <button type="button" class="soft-btn" onclick={() => { if (mayWrite()) chooser?.click(); }}>{what === "picture" ? "Replace the picture…" : "Replace the file…"}</button>
    <input bind:this={chooser} type="file" accept={media === "image" ? "image/*" : media === "sound" ? "audio/*" : "video/*"} hidden aria-label="Choose the new {what}" onchange={(e) => take(e.currentTarget)} />
  </div>
  <p class="problem" role="alert">{problem ?? ""}</p>
{:else if !item.tileSource && /^https?:/.test(item.source)}
  <p class="linked">This {what} is a link to another website, so it can't be {what === "picture" ? "turned or replaced" : "replaced"} here. To use a file of your own, add it as a new item.</p>
{/if}
{#if asking}<ReplaceFileDialog about={asking.about} {what} onanswer={asking.answer} />
{:else if running}
  <div class="canvas-scrim late" role="presentation"></div>
  <div class="dialog canvas-dialog late" role="dialog" aria-modal="true" aria-label="{running} the {what}" tabindex="-1" use:scrimmed={{ onClose: () => {} }}
    onkeydown={(e) => { if (e.key === "Tab") e.preventDefault(); }}><p role="status">{running} the {what}…</p></div>
{/if}

<style>
  .acts { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-bottom: var(--space-4); }
  .linked, .problem { margin: 0; font-size: var(--text-note); line-height: 1.5; color: var(--ink-canvas-primary); overflow-wrap: anywhere; }
  .linked, .problem:not(:empty) { margin-bottom: var(--space-4); }
  .dialog { width: auto; }
  .dialog p { margin: 0; }
  /* It covers the page at once, and is seen only when the work takes long. */
  .late { animation: come 1ms linear 250ms backwards; }
  @keyframes come { from { opacity: 0; } }
</style>
