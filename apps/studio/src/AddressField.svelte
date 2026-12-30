<script lang="ts">
/**
 * @surface paper
 * @composes a field of DetailsEditor
 * @variants as it is; changed, with what the change does to links and the button for it; readonly (the form around it is off)
 * @constraint nothing changes before the button or Enter: all files and notes of the exhibit move, and links on other sites break
 */
  import { onDestroy } from "svelte";
  import type { Wait } from "./copy-wait.js";
  import { LONGEST_ADDRESS, addressRefusal, isFromTitle, offeredAddress, typedAddress } from "./slug.js";

  let { slug, title, base, onaddress }: {
    slug: string;
    title: string;
    /** Where the library is on the web, with the slash at its end. "" when that is not known. */
    base: string;
    /** Resolves to null when the exhibit has the new address, or to why it does not, for the person. */
    onaddress: (slug: string, wait: Wait) => Promise<string | null>;
  } = $props();

  const id = $props.id();
  let input = $state<HTMLInputElement>();
  let typed = $state<string | null>(null);
  let refused = $state<string | null>(null);
  let moving = $state(false);
  /** What it waits for, before it goes on by itself. */
  let waits = $state<string | null>(null);
  let stop = new AbortController();
  onDestroy(() => stop.abort());
  const next = $derived(typed === null ? slug : typedAddress(typed));
  const changed = $derived(typed !== null && next !== slug);
  /** Said while the person types: after the button it would be late. */
  const wrong = $derived(refused ?? (changed && (next === "" || next.length > LONGEST_ADDRESS) ? addressRefusal(next, slug, []) : null));
  /** What a new exhibit with this title would get. */
  const ofTitle = $derived(offeredAddress(title));
  const offersTitle = $derived(typed === null && ofTitle !== "" && !isFromTitle(slug, title) && slug !== ofTitle);

  function write(address: string | null) { typed = address; refused = null; input?.focus(); }
  async function change() {
    if (!changed || moving) return;
    refused = addressRefusal(next, slug, []);
    if (refused !== null) return;
    typed = next;
    moving = true;
    try {
      stop = new AbortController();
      const { signal } = stop, why = await onaddress(next, { signal, tell: (what) => { waits = what; } });
      refused = signal.aborted ? null : why; // who stops it knows why
      if (why === null) typed = null;
    } catch (e) {
      console.error("[address] the exhibit did not get its new address", e);
      refused = "The address was not changed. Try again.";
    } finally { moving = false; waits = null; }
  }
  function cancel() { if (moving) { stop.abort(); input?.focus(); } else write(null); }
  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Enter") { e.preventDefault(); void change(); }
    if (e.key === "Escape" && typed !== null && (!moving || waits !== null)) { e.stopPropagation(); cancel(); }
  }
</script>

<div class="field">
  <label class="field-head" for={id}>Address</label>
  <input dir="auto" {id} bind:this={input} data-address value={typed ?? slug} readonly={moving} spellcheck="false" autocapitalize="off" autocomplete="off"
    aria-invalid={wrong !== null} aria-describedby="{id}-where {id}-links {id}-refused"
    oninput={(e) => { typed = e.currentTarget.value; refused = null; }} {onkeydown} />
  <p id="{id}-where">{#if !next}{:else if base}{base}<wbr /><b>{next}</b>/{:else}The web address will end with <b>/{next}/</b>{/if}</p>
  <div id="{id}-links">
    {#if changed && next}
      <p>{#if base}The next publish removes {base}<wbr />{slug}/ from your website, and links to it stop working.{:else}If this exhibit is on a website, the next publish there removes the old address, and links to it stop working.{/if} Links inside this library still work.</p>
    {/if}
  </div>
  <p class="refused" id="{id}-refused" role="alert">{wrong ?? ""}</p>
  <p role="status">{waits}</p>
  {#if changed}
    <div class="acts">
      <button type="button" class="btn btn-primary" disabled={moving} onclick={change}>{waits !== null ? "Waiting…" : moving ? "Changing…" : "Change address"}</button>
      <button type="button" class="btn btn-ghost" disabled={moving && waits === null} onclick={cancel}>Cancel</button>
    </div>
  {:else if offersTitle}
    <div class="acts"><button type="button" class="btn btn-ghost" onclick={() => write(ofTitle)}>Use the title: {ofTitle}</button></div>
  {/if}
</div>

<style>
  .field { display: flex; flex-direction: column; gap: var(--space-1); }
  input {
    font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-primary); background: var(--surface-paper-card);
    border: 1px solid var(--border-control); border-radius: var(--radius-sm); padding: var(--space-2) var(--space-3); width: 100%; box-sizing: border-box;
  }
  input[aria-invalid="true"] { border-color: var(--semantic-error); }
  p { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-xs); line-height: 1.5; color: var(--ink-paper-secondary); overflow-wrap: anywhere; }
  p:empty { display: none; }
  .acts { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-1); }
  .acts button { overflow-wrap: anywhere; }
  b { font-weight: 600; color: var(--ink-paper-primary); }
  .refused { font-size: var(--text-ui-sm); color: var(--semantic-error); }
</style>
