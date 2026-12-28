<script lang="ts">
/**
 * @surface the start screen (index.html has its look)
 * @constraint only for a list of exhibits that cannot be read; nothing changes before the person has agreed to a question
 */
  // The ways on from a start that Archie refused. Without them the only one is to clear the site's data, which deletes
  // the pictures. The questions are asked here and not in a dialog: the app and its dialogs did not start.
  import { tick } from "svelte";
  import { triggerBlobDownload } from "./binding.js";
  import type { DamagedList } from "./damaged-list.js";
  import { startWith, type ListChoice } from "./library-boot.js";
  import { defaultLibraryRoot, isTauri } from "./tauri-fs.js";

  let { list }: { list: DamagedList } = $props();

  const desktop = isTauri(); // there the damaged file is in a folder that the person can open
  const FILE = "archie-damaged-library.json"; // as in DamagedCopyDialog
  const hasText = $derived((list.bytes?.byteLength ?? 0) > 0);
  const best = $derived(list.best);
  const day = (at: number) => new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeStyle: "short" }).format(at);
  /** “your list of 27 December 2026 at 14:05” */
  const bestName = $derived(best?.at == null ? "an earlier copy of your list" : `your list of ${day(best.at)}`);
  /** At most five by name. */
  const names = (all: string[]) => {
    const shown = all.length > 5 ? [...all.slice(0, 4).map((n) => `“${n}”`), `${all.length - 4} more`] : all.map((n) => `“${n}”`);
    return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown.join("");
  };
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  let asking = $state<"new" | "best" | null>(null);
  let said = $state("");
  // svelte-ignore state_referenced_locally
  let problem = $state(list.problem ?? "");
  let folder = $state("");
  let cancelButton = $state<HTMLButtonElement | null>(null);
  let startButton = $state<HTMLButtonElement | null>(null);
  let openButton = $state<HTMLButtonElement | null>(null);
  if (desktop) void defaultLibraryRoot().then((path) => { folder = path; }, () => {});

  function download() {
    problem = "";
    try {
      triggerBlobDownload(new Blob([list.bytes!], { type: "application/octet-stream" }), FILE, 60_000);
      said = `The download started. Look for “${FILE}” in your downloads.`;
    } catch (e) {
      console.error("[store] the damaged list was not downloaded", e);
      problem = "The download did not start. Reload the page, then try again.";
    }
  }
  async function ask(what: "new" | "best" | null) {
    const from = asking;
    asking = what;
    problem = said = "";
    await tick();
    (what ? cancelButton : from === "best" ? openButton : startButton)?.focus();
  }
  function start(choice: ListChoice) {
    try {
      startWith(choice);
      location.reload();
    } catch (e) {
      console.error("[store] the answer could not be kept", e);
      problem = "That did not work. Reload the page, then try again.";
    }
  }
  /** `detail` counts the clicks on one spot: 2 is the rest of a double click on the first button. */
  const once = (act: () => void) => (e: MouseEvent) => { if (e.detail < 2) act(); };
</script>

