<script lang="ts">
  // The name of the site, asked once, before the first copy that other people see. Without one the site says "Archie
  // Library", and a visitor asks who Archie is.
  //
  // Prior art: Google Sites asks for the site's name and address in its Publish box.
  import DialogHead from "./DialogHead.svelte";

  let { onnext, onback, onclose }: { /** "" when the person gave none. */ onnext: (name: string) => void; onback: () => void; onclose: () => void } = $props();
  let name = $state("");
</script>

<DialogHead title="What is the name of your library?" {onback} {onclose} />
<p class="lede">Other people see it first, at the top of every page. Without a name, it says “Archie Library”.</p>
<form onsubmit={(e) => { e.preventDefault(); onnext(name.trim()); }}>
  <label><span class="field-head">Name</span>
    <!-- svelte-ignore a11y_autofocus -->
    <input dir="auto" autofocus bind:value={name} placeholder="For example: St Mary’s Church" autocomplete="off" aria-describedby="name-note" />
  </label>
  <p class="note" id="name-note">You can leave it empty. To change it later, open Library details.</p>
  <div class="actions"><button type="submit" class="btn btn-primary">Next</button></div>
</form>

<style>
  label { display: flex; flex-direction: column; gap: var(--space-1); }
</style>
