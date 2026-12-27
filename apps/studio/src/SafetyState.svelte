<script lang="ts">
/**
 * @surface {chrome}
 * @composes {standalone — mounts in editor header or library project bar}
 * @variants {read-only, saved, saving, failed, action-needed}
 * @constraint {mounts in header (not project bar); one end-to-end save indicator; ⌘S universal save handler owned here}
 */
  // The Safety State indicator (CONTEXT.md → Persistence; ticket Archie-0b7b "One save vocabulary").
  // ONE component, mounted in the SAME header slot at every place (editor header / library project bar)
  // — the only save UI. It is inert text in Saved/Saving; in Failed/Action-needed it IS the control that
  // performs the needed act. Copy reuses the app's existing save vocabulary (prior art: LibraryHome's old
  // "Save to disk"/"Save" ternary, App.svelte's "⚠ Save failed", shortcuts.ts' "⌘S — Save the library").
  //
  // ⌘S is universal "flush now", owned HERE (not by each mount site): whichever SafetyState is currently
  // mounted is the only one alive (the editor header and the library project bar are mutually exclusive
  // views), so one `<svelte:window onkeydown>` per live instance is exactly one live handler app-wide.
  import { computeSafetyState } from "./safety-state.svelte.js";
  import { matches } from "./shortcuts.js";
  import type { Binding } from "@render/core";
  import type { FolderStop } from "./binding-store.svelte.js";
  import type { SaveHealth } from "./save-queue.svelte.js";

  let {
    readOnly = false,
    sessDirty = false,
    saveHealth,
    bindingKind,
    bindingDirty,
    bindingBusy,
    bindingError,
    bindingStopped,
    hasRealWork,
    destination,
    example = false,
    onflush,
  }: {
    /** Writer-lock stage — true when another tab holds the writer lock so this tab's writes are refused
     *  (writer-lock.svelte.ts, UX-CRITIQUE O2). Trumps every save-health state, including Failed. */
    readOnly?: boolean;
    /** Session stage, immediate — exhibit-session.svelte.ts `dirty`. Omit outside the editor. */
    sessDirty?: boolean;
    /** Session stage, app-wide — save-queue.svelte.ts `saveStatus.health`. */
    saveHealth: SaveHealth;
    /** Mirror stage — binding-store.svelte.ts `binding.kind`. */
    bindingKind: Binding["kind"];
    /** Mirror stage — binding-store.svelte.ts `dirty`. */
    bindingDirty: boolean;
    /** Mirror stage — binding-store.svelte.ts `busy`. */
    bindingBusy: boolean;
    /** Mirror stage — binding-store.svelte.ts `error`. */
    bindingError: string | null;
    /** Mirror stage — binding-store.svelte.ts `stopped`. */
    bindingStopped: FolderStop | null;
    /** Mirror stage (unbound only) — see `hasRealWorkIn` in safety-state.svelte.ts. */
    hasRealWork: boolean;
    /** The same location phrase the library uses, including a bound folder or file's name. */
    destination: string;
    /** The current exhibit is a playground example whose edits are not retained. */
    example?: boolean;
    /** The one save act: flush a stale file binding, bind an unbound library to disk, or retry a
     *  failure — binding-store.svelte.ts `saveProject`. The SAME handler ⌘S invokes. */
    onflush: () => void;
  } = $props();

  const safety = $derived(
    computeSafetyState({ readOnly, sessDirty, saveHealth, bindingKind, bindingDirty, bindingBusy, bindingError, bindingStopped, hasRealWork }),
  );

  // Action-needed has different copy per cause (CONTEXT.md — "Save" names exactly one act, but the OBJECT
  // differs): a folder that the browser locked needs a click to give access; a stale `file`, or a folder that
  // someone else may have changed, needs updating; an `unbound` library needs its first bind.
  const actionLabel = $derived(bindingStopped === "unreachable" ? "Allow access to save" : bindingKind === "unbound" ? "Save to disk" : "Save (⌘S)");

  // ⌘S while clean is a harmless no-op — flash "Saved" so the keystroke visibly did something, without
  // starting any write (CONTEXT.md: "a flush request while clean briefly affirms Saved").
  let affirm = $state(false);
  let affirmTimer: ReturnType<typeof setTimeout> | undefined;
  function flashSaved(): void {
    affirm = true;
    clearTimeout(affirmTimer);
    affirmTimer = setTimeout(() => { affirm = false; }, 900);
  }

  function act(): void {
    if (safety === "read-only" || (example && safety !== "failed")) return;
    if (safety === "saved") flashSaved();
    else if (safety === "failed" || safety === "action-needed") onflush();
    // "saving": nothing to do — the act is already underway.
  }

  /** ⌘S / Ctrl+S anywhere — universal "flush now". Owns preventDefault so no mount site needs its own
   *  binding for the browser save dialog. */
  function onSaveKey(e: KeyboardEvent): void {
    if (!matches(e, "⌘S")) return;
    e.preventDefault();
    act();
  }
</script>

<svelte:window onkeydown={onSaveKey} />

{#if safety === "read-only"}
  <!-- The writer lock lives elsewhere (UX-CRITIQUE O2): calm, inert — never a retry CTA, never Saved/Saving
       churn. The take-over control AND the explanation stay with the read-only banner; this only tells the
       truth about saving (no hover-only tooltip — no sibling state uses one, and it has no keyboard/SR path). -->
  <span class="safety-state read-only" role="status">Read-only</span>
{:else if example && safety !== "failed"}
  <span class="safety-state read-only" role="status">Example · edits aren't kept</span>
{:else if safety === "saved"}
  <span class="safety-state saved" class:affirm role="status">Saved · {destination}</span>
{:else if safety === "saving"}
  <span class="safety-state saving" role="status">Saving… · {destination}</span>
{:else if safety === "failed"}
  <button type="button" class="text-link safety-state failed" onclick={act} title={bindingError ?? undefined}>
    <span aria-hidden="true">⚠</span> Retry save · {destination}
  </button>
{:else}
  <button type="button" class="text-link safety-state action-needed" onclick={act}>
    {actionLabel} · {destination}
  </button>
{/if}

<style>
  .safety-state {
    font-family: var(--font-ui); font-size: var(--text-ui-sm, 0.8125rem); font-weight: 600;
    letter-spacing: 0.02em; line-height: 1.4;
  }
  span.safety-state { display: inline-block; }
  .safety-state.saved { color: var(--ink-canvas-secondary); font-weight: 400; transition: color 200ms ease; }
  .safety-state.saved.affirm { color: var(--semantic-success); }
  .safety-state.saving { color: var(--ink-canvas-secondary); font-weight: 400; }
  .safety-state.read-only { color: var(--ink-canvas-secondary); font-weight: 400; }
  /* Chrome + the resting underline come from .text-link. The COLOUR is deliberately kept local and
     semantic (rust = failed, ochre = needs action) rather than the primitive's amber — the state is
     the message here. Local specificity wins, so .text-link supplies only the underline. */
  button.safety-state { letter-spacing: inherit; }
  button.safety-state.failed { color: var(--semantic-error); }
  button.safety-state.action-needed { color: var(--semantic-warning); }
</style>
