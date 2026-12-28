<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface {in-dialog panel}
 * @composes {<archie-viewer> custom element, publish-flows previewTree}
 * @variants {loading, ready, error}
 * @constraint {single-scrim invariant — this is a panel inside Publish or PreviewDialog, and draws no scrim of its own}
 */
  // Preview as reader (archie-ux Q-6). The author sees the actual published artifact, rendered by the
  // actual reader, before choosing where to put it.
  //
  // Two decisions are load-bearing and easy to undo by accident:
  //
  // 1. The element is the one that a published site gets, the same files and not a second build of the same source. They
  //    load the first time that an author previews, so Studio's start does not carry them.
  //
  // 2. The tree is handed over as a Filesystem, never a URL or a Blob. previewTree() returns the
  //    in-memory published tree; openLibraryFs takes it directly. Minting a blob: URL would be
  //    refused on desktop anyway — the Tauri CSP allows https: on connect-src but not blob:
  //    (.claude/rules/tauri-csp.md).
  //
  // The reader is online, as a visitor's is: a picture on another server shows, or says that it could not
  // load. A file that is missing from the tree cannot hide behind the published copy of it: previewTree
  // gives the tree no web address.
  import { untrack } from "svelte";
  import type { Filesystem } from "@render/core";
  import { defineReader } from "./reader-files.js";

  interface Props {
    /** Build the published tree in memory — publish-flows' previewTree. */
    previewtree: () => Promise<{ fs: Filesystem }>;
    /** Leave the preview and return to the chooser (the nested-flow back affordance). */
    onback: () => void;
    /** Where the reader lands (`#/<slug>`). Absent: the library's front page. */
    target?: string;
    lede?: string;
    backlabel?: string;
  }
  let {
    previewtree,
    onback,
    target,
    lede = "Your finished site. Nothing is published yet.",
    backlabel,
  }: Props = $props();

  let host = $state<HTMLDivElement | null>(null);
  let phase = $state<"loading" | "ready" | "error">("loading");
  let errorMsg = $state("");

  /** A link to another site opens beside Studio: here it would put that site in Studio's place. */
  function besideStudio(e: MouseEvent) {
    const link = e.composedPath().find((n): n is HTMLAnchorElement => n instanceof HTMLAnchorElement);
    if (link && /^(https?|mailto):/i.test(link.getAttribute("href") ?? "")) { link.target = "_blank"; link.rel = "noopener noreferrer"; }
  }

  // Build + mount once per open. The component is created fresh each time the phase is entered, so
  // there is no re-entrancy to guard here — the element is torn down with the component.
  $effect(() => {
    const mountPoint = host;
    if (!mountPoint) return;
    let cancelled = false;
    void (async () => {
      try {
        // Both halves in parallel: the element module and the tree projection are independent.
        // Untracked: building the tree stores the edits that are not stored yet, and so writes the state that it
        // reads. This effect would then run again for its own save, without end, and the preview would never show.
        const [, tree] = await Promise.all([defineReader(), untrack(previewtree)]);
        if (cancelled) return;
        const el = document.createElement("archie-viewer") as HTMLElement & {
          openLibraryFs(fs: Filesystem): Promise<void>;
        };
        if (target) el.setAttribute("target", target);
        // The dialogs' Tab-trap lists only light-DOM controls. Without a stop on the host, Tab never
        // enters the reader's shadow root.
        el.addEventListener("click", besideStudio, true);
        el.tabIndex = 0;
        el.setAttribute("role", "region");
        el.setAttribute("aria-label", "Preview of the reader");
        // A site cannot carry the title face (reader-fonts.ts of render-core), so its preview does not show it.
        el.style.setProperty("--font-title", "var(--font-heading)");
        el.style.display = "block";
        el.style.height = "100%";
        el.style.minHeight = "0"; // on a phone on its side this box is lower than the reader's own least height
        mountPoint.replaceChildren(el);
        await el.openLibraryFs(tree.fs);
        if (cancelled) return;
        phase = "ready";
      } catch (e) {
        if (cancelled) return;
        errorMsg = e instanceof Error ? e.message : "Couldn't build a preview of this library.";
        phase = "error";
      }
    })();
    return () => { cancelled = true; };
  });
</script>

<header>
  <p class="eyebrow">Preview</p>
  <h2>As a reader sees it</h2>
  <p class="lede">{lede}</p>
</header>

<div class="stage" class:busy={phase !== "ready"}>
  {#if phase === "error"}
    <p class="err" role="alert">{errorMsg}</p>
  {:else if phase === "loading"}
    <p class="wait">Building the preview…</p>
  {/if}
  <div class="mount" bind:this={host}></div>
</div>

<div class="actions">
  <button type="button" class="btn btn-ghost" onclick={onback}>{#if backlabel}{backlabel}{:else}<Icon of={icon.arrowLeft} /> Back{/if}</button>
</div>

<style>
  /* The reader needs room, so the dialog that holds it takes the window and this box takes what the words leave. */
  :global(.canvas-dialog):has(> .stage) {
    display: flex; flex-direction: column;
    width: min(90rem, calc(100vw - var(--space-8))); height: calc(100dvh - var(--space-8));
  }
  .stage { position: relative; flex: 1 0 12rem; border: 1px solid var(--border-canvas); border-radius: var(--radius); overflow: hidden; background: var(--paper); }
  .lede { margin-bottom: var(--space-3); }
  @media (max-width: 720px), (max-height: 500px) {
    :global(.canvas-dialog):has(> .stage) { --dialog-pad: var(--space-3); width: calc(100vw - var(--space-4)); height: calc(100dvh - var(--space-4)); max-height: none; }
    header > .eyebrow { display: none; }
  }
  @media (max-height: 500px) { .lede { display: none; } }
  /* A grid is taller than this box; without a scroll the last rows cannot be reached. */
  .mount { position: absolute; inset: 0; overflow-y: auto; }
  .stage.busy .mount { visibility: hidden; }
  .wait, .err { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; padding: 1rem; text-align: center; font-family: var(--font-ui); font-size: var(--text-ui-sm, 0.85rem); }
  .err { color: var(--semantic-error); }
</style>
