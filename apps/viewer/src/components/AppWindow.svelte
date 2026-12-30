<script lang="ts">
  // The reader as Archie's own app: it fills the window, and it owns the page's address and title. What only
  // this page needs is here, so that ViewerShell can stand in any page.
  import { onMount } from "svelte";
  import { isTauri } from "@render/core/is-tauri";
  import { rememberOwnLibrary } from "../own-library.js";
  import { hashHost } from "@render/reader/hash-host";
  import { HOME } from "../home-library.js";
  import type { ReaderHost } from "@render/reader/host";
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

  // The desktop app: its addresses open nowhere else, and its web view lacks some keys of a browser.
  const inApp = isTauri();
  if (inApp) void import("@render/core/desktop-keys").then((m) => m.desktopKeys(window));
  const host: ReaderHost = inApp
    ? { ...hashHost(), link: () => null, noLink: "This is the library on your computer, so there is no link to it. To get one, publish it in Studio (View > Studio), and press Share on the website." }
    : hashHost();

  // Until this event the page shows its own body (ViewerApp.astro).
  const onready = () => { window.dispatchEvent(new Event("archie:viewer-ready")); };
</script>

<div class="window"><ViewerShell host={host} home={HOME} {onready} onownlibrary={rememberOwnLibrary} /></div>

<style>
  .window { height: 100dvh; }
</style>
