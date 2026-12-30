<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface {chrome}
 * @composes {standalone — mounts in the header of the library, the overview and the editor}
 * @variants {read-only, example, not kept, saved, saving, not yet in the bound copy, not saved}
 * @constraint {one status that says if the work is safe and where it is; ⌘S is owned here}
 */
  // The save status (CONTEXT.md → Persistence; ticket Archie-0b7b "One save vocabulary"), in the SAME header
  // slot at every place. The status is text. When it needs an act from the person, a button beside it names that
  // act and nothing else. Why a save failed, and what to do then, is in SaveProblem.
  //
  // ⌘S is universal "flush now", owned HERE (not by each mount site): only one place is on screen, so one
  // `<svelte:window onkeydown>` per live instance is exactly one live handler app-wide.
  import { MediaQuery } from "svelte/reactivity";
  import { computeSafetyState } from "./safety-state.svelte.js";
  import { bindingLocationLabel } from "./library-home.js";
  import { matches } from "./shortcuts.js";
  import { isTauri } from "./tauri-fs.js";
  import { typing } from "./typing-draft.svelte.js";
  import { shownKeys, type Binding } from "@render/core";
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
    stores = true,
    unstored = false,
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
    /** False where the browser has no storage: then nothing is kept until the library is on a disk. */
    stores?: boolean;
    /** The failure is in Archie's own store, not in the bound copy. */
    unstored?: boolean;
    /** The one save act: flush a stale file binding, bind an unbound library to disk, or retry a
     *  failure — binding-store.svelte.ts `saveProject`. The SAME handler ⌘S invokes. */
    onflush: () => void;
  } = $props();

  const safety = $derived(
    computeSafetyState({ readOnly, sessDirty, saveHealth, bindingKind, bindingDirty, bindingBusy, bindingError, bindingStopped, hasRealWork }),
  );

  const touch = new MediaQuery("(pointer: coarse)", false); // no names of keys where there is no keyboard
  // What the person must do differs by cause: a folder that the browser locked needs a click to give access; a
  // stale `file`, or a folder that someone else may have changed, needs a write; an `unbound` library needs a place.
  const act = $derived(safety !== "action-needed" || example ? null
    : bindingStopped === "unreachable" ? "Allow access to save" : bindingKind === "unbound" ? "Save to disk" : touch.current ? "Save" : `Save (${shownKeys("⌘S")})`);

  /** The store has the work, and the bound copy does not, and will not without the person. */
  const behind = $derived(typing.words === "kept" || bindingDirty && (safety === "action-needed" || safety === "failed"));
  const settled = $derived(
    bindingKind !== "unbound" ? `${behind ? "Not yet in" : "Saved ·"} ${destination}`
    : !stores ? "Not kept · this browser has no storage" : hasRealWork ? `Only in ${destination}, not in a file` : "");
  // An unbound library waits for a place on the disk all the time. Meanwhile its edits still go into the browser.
  // Before the person has anything here, no word: "not in a file" was read as a warning.
  const saving = $derived(stores && !unstored && (safety === "saving" || (bindingKind === "unbound" && (sessDirty || saveHealth === "saving"))));
  const lost = $derived(safety === "failed" && unstored);
  const status = $derived(
    safety === "read-only" ? "Read-only"
    : lost ? "Not saved"
    : example ? "Example · edits aren't kept"
    : typing.words === "unkept" ? "Not saved yet"
    : stores && typing.words === "waiting" ? `Saving… · ${bindingLocationLabel({ kind: "unbound" }, isTauri())}`
    : saving && (hasRealWork || bindingKind !== "unbound") ? `Saving… · ${destination}` : settled);
  const tone = $derived(
    safety === "read-only" ? "read-only"
    : lost ? "failed"
    : example ? "read-only"
    : bindingKind === "unbound" && !stores ? "failed"
    : safety === "failed" && behind ? "behind" : "saved");

  // ⌘S while clean is a harmless no-op — flash "Saved" so the keystroke visibly did something, without
  // starting any write (CONTEXT.md: "a flush request while clean briefly affirms Saved").
  let affirm = $state(false);
  let affirmTimer: ReturnType<typeof setTimeout> | undefined;
  function flashSaved(): void {
    affirm = true;
    clearTimeout(affirmTimer);
    affirmTimer = setTimeout(() => { affirm = false; }, 900);
  }

  // For a screen reader. The line changes at each pause in writing, and whoever hears their own sentence must not hear that
  // too. So only this is told: the first "Saved", each problem and its end, and what comes of a save that was asked for.
  // The words leave when they have been told, or whoever reads the page would find them twice.
  let told = $state(""), asked = $state(0);
  let last = "", leaves: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    void asked;
    if (status === last || (tone === "saved" && (behind || status !== settled))) return;
    last = status;
    told = status.replace(" ·", ",");
    clearTimeout(leaves);
    leaves = setTimeout(() => { told = ""; }, 2000);
  });
  function answer() { last = ""; asked++; }

  function flush(): void {
    answer();
    if (safety === "read-only" || (example && safety !== "failed")) return;
    if (typing.words && bindingKind !== "unbound" && !bindingBusy) onflush(); // it takes the words from the field first
    else if (safety === "saved") flashSaved();
    else if (safety === "failed" || safety === "action-needed") onflush();
    // "saving": nothing to do — the act is already underway.
  }

  /** ⌘S / Ctrl+S anywhere — universal "flush now". Owns preventDefault so no mount site needs its own
   *  binding for the browser save dialog. */
  function onSaveKey(e: KeyboardEvent): void {
    if (!matches(e, "⌘S")) return;
    e.preventDefault();
    flush();
  }
</script>

<svelte:window onkeydown={onSaveKey} />

<!-- Its box has one width, so that nothing in the
     header moves when the state changes: the author is about to press there. -->
<div class="save-state">
<span class="safety-state {tone}" class:affirm role="status" aria-live="off" aria-busy={saving} title={status}>{#if tone === "failed" || tone === "behind"}<Icon of={icon.alert} />{" "}{/if}{status}</span>
<span class="told" role="status">{told}</span>
{#if act}<button type="button" class="btn btn-ghost" onclick={flush}>{act}</button>{/if}
</div>

<style>
  .save-state { display: flex; align-items: center; justify-content: flex-end; gap: var(--space-2); width: 21rem; min-width: 0; min-height: 1.9rem; }
  .safety-state {
    min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4;
    color: var(--ink-canvas-secondary); transition: color 200ms ease;
  }
  .told { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .safety-state.affirm { color: var(--semantic-success); }
  .safety-state.behind { color: var(--semantic-warning); }
  .safety-state.failed { color: var(--semantic-error); font-weight: 600; }
  .btn { flex: none; white-space: nowrap; padding: var(--space-1) var(--space-3); }
</style>
