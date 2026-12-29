<script lang="ts">
/**
 * @surface paper
 * @composes a field of DetailsEditor
 * @variants the address follows the title; the address changes only here; readonly (the form around it is off)
 * @constraint the address changes when the field is left, not on each letter, because all files and notes of the exhibit move
 */
  import { addressRefusal, typedAddress } from "./slug.js";

  let { slug, base, follows, onaddress }: {
    slug: string;
    /** Where the library is on the web, with the slash at its end. "" when that is not known. */
    base: string;
    /** Nobody has a link yet, so the address still changes with the title. */
    follows: boolean;
    /** Resolves to null when the exhibit has the new address, or to why it does not, for the person. */
    onaddress: (slug: string) => Promise<string | null>;
  } = $props();

  const id = $props.id();
  let typed = $state<string | null>(null);
  let refused = $state<string | null>(null);
  let moving = $state(false);
  const next = $derived(typed === null ? slug : typedAddress(typed));

  async function leave() {
    if (typed === null || moving) return;
    if (next === slug) { typed = refused = null; return; }
    refused = addressRefusal(next, slug, []);
    if (refused !== null) return;
    typed = next;
    moving = true;
    try {
      refused = await onaddress(next);
      if (refused === null) typed = null;
    } catch (e) {
      console.error("[address] the exhibit did not get its new address", e);
      refused = "The address was not changed. Try again.";
    } finally { moving = false; }
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); void leave(); }
    if (e.key === "Escape" && typed !== null && !moving) { e.stopPropagation(); typed = refused = null; }
  }
</script>

<div class="field">
  <label class="field-head" for={id}>Address</label>
  <input {id} value={typed ?? slug} readonly={moving} spellcheck="false" autocapitalize="off" autocomplete="off"
    aria-invalid={refused !== null} aria-describedby="{id}-where {id}-links {id}-refused"
    oninput={(e) => { typed = e.currentTarget.value; refused = null; }} onblur={leave} {onkeydown} />
  <p class="where" id="{id}-where">{#if base}{base}<wbr /><b>{next}</b>/{:else}The web address will end with <b>/{next}/</b>{/if}</p>
  <p id="{id}-links">{follows ? "The address follows the title until you publish this exhibit or save a copy." : "If you change it, links to the old address stop working. Links inside this library still work."}</p>
  <p class="refused" id="{id}-refused" role="alert">{refused ?? ""}</p>
  <p class="moving" role="status">{moving ? "Changing the address…" : ""}</p>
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
  b { font-weight: 600; color: var(--ink-paper-primary); }
  .refused { font-size: var(--text-ui-sm); color: var(--semantic-error); }
</style>
