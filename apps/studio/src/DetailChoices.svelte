<script lang="ts">
/**
 * @surface dialog
 * @composes a part of JoinDialog
 * @variants one detail; some, in view; many, closed at first; of one kind, or of more; while the join runs (disabled)
 * @constraint one's own is chosen at first (ADR-0032, rule 8), and nothing is stored here
 */
  // The details that are not the same in two libraries, with both values beside each other. The person keeps their own or
  // takes the other: one, all of one kind, or all.
  import { SvelteSet } from "svelte/reactivity";
  import { choicesOf } from "./join-question.js";
  import type { Difference } from "./library-join.js";

  let { differs, name, take, disabled, ontake }: {
    differs: readonly Difference[];
    /** Of the file or the folder that the other values are in. */
    name: string;
    /** The keys of those that come from there. */
    take: ReadonlySet<string>;
    disabled: boolean;
    ontake: (take: ReadonlySet<string>) => void;
  } = $props();

  const uid = $props.id();
  const IN_VIEW = 25;
  const choices = $derived(choicesOf(differs));
  const kinds = $derived([...new Set(choices.map((c) => c.field))].map((field) => ({ field, keys: choices.filter((c) => c.field === field).map((c) => c.key) })));
  const whole = new SvelteSet<string>();
  const taken = (keys: readonly string[]) => keys.filter((key) => take.has(key)).length;
  function set(keys: readonly string[], on: boolean) {
    const next = new Set(take);
    for (const key of keys) if (on) next.add(key); else next.delete(key);
    ontake(next);
  }
</script>

{#snippet several(keys: readonly string[], text: string)}
  {@const n = taken(keys)}
  <label class="several"><input type="checkbox" checked={n === keys.length} indeterminate={n > 0 && n < keys.length} onchange={(e) => set(keys, e.currentTarget.checked)} />{text}</label>
{/snippet}
{#snippet value(key: string, who: string, text: string, theirs: boolean)}
  <label class="value"><input type="radio" name="{uid}-{key}" checked={take.has(key) === theirs} onchange={() => set([key], theirs)} />
    <span><span class="who">{who}</span> <span class="text">{text}</span></span></label>
{/snippet}

<fieldset {disabled}>
  <legend class="field-head">Details that are not the same</legend>
  {#if choices.length > 1}
    {@render several(choices.map((c) => c.key), `Take all ${choices.length} from “${name}”`)}
    <p role="status">{take.size === 0 ? "All of yours stay." : take.size === choices.length ? "None of yours stay." : `You take ${take.size}. Yours stay for the other ${choices.length - take.size}.`}</p>
  {/if}
  <details open={choices.length <= IN_VIEW}>
    <summary>{choices.length === 1 ? "The two values" : "The two values of each, to choose one by one"}</summary>
    {#if kinds.length > 1 && kinds.length < choices.length}
      <div class="kinds" role="group" aria-label="Take all of one kind">
        {#each kinds as k (k.field)}{@render several(k.keys, `Take each ${k.field} (${k.keys.length})`)}{/each}
      </div>
    {/if}
    <ul>
      {#each choices as c, i (c.key)}
        {@const shown = whole.has(c.key) ? c : c.short ?? c}
        <li role="group" aria-labelledby="{uid}-{i}">
          <p class="of" id="{uid}-{i}">{c.of}</p>
          <div class="two">{@render value(c.key, "Yours", shown.mine, false)}{@render value(c.key, "Theirs", shown.theirs, true)}</div>
          {#if c.short && !whole.has(c.key)}<button type="button" class="btn btn-ghost" onclick={() => whole.add(c.key)}>Show the whole texts</button>{/if}
        </li>
      {/each}
    </ul>
  </details>
</fieldset>

<style>
  fieldset { min-width: 0; margin: 0 0 var(--space-3); padding: 0; border: 0; }
  legend { padding: 0; }
  p { margin: 0; }
  [role=status] { margin-bottom: var(--space-2); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
  summary { cursor: pointer; padding: var(--space-1) 0; }
  .several { display: flex; align-items: baseline; gap: var(--space-2); padding: var(--space-1) 0; }
  .kinds { display: flex; flex-wrap: wrap; gap: 0 var(--space-5); padding: var(--space-1) 0 var(--space-2); }
  ul { margin: 0; padding: 0; list-style: none; }
  /* With hundreds of them, only those in the window are laid out. */
  li { padding: var(--space-3) 0; border-top: 1px solid var(--border-canvas); content-visibility: auto; contain-intrinsic-size: auto 6rem; }
  .of { font-weight: 600; }
  .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(14rem, 100%), 1fr)); gap: var(--space-1) var(--space-4); }
  .value { display: flex; align-items: baseline; gap: var(--space-2); min-width: 0; padding: var(--space-1) 0; }
  .value > span { min-width: 0; }
  .who { display: block; font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }
  .text { white-space: pre-wrap; }
  input { flex: none; margin: 0; }
</style>
