<script lang="ts">
/**
 * @surface the start screen (index.html has its look)
 * @constraint only when a start could not end a join; it changes nothing
 */
  // The ways on, as StartupFailure.svelte has them for a damaged list.
  let { message }: { message: string } = $props();
  let saving = $state(false);
  let said = $state("");
  let problem = $state("");
  async function save() {
    saving = true;
    said = problem = "";
    try {
      const { saveStoppedJoin } = await import("./stopped-join-copy.js"), name = await saveStoppedJoin();
      if (name !== null) said = `Your library is saved in “${name}”, together with what you were adding. You can open that file in Archie.`;
    } catch (e) {
      console.error("[store] the library was not saved", e);
      problem = "The library was not saved. Free some space on this device, then try again.";
    }
    saving = false;
  }
</script>

<div class="failure">
  <p class="archie-boot-failure" role="alert">{message}</p>
  <div class="actions">
    <button type="button" class="archie-boot-reload" disabled={saving} onclick={() => location.reload()}>Try again</button>
    <button type="button" class="archie-boot-reload other" disabled={saving} onclick={save}>{saving ? "Saving…" : "Save the library as a file"}</button>
  </div>
  <p class="said" role="status">{said}</p>
  <p class="said" role="alert">{problem}</p>
</div>

<style>
  .failure { max-width: 34rem; margin-inline: auto; font: 400 1rem / 1.5 "Archie UI", system-ui, sans-serif; text-align: start; overflow-wrap: anywhere; }
  .failure p { margin: 1rem 0; }
  .actions { display: flex; flex-wrap: wrap; gap: 0.75rem; margin-top: 1.5rem; }
  .failure .said:empty { margin: 0; }
</style>
