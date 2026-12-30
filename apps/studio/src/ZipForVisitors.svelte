<script lang="ts">
  // The window after the zip for visitors is saved: put it online, give its address, and take the link or the code.
  // Only this copy gets them. A working copy holds earlier versions, deleted notes and hidden items, so its window
  // speaks to nobody who runs a website (ADR-0028).
  import type { Snippet } from "svelte";
  import archieConfig from "../../../archie.config.json"; // the one source of the address (ADR-0013)
  import DialogHead from "./DialogHead.svelte";
  import { embedPolicy, viewerEmbedSnippet, viewerShareLink } from "./share-link.js";

  let { onclose, children }: {
    onclose: () => void;
    /** The name of the file, and what it lacks. */
    children: Snippet;
  } = $props();

  const CANONICAL_VIEWER = `${archieConfig.canonicalOrigin}${archieConfig.viewerPath}`;
  const CANONICAL_HOST = new URL(CANONICAL_VIEWER).host;
  // @v1.14 is what every recipe pins. A release that is not on the CDN yet must not be named here: the copied
  // snippet would load nothing.
  const CDN_RUNTIME = "https://cdn.jsdelivr.net/gh/micahchoo/Archie@v1.14/dist/archie-viewer.js";
  let zipUrl = $state("");
  const link = $derived(viewerShareLink(CANONICAL_VIEWER, zipUrl));
  // The closing script tag is split, so that it does not end this block. The text is that of recipes/README.md §1.
  const element = $derived(`<script type="module" src="${CDN_RUNTIME}" crossorigin="anonymous"></scr` + `ipt>
<archie-viewer src="${zipUrl.trim().replaceAll('"', "%22")}"></archie-viewer>`);
  const policy = $derived(embedPolicy(zipUrl, CDN_RUNTIME));
  const frame = $derived(viewerEmbedSnippet(link));

  const canCopy = typeof navigator !== "undefined" && !!navigator.clipboard;
  let copied = $state("");
  function copy(what: string, text: string) {
    navigator.clipboard.writeText(text)
      .then(() => { copied = what; setTimeout(() => (copied = ""), 1500); })
      .catch(() => { copied = ""; }); // the text stays on the screen to select
  }
</script>

{#snippet code(what: string, text: string)}
  <pre><code>{text}</code></pre>
  {#if canCopy}<button type="button" class="btn btn-ghost" onclick={() => copy(what, text)}>{copied === what ? "Copied" : `Copy the ${what}`}</button>{/if}
{/snippet}

<DialogHead title="Your file for visitors is saved." {onclose} />
<div class="result">
  {@render children()}
  <p><strong>It is not online yet.</strong> First upload the file to your website. Then paste its address here, and Archie makes the link and the code.</p>
  <label>Address of the file
    <input dir="auto" type="url" placeholder="https://…/my-library-for-visitors.archie.zip" bind:value={zipUrl} autocomplete="off" spellcheck="false" />
  </label>
  {#if link}
    <h3>A link that opens it</h3>
    <p>Send this to anybody. It needs no Archie and no account.</p>
    {@render code("link", link)}
    <h3>Code that puts it in a page of yours</h3>
    <p>Paste this where your page takes HTML.</p>
    {@render code("code", element)}
    <details>
      <summary>Your page does not take this code?</summary>
      <p>Some places take out scripts: Notion, Substack, Squarespace, and some WordPress sites. Use this one there.</p>
      {@render code("other code", frame)}
    </details>
  {/if}
  <details>
    <summary>The library or its pictures do not come?</summary>
    <!-- The sentences of the reader: bootErrorMessage and whyNoAnswer (packages/reader/src/published.ts). -->
    <p><strong>“Couldn’t reach the library”, or “does not let other pages read this library”:</strong> the place where the file is must let other pages read it. Web hosts call this CORS. A website on GitHub Pages does it. A file in a GitHub release does not.</p>
    <p><strong>Nothing at all, no pictures, or “The rules of this page”:</strong> your page can have a list of what it may load, its Content-Security-Policy. {policy ? "Add this to it:" : "Paste the address of the file above, and the lines for that list are here."}</p>
    {#if policy}{@render code("lines", policy)}{/if}
  </details>
  <p class="muted">When you change something, make this file again and put it in the place of the old one. The link also needs the reader at <code>{CANONICAL_HOST}</code>. For an address that stands on its own, use “Put it on the web” in Publish.</p>
  <div class="actions"><button class="btn btn-primary" onclick={onclose}>Done</button></div>
</div>

<style>
  .result { display: flex; flex-direction: column; align-items: stretch; gap: var(--space-3); }
  .result > .btn, details .btn { align-self: flex-start; }
  p, label, details { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.6; color: var(--ink-paper-secondary); margin: 0; overflow-wrap: anywhere; }
  label { display: flex; flex-direction: column; gap: var(--space-1); color: var(--ink-paper-primary); }
  h3 { margin: var(--space-2) 0 calc(-1 * var(--space-2)); font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; color: var(--ink-paper-primary); }
  details { border-top: 1px solid var(--border-paper); padding-top: var(--space-2); }
  details p { margin: var(--space-1) 0 var(--space-2); }
  summary { color: var(--ink-paper-primary); border-radius: var(--radius-sm); }
  summary:hover { text-decoration: underline; text-underline-offset: 3px; }
  code { font-family: var(--font-mono); font-size: var(--text-ui-xs); color: var(--ink-paper-primary); }
  pre { margin: 0; padding: var(--space-3) var(--space-4); background: var(--surface-canvas-overlay); border-radius: var(--radius-sm); white-space: pre-wrap; word-break: break-all; }
  details pre { margin-bottom: var(--space-2); }
  .muted { color: var(--ink-paper-muted); font-size: var(--text-ui-xs); }
</style>
