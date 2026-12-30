<script lang="ts">
/**
 * @surface dialog
 * @composes DialogHead, canvas-dialog (atmosphere.css), modality
 * @variants items of one exhibit; items of many (All items); the only exhibit, so the new one is the only choice
 * @constraint while the items move, nothing closes it: the store is in between. While it waits for a copy that is being made, Cancel stops it
 */
  // Where the chosen items go: to an exhibit that is there, or to a new one.
  import type { Wait } from "./copy-wait.js";
  import DialogHead from "./DialogHead.svelte";
  import { sortExhibits } from "./library-home.js";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";
  import { sectionsLosingAcross, type ItemPlace } from "./removal.js";
  import { exhibitNames } from "./exhibit-names.js";
  import type { ExhibitMeta } from "./store.js";

  let { items, exhibits, published, onmove, onclose }: {
    /** What was chosen, in its order. */
    items: readonly ItemPlace[];
    /** All of the author's own exhibits. No examples: nothing is stored in them. */
    exhibits: readonly ExhibitMeta[];
    /** The library is on a website that Archie knows. */
    published: boolean;
    /** Resolves to null when the items are there, or to why they are not, for the person. `going` is without those that are
     *  in that exhibit already. */
    onmove: (to: { slug: string } | { title: string }, going: ItemPlace[], wait: Wait) => Promise<string | null>;
    onclose: () => void;
  } = $props();

  const NEW = "/new"; // no address has a slash
  /** The exhibit that all of them are in is no place to go. */
  const others = $derived(sortExhibits(exhibits.filter((e) => items.some((i) => i.slug !== e.slug)), "name"));
  let picked = $state("");
  const to = $derived(others.length === 0 ? NEW : picked);
  let title = $state("");
  const going = $derived(items.filter((i) => i.slug !== to));
  const stay = $derived(items.length - going.length);
  const warning = $derived(sectionsLosingAcross(going, exhibits));
  const many = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;
  const nameOf = $derived(exhibitNames(exhibits));
  const ready = $derived(to === NEW ? title.trim() !== "" : to !== "");

  let moving = $state(false);
  let refused = $state<string | null>(null);
  const stop = new AbortController();
  /** What it waits for, before it goes on by itself. */
  let waits = $state<string | null>(null);
  const close = () => { if (moving && waits === null) return; stop.abort(); onclose(); };
  async function move() {
    if (!ready || moving) return;
    moving = true;
    refused = null;
    try {
      refused = await onmove(to === NEW ? { title: title.trim() } : { slug: to }, going, { signal: stop.signal, tell: (why) => { waits = why; } });
    } catch (e) {
      console.error("[move] the items did not move", e);
      refused = "The items were not moved. Try again.";
    }
    moving = false;
    if (stop.signal.aborted) return;
    if (refused === null) onclose();
  }
</script>

<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div class="dialog canvas-dialog" role="dialog" aria-modal="true" aria-labelledby="move-items-title" aria-describedby="move-items-links move-items-section" aria-busy={moving} tabindex="-1" use:scrimmed={{ onClose: close }} onkeydown={trapFocus}>
  <DialogHead id="move-items-title" title={`Move ${many(items.length)}`} onclose={close} />
  <form onsubmit={(e) => { e.preventDefault(); void move(); }}>
    {#if others.length > 0}
      <label>
        <span class="field-head">To</span>
        <!-- svelte-ignore a11y_autofocus -->
        <select bind:value={picked} disabled={moving} autofocus>
          <option value="" disabled>Choose an exhibit</option>
          <option value={NEW}>New exhibit…</option>
          {#each others as e (e.slug)}<option value={e.slug}>{nameOf(e)}</option>{/each}
        </select>
      </label>
    {/if}
    {#if to === NEW}
      <label>
        <span class="field-head">Title of the new exhibit</span>
        <!-- svelte-ignore a11y_autofocus -->
        <input dir="auto" type="text" bind:value={title} disabled={moving} autocomplete="off" autofocus={others.length === 0} />
      </label>
    {/if}
    {#if stay > 0}<p>{stay === 1 ? "1 item is" : `${stay} items are`} in this exhibit already.</p>{/if}
    <p>Notes, tags and history go with the items. Links inside this library still work.</p>
    <!-- The web address of an item has the one of its exhibit in it. -->
    <p id="move-items-links">{published ? "The next publish removes the old web addresses of these items from your website, and links to them stop working." : "If these items are on a website, the next publish there removes their old web addresses, and links to them stop working."}</p>
    {#if warning}<p class="warning" id="move-items-section">{warning}</p>{/if}
    {#if refused}<p class="refusal" role="alert">{refused}</p>{/if}
    <p role="status" class:none={waits === null}>{waits}</p>
    <div class="actions">
      <button type="button" class="btn btn-ghost" disabled={moving && waits === null} onclick={close}>Cancel</button>
      <!-- What it warns of can change with the exhibit that is chosen. -->
      <button type="submit" class="btn btn-primary" data-one-press aria-describedby="move-items-section" disabled={!ready || moving}>{waits !== null ? "Waiting…" : moving ? "Moving…" : `Move ${many(going.length)}`}</button>
    </div>
  </form>
</div>

<style>
  /* The rest of the look is .canvas-dialog in atmosphere.css. */
  .dialog { width: min(480px, 92vw); }
  form { display: flex; flex-direction: column; gap: var(--space-4); }
  label { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
  p:not(.refusal) { margin: 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.5; color: var(--ink-canvas-secondary); overflow-wrap: anywhere; }
  .none { position: absolute; }
  p.warning { color: var(--ink-canvas-primary); }
</style>
