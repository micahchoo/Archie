<script lang="ts">
  // The reader as Archie's own app: it fills the window, and it owns the page's address and title. What only
  // this page needs is here, so that ViewerShell can stand in any page.
  import { onMount } from "svelte";
  import { rememberOwnLibrary } from "../own-library.js";
  import { hashHost } from "@render/reader/hash-host";
  import { HOME } from "../home-library.js";
  import ViewerShell from "@render/reader/ViewerShell.svelte";

  // The build of Archie's own site knows its address (ADR-0013; PUBLIC_CANONICAL_ORIGIN, set by build-gh-pages.sh). Said
  // in the console, for whoever deploys it: a visitor can do nothing about it, and what they open and share works.
  // A prop from ViewerApp.astro, because Vite does not put import.meta.env.PUBLIC_* into client islands.
  let { expectedBase }: { expectedBase?: string | undefined } = $props();
  onMount(() => {
    if (expectedBase && !location.href.startsWith(expectedBase)) {
      console.warn(`Archie: this site was built for ${expectedBase} and is at ${location.href}. Links work here, but link previews, the sitemap and search engines may still name the old address. Change archie.config.json and deploy again.`);
    }
  });

  // Until this event the page shows its own body (ViewerApp.astro).
  const onready = () => { window.dispatchEvent(new Event("archie:viewer-ready")); };
</script>

<div class="window"><ViewerShell host={hashHost()} home={HOME} {onready} onownlibrary={rememberOwnLibrary} /></div>

<style>
  .window { height: 100dvh; }
</style>
