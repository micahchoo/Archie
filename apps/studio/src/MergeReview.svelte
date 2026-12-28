<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface {dialog}
 * @composes {Conflict resolution dialog}
 * @variants {open, closed; varying conflict count}
 * @constraint {modal: single-scrim invariant — opening one REPLACES another}
 */
  // Merge-review UI (CONTEXT collaboration UX — the #1 validation-priority invention; decision
  // Archie-d71c: MergeReview NON-BLOCKING). Drives the headless-tested AnnotationSession.conflicts/
  // conflictHeads/resolve. The "am I done? what happened?" summary now lives in App's status strip
  // (absent-when-idle) — this component is ONLY the "Review steps conflict cards at leisure" half: a
  // scrimmed surface (the shared modality contract, same as ShortcutsHelp/Publish) opened from that
  // strip's "Review" action, source-agnostic over however `conflicts` got populated (a merged zip
  // import or a live-sync session — this component reads nothing but the session/conflicts it's given).
  // KEEP-BOTH CUT: `keep()` calls session.resolve, which appends a keep-one-head merge node — the DAG
  // preserves the loser in history (MERGE-CONTRACT.md C12); there is no field-level merge here.
  import { commentTextOf, type AnnotationSession, type LogicalId, type AnnotationRecord } from "@render/core";
  import { scrimmed, trapFocus, modality } from "./modality.svelte.js";

  /** The resolution surface this dialog drives — the raw AnnotationSession, or the undo-aware wire
   *  (Archie-9da0): App passes the wire, so a "Keep this version" resolution lands in undo history
   *  like every other routed mutation instead of bypassing it. */
  type ResolveSession = Pick<AnnotationSession, "conflictHeads" | "resolve">;
  let { open, onclose, session, conflicts, onchange }: {
    open: boolean;
    onclose: () => void;
    session: ResolveSession;
    conflicts: string[];
    onchange: () => void;
  } = $props();

  const current = $derived(conflicts[0]);
  const heads = $derived<AnnotationRecord[]>(current ? session.conflictHeads(current as LogicalId) : []);

  function keep(head: AnnotationRecord) {
    // ADR-0007: tags (including legacy layers, folded into purpose:tagging bodies at load) ride on
    // `head.body`, so resolving with body+target preserves them — no separate `layers` arg needed.
    // C14: omitted interpretive fields inherit from whichever head carries them — which would let
    // "Keep this version" keep the LOSER's reading/emphasis, or pair the chosen target with the other
    // head's geo anchor. Pass the CHOSEN head's fields explicitly; the undefined guards keep the
    // inherit fallback for fields absent on both-or-this head (has-reading vs no-reading keeps it).
    session.resolve(current as LogicalId, {
      body: head.body,
      target: head.target,
      ...(head.motivation !== undefined ? { motivation: head.motivation } : {}),
      ...(head.reading !== undefined ? { reading: head.reading } : {}),
      ...(head.section !== undefined ? { section: head.section } : {}),
      ...(head.emphasis !== undefined ? { emphasis: head.emphasis } : {}),
      ...(head.wholeObject !== undefined ? { wholeObject: head.wholeObject } : {}),
      ...(head.geo !== undefined ? { geo: head.geo } : {}),
    });
    onchange();
    if (conflicts.length === 0) onclose(); // deriveds read fresh after onchange(); close only when none remain
  }
</script>

{#if open}
  <div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
  <div class="dialog canvas-dialog" role="dialog" aria-modal="true" aria-label="Review conflicting notes" tabindex="-1"
    use:scrimmed={{ onClose: onclose }} onkeydown={trapFocus}>
    <div class="head">
      <h2>{current ? "Two people edited this note" : "Nothing left to review"}</h2>
      <button type="button" class="close-x" onclick={onclose} aria-label="Close"><Icon of={icon.close} /></button>
    </div>
    {#if current}
      <p class="lede">Keep one version. The other stays in history.{#if conflicts.length > 1} {conflicts.length} notes left to review.{/if}</p>
      {#each heads as h (h.rev)}
        <button class="side" onclick={() => keep(h)}>
          <span class="who">{h.lastEditor}</span>
          <span class="text">{commentTextOf(h) ?? "(empty)"}</span>
        </button>
      {/each}
    {/if}
  </div>
{/if}

<style>
  .dialog { width: min(34rem, calc(100vw - var(--space-8))); }
  .side { width: 100%; margin-bottom: var(--space-2); text-align: left; cursor: pointer; padding: var(--space-3); border: 1px solid var(--border-canvas); border-left: 3px solid transparent; border-radius: var(--radius-sm); background: var(--surface-paper); display: flex; flex-direction: column; gap: var(--space-1); transition: background 0.2s ease, border-color 0.2s ease; }
  .side:hover { border-left-color: var(--accent); background: var(--surface-paper-hover); }
  .who { font-family: var(--font-ui); font-size: var(--text-ui-xs); font-weight: 600; color: var(--ink-paper-muted); }
  .text { font-family: var(--font-reading); font-size: var(--text-note); line-height: 1.6; color: var(--ink-paper-primary); }
</style>
