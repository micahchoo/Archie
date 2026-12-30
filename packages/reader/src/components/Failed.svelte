<script lang="ts">
  // Something did not open. Without a network a reload would take the whole page away, with what the visitor still has of
  // it. So the page is asked for first, and when the network is back, what was wanted opens by itself.
  // PRIOR ART: static-pages.ts and Studio's boot-error.js ask before they reload. Google Docs and Slack say "Trying to
  // connect" and go on at the browser's `online` event; that event alone proves nothing (HTML, 8.9.1.4).
  import { onMount } from "svelte";
  import { whyNotLoaded } from "@render/core";
  import Status from "@render/svelte/Status.svelte";
  import { useReader } from "../reader.svelte.js";

  let { text, what, from = location.href, strip = false, part = false, run }: {
    text: string;
    /** "exhibit" or "library", for the words that say that there is no network. A strip has its own words. */
    what?: string;
    /** The address that it comes from. */
    from?: string | undefined;
    strip?: boolean;
    /** A file of the program is missing. The browser does not ask for it again until the page is loaded anew. */
    part?: boolean;
    /** The way to open it in its place. Without one the reader starts again. */
    run?: () => void;
  } = $props();
  const { host } = useReader();

  const sayWhy = () => (what ? whyNotLoaded(what, from) : null);
  let why = $state(sayWhy());
  let asking = $state(false), silent = $state(false);
  // svelte-ignore state_referenced_locally
  const inPlace = run ?? (part || host.whole ? undefined : host.restart);

  async function again() {
    if (asking) return;
    if (inPlace) return inPlace();
    asking = true;
    const answers = !/^https?:$/.test(location.protocol)
      || await fetch(location.href, { cache: "reload", signal: AbortSignal.timeout(15_000) }).then((page) => page.ok, () => false);
    asking = false;
    if (gone) return;
    silent = !answers;
    if (answers) location.reload();
  }
  function changed() {
    const waited = why !== null || silent;
    why = sayWhy();
    // Not for a strip, whose visitor is reading, and not the page of somebody else.
    if (navigator.onLine && waited && !strip && (inPlace || host.whole)) void again();
  }
  let gone = false;
  onMount(() => {
    for (const to of ["online", "offline"]) window.addEventListener(to, changed);
    return () => { gone = true; for (const to of ["online", "offline"]) window.removeEventListener(to, changed); };
  });
  const label = $derived(asking ? "Trying…" : why || silent || run ? "Try again" : inPlace || host.whole ? "Reload" : "Reload the page");
</script>

<Status error {strip} text={silent ? "Still no answer. Check your connection, and try again." : why ?? text} action={{ label, run: again }} />
