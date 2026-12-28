<script lang="ts">
/**
 * @surface {paper}
 * @composes {hosted by ReadingsModal; reads/writes Reading[]}
 * @variants {empty (no readings yet), populated}
 * @constraint {host-agnostic — fields only, chrome belongs to host; renaming never changes reading id}
 */
  // ONE place to author Readings (user: the inline-input + create-time-swatches + describe-prompt
  // trio was fragmented). Hosted by ReadingsModal, whose header carries the explanatory copy —
  // this component is just the rows. Renaming NEVER changes a reading's id — notes reference
  // readings by id; ids mint once, on add.
  import { nextReadingColour, READING_PALETTE, type Reading } from "@render/core";
  import { tick } from "svelte";
  import { BASE } from "./reading-state.svelte.js";
  import { slugify } from "./slug.js";

  let { readings, removed, onchange, onremove, onundoremove, onadd }: {
    readings: Reading[];
    /** The reading that was just removed: where it was, and the notes that became general notes. */
    removed: { reading: Reading; at: number; notes: { ids: readonly string[] } } | null;
    onchange: (next: Reading[]) => void;
    onremove: (reading: Reading) => void;
    onundoremove: () => void;
    /** A newly-added reading's id — the caller may make it the active filter. */
    onadd?: (id: string) => void;
  } = $props();

  let undoButton = $state<HTMLButtonElement | null>(null);
  /** The button that was pressed is gone after a removal, so focus goes to what took its place. */
  async function remove(r: Reading) {
    onremove(r);
    await tick();
    undoButton?.focus();
  }
  async function undoRemove() {
    const id = removed?.reading.id;
    onundoremove();
    await tick();
    document.getElementById(`reading-name-${id}`)?.focus();
  }
  const movedText = (n: number): string =>
    n === 0 ? "It had no notes." : n === 1 ? "Its note is now a general note." : `Its ${n} notes are now general notes.`;

  let newName = $state("");

  /** Drop empty description/prose rather than storing "" (byte-stable absence, either field). */
  const clean = (r: Reading): Reading => {
    const { description, prose, ...rest } = r;
    return {
      ...rest,
      ...(description?.trim() ? { description: description.trim() } : {}),
      ...(prose?.trim() ? { prose: prose.trim() } : {}),
    };
  };
  const patch = (id: string, fields: Partial<Reading>) =>
    onchange(readings.map((r) => (r.id === id ? clean({ ...r, ...fields }) : r)));

  function mintId(name: string): string {
    const base = slugify(name, `r${readings.length + 1}`);
    let id = base, n = 2;
    while (id === BASE || readings.some((r) => r.id === id)) id = `${base}-${n++}`;
    return id;
  }
  function add() {
    const nm = newName.trim();
    if (!nm) return;
    const id = mintId(nm);
    onchange([...readings, { id, name: nm, colour: nextReadingColour(readings.flatMap((r) => r.colour ?? [])) }]);
    onadd?.(id);
    newName = "";
  }
</script>