{#snippet linkEnds(which: string)}
  {#if list.savedTo}<p>Archie stops saving to the {list.savedTo.kind} “{list.savedTo.name}”, so that {which} does not replace your copy there. To go back to that copy, open the Library menu and choose {list.savedTo.kind === "folder" ? "“Recent libraries…”" : "“Open a library file…”"}.</p>{/if}
{/snippet}

<div class="failure">
  <p class="archie-boot-failure" role="alert">{list.message}</p>
  {#if asking === "best" && best}
    <section aria-labelledby="best-list-title">
      <h2 id="best-list-title">Open {bestName}?</h2>
      <div id="best-list-what">
        <p>It has {count(best.exhibits.length, "exhibit")} of yours, with {count(best.items, "item")}: {names(best.exhibits)}.</p>
        <p>What you added to the list after that is missing: exhibits, items and sections. Titles and texts are as they were then. Your notes are stored apart from the list, so you see the newest ones.</p>
        {#if best.absent.length > 0}<p>Not in this list, but still stored: {names(best.absent)}. You made {best.absent.length === 1 ? "it" : "them"} later, or you deleted {best.absent.length === 1 ? "it" : "them"} before. Archie does not show {best.absent.length === 1 ? "it" : "them"}, and keeps the files.</p>{/if}
        {#if hasText}<p>Archie keeps the damaged file too.</p>{/if}
        {@render linkEnds("this list")}
      </div>
      <div class="actions">
        <button type="button" class="archie-boot-reload other" bind:this={cancelButton} onclick={once(() => void ask(null))}>Cancel</button>
        <button type="button" class="archie-boot-reload" aria-describedby="best-list-what" onclick={once(() => start(best.from))}>Open this list</button>
      </div>
    </section>
  {:else if asking}
    <section aria-labelledby="new-list-title">
      <h2 id="new-list-title">Start a new list?</h2>
      <div id="new-list-what">
        <p>Your pictures and notes stay stored, but you will not see them in Archie. The new list has only the examples. Titles, descriptions and the order of your items were in the old list, and they are not in the new one.{#if hasText}{" "}Archie keeps the damaged file.{/if}</p>
        {#if best}<p>Archie also has {bestName}, and deletes it when you start a new one. To have your exhibits back, cancel, then open that list.</p>{/if}
        {@render linkEnds("the new list")}
      </div>
      <div class="actions">
        <button type="button" class="archie-boot-reload other" bind:this={cancelButton} onclick={once(() => void ask(null))}>Cancel</button>
        <button type="button" class="archie-boot-reload" aria-describedby="new-list-what" onclick={once(() => start("new"))}>Start a new list</button>
      </div>
    </section>
  {:else}
    {#if list.savedTo}<p>You also saved this library in the {list.savedTo.kind} “{list.savedTo.name}”. That copy has a list of its own, and Archie did not change it.{#if list.mayStartNew}{" "}You can open it after you {best ? "open a list here" : "start a new list"}.{/if}</p>{/if}
    {#if list.mayStartNew}
      <p>Reload first: the list can be there again.{#if best}{" "}If it is not, open {bestName}. Archie kept it.{:else if hasText && !desktop}{" "}If it is not, download the damaged file. It can still have your titles and texts in it.{/if}</p>
      {#if desktop && folder}<p>The library folder is <span class="path">{folder}</span></p>{/if}
    {:else}
      <p>Archie is also open in another tab. If your exhibits are there, go on in that tab and do not close it. If they are not, close it, then reload this one.</p>
    {/if}
    <div class="actions">
      <button type="button" class="archie-boot-reload" onclick={() => location.reload()}>Reload</button>
      {#if best}<button type="button" class="archie-boot-reload other" bind:this={openButton} onclick={once(() => void ask("best"))}>Open the earlier list…</button>{/if}
      {#if hasText && !desktop}<button type="button" class="archie-boot-reload other" onclick={once(download)}>Download the damaged file</button>{/if}
      {#if list.mayStartNew}<button type="button" class="archie-boot-reload other" bind:this={startButton} onclick={once(() => void ask("new"))}>Start a new list…</button>{/if}
    </div>
  {/if}
  <p class="said" role="status">{said}</p>
  <p class="said" role="alert">{problem}</p>
</div>

<style>
  .failure { max-width: 34rem; margin-inline: auto; font: 400 1rem / 1.5 "Archie UI", system-ui, sans-serif; text-align: start; }
  .failure p { margin: 1rem 0; }
  h2 { margin: 1.5rem 0 0; font: 400 1.25rem / 1.3 "Archie Heading", system-ui, sans-serif; word-spacing: 0.08em; }
  .path { overflow-wrap: anywhere; user-select: text; font-weight: 600; }
  .actions { display: flex; flex-wrap: wrap; gap: 0.75rem; margin-top: 1.5rem; }
  .failure .said:empty { margin: 0; }
</style>
