<script lang="ts">
/**
 * @surface dialog
 * @composes DialogHead
 * @variants a note, a section; versions that differ, that say the same, one that is a deletion; read-only
 * @constraint a version is text to read, and only its button chooses; one veil at a time (modality)
 */
  // Two people changed the same note or section. The author reads the versions beside each other and says which one
  // to keep. It opens only when asked for (Archie-d71c); what waits is said on the pages of the exhibit.
  import { tick, untrack, type Snippet } from "svelte";
  import DialogHead from "./DialogHead.svelte";
  import { scrimmed, trapFocus, modality } from "./modality.svelte.js";
  import type { ReviewCase } from "./review-cases.js";

  let { cases, first, canWrite, onclose, onsettled, status }: {
    cases: readonly ReviewCase[];
    /** The note or section that the author pressed Review for. The others come after it. */
    first?: string | undefined;
    canWrite: boolean;
    onclose: () => void;
    /** The last one is settled, and the window has closed. */
    onsettled: () => void;
    /** What was just done, with its Undo, while more is left to choose. */
    status?: Snippet | undefined;
  } = $props();

  const uid = $props.id();
  const current = $derived(cases.find((c) => c.id === first) ?? cases[0]);
  let sheet = $state<HTMLElement>();
  let chosen = $state(false);

  function choose(act: () => void) {
    act();
    if (cases.length === 0) { onclose(); onsettled(); return; }
    chosen = true;
    void tick().then(() => { sheet?.focus(); if (sheet) sheet.scrollTop = 0; }); // the pressed button is gone
  }
  // Its Undo was pressed, and is gone with the line.
  $effect(() => { if (chosen && !status && sheet && !sheet.contains(document.activeElement)) sheet.focus(); });
  // Settled in another way (an Undo, a colleague's file): there is nothing to ask any more.
  $effect(() => { if (cases.length === 0) untrack(onclose); });
</script>

{#if current}
  <div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
  <div bind:this={sheet} class="dialog canvas-dialog" role="dialog" aria-modal="true" aria-labelledby="{uid}-title" aria-describedby="{uid}-lede" tabindex="-1"
    use:scrimmed={{ onClose: onclose }} onkeydown={trapFocus}>
    <DialogHead id="{uid}-title" title={`This ${current.kind} has ${current.versions.length === 2 ? "two" : current.versions.length} versions`} {onclose} />
    <p class="lede" id="{uid}-lede">
      {current.same ? "They say the same. Keep either one." : "It was changed in two places at once. Read them, and choose what to keep."}
      {#if !canWrite}You can choose in the tab that can edit.{/if}
      {#if cases.length > 1}{cases.length} are left to review.{/if}
    </p>
    {#if chosen && status}<div class="said" role="status">{@render status()}</div>{/if}
    <div class="versions">
      {#each current.versions as v, i (v.rev)}
        <section aria-labelledby="{uid}-who-{i}">
          <p class="who" id="{uid}-who-{i}"><strong>{v.who}</strong>{#if v.when}<span>{v.when}</span>{/if}</p>
          <div class="words">
            {#if v.deleted}
              <p class="none">Deleted</p>
            {:else}
              {#if v.title !== undefined}<h3 dir="auto" class:none={!v.title}>{v.title || "No title"}</h3>{/if}
              <p class="text" dir="auto" class:none={!v.text}>{v.text || "No text"}</p>
            {/if}
          </div>
          {#each v.facts as fact (fact)}<p class="fact">{fact}</p>{/each}
          {#if canWrite}
            <button type="button" class="btn btn-ghost" data-one-press aria-describedby="{uid}-who-{i}" onclick={() => choose(() => current.keep(v.rev))}>{v.deleted ? `Delete the ${current.kind}` : "Keep this version"}</button>
          {/if}
        </section>
      {/each}
    </div>
    {#if canWrite && current.canKeepAll}
      <div class="actions">
        <p class="note" id="{uid}-all">{current.versions.length === 2 ? "The other version becomes" : "The other versions become"} {current.versions.length === 2 ? `a ${current.kind} of its own` : `${current.kind}s of their own`}.</p>
        <button type="button" class="btn btn-ghost" data-one-press aria-describedby="{uid}-all" onclick={() => choose(current.keepAll)}>{current.versions.length === 2 ? "Keep both" : "Keep all"}</button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .dialog { width: min(52rem, calc(100vw - var(--space-8))); }
  .said { margin-bottom: var(--space-4); }
  .versions { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(16rem, 100%), 1fr)); gap: var(--space-4); }
  section { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; box-sizing: border-box; padding: var(--space-4); background: var(--surface-paper); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius); }
  section p, h3 { margin: 0; overflow-wrap: anywhere; }
  .who { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-3); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  .who strong { font-weight: 600; color: var(--ink-paper-primary); }
  .words { flex: 1; display: grid; align-content: start; gap: var(--space-1); }
  h3 { font-family: var(--font-heading); font-size: 1.25rem; font-weight: 400; line-height: 1.3; word-spacing: 0.08em; }
  .text { font-family: var(--font-reading); font-size: var(--text-note); line-height: 1.6; color: var(--ink-paper-primary); white-space: pre-wrap; }
  .fact, .none { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.5; color: var(--ink-paper-secondary); }
  section > button { align-self: start; margin-top: var(--space-2); }
  .actions .note { margin: 0; font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
</style>