{#snippet notice()}
  <div class="removed">
    <p id="removed-reading">Removed “{removed!.reading.name}”. {movedText(removed!.notes.ids.length)}</p>
    <button type="button" class="soft-btn" aria-describedby="removed-reading" bind:this={undoButton} onclick={undoRemove}>Undo</button>
  </div>
{/snippet}

{#if removed?.at === 0}{@render notice()}{/if}
{#each readings as r, i (r.id)}
  <section class="reading" aria-label={r.name}>
    <div class="row">
      <label class="field name">Name
        <input id="reading-name-{r.id}" data-draft="reading {r.id} name" value={r.name}
          onchange={(e) => { const v = e.currentTarget.value.trim(); if (v) patch(r.id, { name: v }); else e.currentTarget.value = r.name; }} />
      </label>
      <div class="field" role="group" aria-label="Colour for {r.name}">Colour
        <span class="swatches">
          {#each READING_PALETTE as c (c)}
            <button type="button" class="swatch" class:on={r.colour === c} style="background:{c}" onclick={() => patch(r.id, { colour: c })} aria-pressed={r.colour === c} aria-label="Use this colour" title="Use this colour"></button>
          {/each}
        </span>
      </div>
    </div>
    <label class="field">Description
      <textarea rows="2" data-draft="reading {r.id} description" placeholder="One or two sentences, shown under the name"
        value={r.description ?? ""}
        onchange={(e) => patch(r.id, { description: e.currentTarget.value })}></textarea>
    </label>
    <!-- The reading's full voice — shown as WALL TEXT when a visitor enters the reading (the one-line
         description above stays the fallback). Markdown, same convention as note bodies. -->
    <label class="field">Wall text
      <textarea rows="3" data-draft="reading {r.id} prose" placeholder="The full introduction, shown when a visitor opens this reading (Markdown)"
        value={r.prose ?? ""}
        onchange={(e) => patch(r.id, { prose: e.currentTarget.value })}></textarea>
    </label>
    <button type="button" class="remove" onclick={() => void remove(r)} aria-label="Remove reading {r.name}">Remove reading</button>
  </section>
  {#if removed?.at === i + 1}{@render notice()}{/if}
{/each}
<form class="add" onsubmit={(e) => { e.preventDefault(); add(); }}>
  <label class="field name">New reading
    <input bind:value={newName} placeholder="For example: Conservation" />
  </label>
  <button type="submit" disabled={newName.trim() === ""}>Add</button>
</form>

<style>
  .reading { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-4) 0; border-bottom: 1px solid var(--border-canvas); }
  .row { display: flex; flex-wrap: wrap; gap: var(--space-3); }
  .field { display: flex; flex-direction: column; gap: var(--space-1); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  .name { flex: 1 1 12rem; }
  .swatches { display: inline-flex; align-items: center; gap: var(--space-1); min-height: 2.25rem; }
  .swatch { width: 24px; height: 24px; padding: 0; border: 2px solid var(--surface-canvas-raised); border-radius: 50%; cursor: pointer; }
  .swatch.on { box-shadow: 0 0 0 2px var(--ink-paper-primary); }
  input, textarea {
    width: 100%; box-sizing: border-box;
    font-family: var(--font-body); font-size: 0.9rem; line-height: 1.6; padding: var(--space-1) var(--space-3);
    background: var(--surface-paper-card); color: var(--ink-paper-primary);
    border: 1px solid var(--border-canvas); border-radius: var(--radius-sm);
  }
  textarea { resize: vertical; padding-block: var(--space-2); }
  input:focus, textarea:focus { outline: none; border-color: var(--accent-2); }
  .remove { align-self: flex-start; background: none; border: none; cursor: pointer; padding: var(--space-1) 0; min-height: 24px; color: var(--ink-paper-secondary); font-family: var(--font-ui); font-size: var(--text-ui-sm); text-decoration: underline; text-underline-offset: 0.18em; }
  .remove:hover { color: var(--semantic-error); }
  .removed { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3) 0; border-bottom: 1px solid var(--border-canvas); font-family: var(--font-body); font-size: 0.9rem; color: var(--ink-paper-primary); }
  .removed p { margin: 0; min-width: 0; overflow-wrap: anywhere; }
  .removed button { flex: none; padding: var(--space-1) var(--space-4); }
  .add { display: flex; align-items: flex-end; gap: var(--space-2); padding-top: var(--space-4); }
  .add button {
    font-family: var(--font-ui); font-size: 0.8125rem; font-weight: 500; letter-spacing: 0.08em;
    padding: var(--space-1) var(--space-4); min-height: 2.25rem; cursor: pointer;
    background: var(--accent); color: var(--ink-on-accent); border: none; border-radius: var(--radius-sm);
    box-shadow: var(--shadow-signal-glow); transition: box-shadow 160ms ease, background 160ms ease;
  }
  .add button:hover:not(:disabled) { background: var(--accent-hover); }
  .add button:disabled { background: var(--accent-muted); color: var(--ink-paper-muted); box-shadow: none; cursor: default; }
</style>
