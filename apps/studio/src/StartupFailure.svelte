<script lang="ts">
/**
 * @surface the start screen (index.html has its look)
 * @constraint only for a list of exhibits that cannot be read; nothing changes before the second press on “Start a new list”
 */
  // The ways on from a start that Archie refused. Without them the only one is to clear the site's data, which deletes
  // the pictures. The question before a new list is asked here and not in a dialog: the app and its dialogs did not start.
  import { tick } from "svelte";
  import { triggerBlobDownload } from "./binding.js";
  import { startNewList, type DamagedList } from "./library-boot.js";
  import { defaultLibraryRoot, isTauri } from "./tauri-fs.js";

  let { list }: { list: DamagedList } = $props();

  const desktop = isTauri(); // there the damaged file is in a folder that the person can open
  const FILE = "archie-damaged-library.json"; // as in DamagedCopyDialog
  const hasText = $derived((list.bytes?.byteLength ?? 0) > 0);
  let asking = $state(false);
  let said = $state("");
  // svelte-ignore state_referenced_locally
  let problem = $state(list.problem ?? "");
  let folder = $state("");
  let cancelButton = $state<HTMLButtonElement | null>(null);
  let startButton = $state<HTMLButtonElement | null>(null);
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
  async function ask(open: boolean) {
    asking = open;
    problem = said = "";
    await tick();
    (open ? cancelButton : startButton)?.focus();
  }
  function start() {
    try {
      startNewList();
      location.reload();
    } catch (e) {
      console.error("[store] the new list could not be asked for", e);
      problem = "That did not work. Reload the page, then try again.";
    }
  }
  /** `detail` counts the clicks on one spot: 2 is the rest of a double click on the first button. */
  const once = (act: () => void) => (e: MouseEvent) => { if (e.detail < 2) act(); };
</script>

<div class="failure">
  <p class="archie-boot-failure" role="alert">{list.message}</p>
  {#if asking}
    <section aria-labelledby="new-list-title">
      <h2 id="new-list-title">Start a new list?</h2>
      <div id="new-list-what">
        <p>Your pictures and notes stay stored, but you will not see them in Archie. The new list has only the examples. Titles, descriptions and the order of your items were in the old list, and they are not in the new one.{#if hasText}{" "}Archie keeps the damaged file.{/if}</p>
        {#if list.savedTo}<p>Archie stops saving to the {list.savedTo.kind} “{list.savedTo.name}”, so that the new list does not replace your copy there. To go back to that copy, open the Library menu and choose {list.savedTo.kind === "folder" ? "“Recent libraries…”" : "“Open a library file…”"}.</p>{/if}
      </div>
      <div class="actions">
        <button type="button" class="archie-boot-reload other" bind:this={cancelButton} onclick={once(() => void ask(false))}>Cancel</button>
        <button type="button" class="archie-boot-reload" aria-describedby="new-list-what" onclick={once(start)}>Start a new list</button>
      </div>
    </section>
  {:else}
    {#if list.savedTo}<p>You also saved this library in the {list.savedTo.kind} “{list.savedTo.name}”. That copy has a list of its own, and Archie did not change it.{#if list.mayStartNew}{" "}You can open it after you start a new list.{/if}</p>{/if}
    {#if list.mayStartNew}
      <p>Reload first: the list can be there again.{#if hasText && !desktop}{" "}If it is not, download the damaged file. It can still have your titles and texts in it.{/if}</p>
      {#if desktop && folder}<p>The library folder is <span class="path">{folder}</span></p>{/if}
    {:else}
      <p>Archie is also open in another tab. If your exhibits are there, go on in that tab and do not close it. If they are not, close it, then reload this one.</p>
    {/if}
    <div class="actions">
      <button type="button" class="archie-boot-reload" onclick={() => location.reload()}>Reload</button>
      {#if hasText && !desktop}<button type="button" class="archie-boot-reload other" onclick={once(download)}>Download the damaged file</button>{/if}
      {#if list.mayStartNew}<button type="button" class="archie-boot-reload other" bind:this={startButton} onclick={once(() => void ask(true))}>Start a new list…</button>{/if}
    </div>
  {/if}
  <p class="said" role="status">{said}</p>
  <p class="said" role="alert">{problem}</p>
</div>

<style>
  .failure { max-width: 34rem; margin-inline: auto; font: 400 1rem / 1.5 system-ui, sans-serif; text-align: start; }
  .failure p { margin: 1rem 0; }
  h2 { margin: 1.5rem 0 0; font: 600 1.15rem / 1.4 system-ui, sans-serif; }
  .path { overflow-wrap: anywhere; user-select: text; font-weight: 600; }
  .actions { display: flex; flex-wrap: wrap; gap: 0.75rem; margin-top: 1.5rem; }
  .other { background: transparent; color: #163e31; }
  .failure .said:empty { margin: 0; }
</style>
