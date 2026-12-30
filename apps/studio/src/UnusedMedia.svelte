<script lang="ts">
/**
 * @surface {canvas, paper}
 * @variants {a button beside a message, a row of About this app}
 * @constraint {looks when it is shown, and when the library changes; it removes nothing: FreeSpaceDialog and DamagedCopyDialog ask first}
 */
  // How much space the unused media take, and the door to remove them. Beside a message it is there only when there
  // is something to remove, or when nobody can tell.
  import { untrack } from "svelte";
  import { isTauri } from "./tauri-fs.js";
  import { formatBytes } from "./storage-quota.svelte.js";
  import { UnreadableLibraryError, findUnusedMedia, whyKept, whyNoOffer, type LibrarySpace, type UnusedMedia } from "./unused-media.js";

  let { space, changed, row = false, onask }: {
    space: LibrarySpace;
    /** Another value means: look again. */
    changed: readonly unknown[];
    row?: boolean;
    onask: (offer: UnusedMedia) => void;
  } = $props();
  const uid = $props.id();

  let found = $state.raw<UnusedMedia | null>(null);
  let problem = $state<string | null>(null);
  let looks = $state(true);
  let turn = 0, running = false;

  async function look() {
    if (running) return; // it looks again at its end
    running = looks = true;
    let mine: number;
    do {
      mine = turn;
      let next: UnusedMedia | null = null, why = await whyNoOffer(space);
      if (why === null) {
        try { next = await findUnusedMedia(space); }
        catch (e) {
          if (!(e instanceof UnreadableLibraryError)) console.error("[store] the unused media are not known", e);
          why = e instanceof UnreadableLibraryError ? e.message : new UnreadableLibraryError(e).message;
        }
      }
      if (mine === turn) { found = next; problem = why; }
    } while (mine !== turn);
    running = looks = false;
  }
  $effect(() => {
    void changed;
    space.state();
    turn++;
    untrack(() => void look());
  });
  const bytes = $derived(found?.bytes ?? 0);
  const damaged = $derived(found?.damaged ?? null);
  const DAMAGED = "Archie once could not read a part of your library, and it kept a damaged copy of that part. The copy can name pictures that you need, so Archie can't tell which media are unused. You can download the copy, then remove it.";
  const EMPTY = "A part of your library was empty when Archie read it, so something can have been lost. Pictures of the lost part can still be stored here, so Archie can't tell which media are unused.";
  const empty = $derived(damaged?.bytes.byteLength === 0);
  const kept = $derived(found && whyKept(found));
  const why = $derived(damaged ? (empty ? EMPTY : DAMAGED) : problem);
</script>

{#snippet button()}
  <button type="button" class="btn btn-ghost free" aria-describedby={row ? `${uid}-what` : undefined} onclick={() => onask(found!)}>{damaged ? (empty ? "Empty copy…" : "Damaged copy…") : `Free ${formatBytes(bytes)}…`}</button>
{/snippet}

{#if row}
  <div class="row">
    <div class="label">
      <span class="title">Unused media</span>
      <span class="desc" id="{uid}-what">{why ?? (isTauri() ? "Left from items you deleted before you last opened Archie." : "Left from items you deleted and from imports that did not finish.")}{#if kept}{" "}{kept}{/if}</span>
    </div>
    <span class="value" role="status">
      {#if bytes > 0 || damaged}{@render button()}{:else if looks}Looking…{:else}{problem === null ? "None" : "Not known"}{/if}
    </span>
  </div>
{:else if bytes > 0}
  {@render button()}
{:else if why ?? kept}
  <span class="why">{why ?? kept}</span>
  {#if damaged}{@render button()}{/if}
{/if}

<style>
  .row { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-5); }
  .label { display: flex; flex-direction: column; gap: var(--space-1); }
  .title { font-family: var(--font-ui); font-size: var(--text-note); color: var(--ink-paper-primary); }
  .desc { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.5; color: var(--ink-paper-secondary); }
  .value { font-size: var(--text-note); color: var(--ink-paper-secondary); white-space: nowrap; }
  .free { flex: none; padding: 0 var(--space-3); }
  .why { flex-basis: 100%; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-canvas-primary); }
</style>
