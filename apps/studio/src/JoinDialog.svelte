<script lang="ts">
/**
 * @surface dialog
 * @composes DialogHead, DetailChoices, canvas-dialog (atmosphere.css), modality
 * @variants comparing; the question, with a choice for what was deleted; nothing new; only details that the person can take; it can't be added
 * @constraint while it adds, nothing closes it: the store is in between. While it waits for a copy that is being made, Cancel stops it
 */
  // What changes when a colleague's library is added to this one, before it does.
  import DetailChoices from "./DetailChoices.svelte";
  import DialogHead from "./DialogHead.svelte";
  import type { createJoin, Incoming } from "./join-library.svelte.js";
  import { joinLines } from "./join-question.js";
  import type { JoinPlan } from "./library-join.js";
  import { scrimmed, trapFocus, modality } from "./modality.svelte";

  let { join, incoming, name, titleOf, onclose }: {
    join: ReturnType<typeof createJoin>;
    incoming: Incoming;
    /** Of the file or the folder. */
    name: string;
    titleOf: (slug: string) => string | undefined;
    onclose: () => void;
  } = $props();

  const uid = $props.id();
  /** Something comes, or the person can make it come. */
  const canAdd = (plan: JoinPlan) => plan.changes || plan.differs.length > 0 || plan.deleted.some((d) => d.key) || plan.reordered.length > 0;
  const day = (at: string) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  const stop = new AbortController();
  /** What it waits for, before it goes on by itself. */
  let waits = $state<string | null>(null);
  const wait = { signal: stop.signal, tell: (why: string | null) => { waits = why; } };
  // svelte-ignore state_referenced_locally
  const plan = join.preview(incoming, wait); // the dialog is made for one library
  let doing = $state<"save" | "add" | null>(null);
  let copy = $state<string | null>(null);
  /** The details that come in place of one's own. */
  let take = $state.raw<ReadonlySet<string>>(new Set());
  /** What the person has in the other way: what somebody deleted, what comes back, and the order. */
  let kept = $state.raw<ReadonlySet<string>>(new Set());
  function keep(keys: readonly string[], on: boolean) {
    const next = new Set(kept);
    for (const key of keys) if (on) next.add(key); else next.delete(key);
    kept = next;
  }
  let refused = $state<string | null>(null);
  const close = () => { if (doing && waits === null) return; stop.abort(); onclose(); };
  async function save() {
    doing = "save";
    refused = null;
    try { copy = (await join.saveCopy()) ?? copy; }
    catch (e) { console.error("[join] the copy was not saved", e); refused = "The copy was not saved. Try again."; }
    doing = null;
  }
  async function add() {
    doing = "add";
    refused = await join.add(incoming, name, copy, new Set([...take, ...kept]), wait);
    if (stop.signal.aborted) return;
    doing = null;
    if (refused === null) onclose();
  }
</script>

