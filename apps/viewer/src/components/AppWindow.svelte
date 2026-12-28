<script lang="ts">
  // The reader as Archie's own app: it fills the window, and it owns the page's address and title. What only
  // this page needs is here, so that ViewerShell can stand in any page.
  import { onMount } from "svelte";
  import { rememberOwnLibrary } from "../own-library.js";
  import { hashHost } from "@render/reader/hash-host";
  import { HOME } from "../home-library.js";
  import ViewerShell from "@render/reader/ViewerShell.svelte";

  // Origin-drift observability (ADR-0013): canonical builds bake the expected origin
  // (PUBLIC_CANONICAL_ORIGIN, set only by build-gh-pages.sh); if this build serves from anywhere
  // else, the config and the deploy have drifted — every minted ?src=/og/sitemap URL is breaking.
  // Third-party publishes don't bake the var and never see this.
  // Passed by ViewerApp.astro's frontmatter (where build-time env exists) — Vite does not
  // define-replace import.meta.env.PUBLIC_* inside client islands, so a prop carries it.
  let { expectedBase }: { expectedBase?: string | undefined } = $props();
  let siteAddressMismatch = $state(false);
  onMount(() => {
    if (expectedBase && !location.href.startsWith(expectedBase)) {
      siteAddressMismatch = true;
      console.warn(`Archie: this canonical build expects to serve at ${expectedBase} but is at ${location.href} — minted absolute URLs (share links, og:image, sitemap) are broken. Update archie.config.json and redeploy.`);
    }
  });

  // Until this event the page shows its own body (ViewerApp.astro).
  const onready = () => { window.dispatchEvent(new Event("archie:viewer-ready")); };
</script>

<div class="window"><ViewerShell host={hashHost()} home={HOME} {onready} onownlibrary={rememberOwnLibrary} {siteAddressMismatch} /></div>

<style>
  .window { height: 100dvh; }
</style>
