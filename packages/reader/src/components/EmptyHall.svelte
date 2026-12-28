<script lang="ts">
  // The empty hall (ADR-0008 portable mode) — shown when the Viewer holds no library yet. The warm
  // gallery wall (system.md §Surfaces: Gallery), vacant, with ONE framed invitation to open an Archie
  // library: a dashed empty frame (rhymes with the Studio's "+Object" dashed affordance — the same
  // "bring something in" gesture). Open by file-pick OR drag-drop anywhere in the reader. Curator voice:
  // name the action + what it produces, never file-format jargon. The open LOGIC lives in published.ts
  // (tested); this is presentation + file capture — it emits the chosen file via `onfile`.
  import { on } from "svelte/events";
  import Status from "@render/svelte/Status.svelte";
  import { useReader } from "../reader.svelte.js";

  const reader = useReader();
  const { natural } = reader;
  let {
    onfile,
    cold = false,
    error = "",
    retry,
    oncancel,
  }: {
    /** The user chose/dropped a library — the shell opens it (openLibraryFromFile) + transitions. */
    onfile: (file: File) => void;
    /** Cold-arrival (§96): a deep-link landed but no library is open — invite opening the linked file. */
    cold?: boolean;
    /** An open attempt failed — shown above the action. */
    error?: string;
    /** For a library that came by a link: open the same link again. */
    retry?: { label: string; run: () => void } | undefined;
    /**
     * Abandon the chooser and go back to the library already open (Archie-4635 / audit V1). Present ONLY
     * when there is something behind the hall: in the genuine empty state (no baked tree, or portable
     * before a first open) the hall IS the app and offering "never mind" would be a lie.
     */
    oncancel?: () => void;
  } = $props();

  let dragging = $state(false);
  let fileInput: HTMLInputElement | undefined;

  function pick() {
    fileInput?.click();
  }
  function onChange(e: Event) {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    // Reset the input so re-selecting the SAME file still fires `change` — a file input won't re-emit for
    // an unchanged value, which otherwise dead-ends a retry after a failed open (we stay on this screen).
    if (f) { onfile(f); input.value = ""; }
  }
  function onDrop(e: DragEvent) {
    e.preventDefault();
    dragging = false;
    const f = e.dataTransfer?.files?.[0];
    if (f) onfile(f);
  }
  function onDragOver(e: DragEvent) {
    e.preventDefault();
    dragging = true;
  }
  // On the reader and not on the hall: a file that is let go over the top bar would else replace the page.
  $effect(() => {
    const root = reader.root!;
    const off = [on(root, "dragover", onDragOver), on(root, "drop", onDrop), on(root, "dragleave", onDragLeave)];
    return () => { for (const stop of off) stop(); };
  });
  function onDragLeave(e: DragEvent) {
    if (!reader.root!.contains(e.relatedTarget as Node | null)) dragging = false; // not when it only moves to another part
  }
</script>

<main class="hall" use:natural>
  <div class="frame">
    <p class="eyebrow">Archie</p>
    <h1>Open a library</h1>
    {#if cold}
      <p class="cold" role="status">That link points to an exhibit in a library that isn’t open here yet. Open the library file you were given to pick up where the link leads.</p>
    {/if}
    <p class="lede">Drop a library file here, or choose one with the button, to start reading its exhibits. Library files end in <code>.archie.zip</code>.</p>
    {#if error}<div class="err"><Status error text={error} action={retry} /></div>{/if}
    <button class="primary signal-tile" onclick={pick}>Open a library…</button>
    <!-- The way out. Without it this screen was a one-way door: its only control was the one above, Escape
         did nothing, and browser Back left the address and the view disagreeing. -->
    {#if oncancel}
      <button type="button" class="cancel" onclick={oncancel}>Never mind — keep reading this library</button>
    {/if}
    <input bind:this={fileInput} type="file" accept=".zip" onchange={onChange} hidden />
  </div>

  {#if dragging}
    <div class="wash" aria-hidden="true"><span>Release to open the library</span></div>
  {/if}
</main>

<style>
  /* The vacant gallery wall (Soft Static §Surfaces: Gallery = warm blush). One framed invitation,
     centered. A soft dashed-clay empty frame on the warm wall — the "bring something in" gesture. */
  .hall {
    min-height: 100cqh;
    display: grid;
    place-items: center;
    padding: var(--space-8);
    background: var(--surface-gallery);
    position: relative;
  }
  .frame {
    max-width: 30rem;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: var(--space-3);
    padding: var(--space-10) var(--space-8);
    border: 1px dashed var(--accent-3-muted);
    border-radius: var(--radius-lg);
  }
  /* .eyebrow is the global quiet tracked-mono eyebrow (Spline Sans Mono). Keep tracking local. */
  .eyebrow {
    letter-spacing: 0.2em;
  }
  h1 {
    margin: var(--space-1) 0 var(--space-1);
    font-family: var(--font-display), serif;
    font-weight: 300;
    font-size: 2.75rem;
    line-height: 1.1;
    letter-spacing: 0.01em;
    color: var(--ink-canvas-primary);
    text-shadow: var(--shadow-text-haze);
  }
  .lede {
    margin: 0 0 var(--space-2);
    font-family: var(--font-body), sans-serif;
    font-size: 1.15rem;
    line-height: 1.6;
    color: var(--ink-canvas-secondary);
  }
  /* The file the recipient holds, named so they know what to open (curatorial clarity, not jargon). */
  .lede code {
    font-family: var(--font-mono), ui-monospace, monospace;
    font-size: 0.92em;
    color: var(--accent);
  }
  .cold {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    font-family: var(--font-body), sans-serif;
    font-size: 0.8rem;
    line-height: 1.5;
    color: var(--ink-canvas-primary);
    background: var(--accent-3-muted);
    border-radius: var(--radius-sm);
    box-shadow: var(--shadow-inset-fog);
  }
  /* Primary CTA is the one rationed signal — composes the global .signal-tile (emerald focal object,
     signal-glow). The local rules below only set sizing — never override .signal-tile's bg/shadow. */
  button.primary {
    font-family: var(--font-ui), sans-serif;
    font-size: 0.8125rem;
    padding: var(--space-2) var(--space-5);
  }
  .err { align-self: stretch; border-radius: var(--radius-md); overflow: hidden; }
  /* The exit reads as a quiet text link, not a second button: opening a library is the act this screen
     exists for, and the way back should be findable without competing with it. */
  .cancel {
    margin: 0;
    padding: 0;
    background: none;
    border: none;
    cursor: pointer;
    font-family: var(--font-ui), sans-serif;
    font-size: 0.8125rem;
    color: var(--ink-canvas-secondary);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .cancel:hover { color: var(--ink-canvas-primary); }
  /* Drag anywhere: the whole reader is the drop target — the wall lifts with a soft warm wash. */
  .wash {
    position: fixed;
    inset: 0;
    display: grid;
    place-items: center;
    background: var(--accent-muted);
    border: 1px dashed var(--accent-3-muted);
    pointer-events: none;
  }
  .wash span {
    padding: var(--space-2) var(--space-4);
    font-family: var(--font-body), sans-serif;
    font-size: 1rem;
    color: var(--ink-canvas-primary);
    background: var(--surface-canvas-raised);
    border-radius: var(--radius-md);
  }
</style>