{#snippet choice(keys: readonly (string | undefined)[], text: string, of: string)}
  {@const known = keys.filter((key) => key !== undefined)}
  {@const n = known.filter((key) => kept.has(key)).length}
  <label class="keep"><input type="checkbox" checked={n === known.length} indeterminate={n > 0 && n < known.length} disabled={doing !== null} aria-describedby={of} onchange={(e) => keep(known, e.currentTarget.checked)} />{text}</label>
{/snippet}

<div class="canvas-scrim" role="presentation" onclick={() => modality.dismiss()}></div>
<div class="dialog canvas-dialog" role="dialog" aria-modal="true" aria-labelledby="join-title" aria-busy={doing !== null} tabindex="-1" use:scrimmed={{ onClose: close }} onkeydown={trapFocus}>
  <DialogHead id="join-title" title={`Add “${name}” to your library`} onclose={close} />
  <!-- One status from the start: what comes into it is told, and the focus stays where it is. Only what is new. -->
  <div role="status" aria-atomic="false">
    {#await plan}
      <p>{waits ?? "Archie is comparing the two libraries…"}</p>
    {:then found}
      {#if typeof found === "string"}
        <p>{found}</p>
      {:else}
        {@const lines = joinLines(found, (slug) => titleOf(slug) ?? slug)}
        {#if found.lastWork}<p>The last change in this copy is from {day(found.lastWork)}.</p>{/if}
        <p>{found.changes ? "Your exhibits and items stay. This changes:" : found.deleted.length > 0 ? `Nothing comes from “${name}” by itself. It has something that was deleted:` : found.differs.length > 0 ? `“${name}” has nothing that your library lacks.` : lines.length > 0 ? `“${name}” brings nothing new by itself. But the two libraries are not the same:` : `Everything that can come from “${name}” is in your library already.`}</p>
        {#if lines.length > 0}
          <!-- svelte-ignore a11y_no_noninteractive_tabindex — it scrolls when it is long -->
          <ul class="lines" tabindex="0" aria-label="What changes">
            {#each lines as line, i (i)}
              <li class:mark={line.mark}>
                {#if line.list}
                  <details><summary id="{uid}-{i}">{line.text}</summary><ul>{#each line.list as one, n (n)}<li><span id="{uid}-{i}-{n}">{one}</span>{#if line.keep?.keys[n]}{@render choice([line.keep.keys[n]], line.keep.act, `${uid}-${i}-${n}`)}{/if}</li>{/each}</ul></details>
                  {#if line.keep}{@render choice(line.keep.keys, line.keep.all, `${uid}-${i}`)}{/if}
                {:else}<span id="{uid}-{i}">{line.text}</span>{#if line.keep}{@render choice(line.keep.keys, line.keep.act, `${uid}-${i}`)}{/if}{/if}
              </li>
            {/each}
          </ul>
        {/if}
        {#if canAdd(found)}
          <p id="join-undo">You can undo this until you change something, or close or reload the page.{#if copy === null}{" "}To be able to go back later too, save a copy of your library first.{/if}</p>
          {#if copy !== null}<p>Your library is saved in “{copy}”.</p>{/if}
        {/if}
      {/if}
    {/await}
  </div>
  {#await plan then found}
    {#if typeof found !== "string" && found.differs.length > 0}<DetailChoices differs={found.differs} {name} {take} disabled={doing !== null} ontake={(next) => (take = next)} />{/if}
  {/await}
  {#await plan}
    <div class="actions"><button type="button" class="btn btn-ghost" onclick={close}>Cancel</button></div>
  {:then found}
    <div class="actions">
      {#if refused}<p class="refusal" role="alert">{refused}</p>{/if}
      <p class="waits" role="status">{doing === null ? "" : waits}</p>
      {#if typeof found !== "string" && canAdd(found)}
        <button type="button" class="btn btn-ghost" disabled={doing !== null && waits === null} onclick={close}>Cancel</button>
        <button type="button" class="btn btn-ghost" disabled={doing !== null} onclick={save}>{doing === "save" ? "Saving…" : copy === null ? "Save a copy first…" : "Save again…"}</button>
        <button type="button" class="btn btn-primary" disabled={doing !== null || (!found.changes && take.size + kept.size === 0)} aria-describedby="join-undo" data-one-press onclick={add}>{doing === "add" ? (waits === null ? "Adding…" : "Waiting…") : "Add to my library"}</button>
      {:else}<button type="button" class="btn btn-primary" onclick={close}>Close</button>{/if}
    </div>
  {/await}
</div>

<style>
  .dialog { display: flex; flex-direction: column; width: min(40rem, calc(100vw - var(--space-8))); max-height: calc(100dvh - var(--space-8)); overflow-y: auto; font-family: var(--font-ui); overflow-wrap: anywhere; }
  [role=status] { min-width: 0; }
  p { margin: 0 0 var(--space-3); }
  /* The shadow at an edge says that there is more behind it: the two covers move with the text, and the shadows do not. */
  .lines { flex: none; max-height: 40dvh; overflow-y: auto; background:
    linear-gradient(var(--surface-canvas-raised) 40%, transparent) top / 100% 2.5rem no-repeat local,
    linear-gradient(transparent, var(--surface-canvas-raised) 60%) bottom / 100% 2.5rem no-repeat local,
    linear-gradient(color-mix(in srgb, var(--ink-canvas-primary) 28%, transparent), transparent) top / 100% 0.75rem no-repeat scroll,
    linear-gradient(transparent, color-mix(in srgb, var(--ink-canvas-primary) 28%, transparent)) bottom / 100% 0.75rem no-repeat scroll; margin: 0 0 var(--space-3); padding: 0; list-style: none; }
  .lines > li { padding: var(--space-2) 0; border-top: 1px solid var(--border-canvas); }
  .mark { font-weight: 600; }
  .waits { flex: 1 1 100%; margin: 0; }
  .waits:empty { position: absolute; }
  .keep { display: flex; align-items: baseline; gap: var(--space-2); width: fit-content; padding: var(--space-1) 0; font-weight: 400; cursor: pointer; }
  .keep input { flex: none; margin: 0; }
  summary { cursor: pointer; }
  details ul { margin: var(--space-2) 0 0; padding-left: var(--space-5); font-weight: 400; }
</style>
