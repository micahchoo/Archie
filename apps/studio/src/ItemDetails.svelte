<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface drawer
 * @composes PropsDrawer, DetailsEditor
 * @variants one item, one of several (steps), read-only
 */
  // The facts of an item, over the Items page. The next item is one key away, so that a folder of scans gets its names
  // in one go: the picture, its name, Enter. The dates and the other metadata go in the same way.
  import { onMount, tick } from "svelte";
  import type { MetadataEntry, RightsFields } from "@render/core";
  import CoverChoice from "./CoverChoice.svelte";
  import DetailsEditor from "./DetailsEditor.svelte";
  import PropsDrawer from "./PropsDrawer.svelte";
  import type { KeptItem } from "./pictures-kept.js";
  import { serializePlace } from "./place.js";
  import { rightsOf } from "./rights-of.js";
  import { canTurn } from "./turn-picture.js";
  import type { ExhibitMeta, ObjectMeta } from "./store.js";

  let { item, exhibit, ids, thumb, onitem, onclose, oncover, readonly, ...rest }: {
    item: KeptItem & Pick<ObjectMeta, "mediaType"> & RightsFields & { id: string; label: string; summary?: string };
    exhibit: ExhibitMeta | null | undefined;
    /** The items as the page showed them when this opened. A name can move an item in that view, not here. */
    ids: readonly string[];
    thumb: string;
    onitem: (id: string) => void;
    onclose: () => void;
    /** Make this item the cover of the exhibit. */
    oncover: ((id: string) => void) | undefined;
    readonly: boolean;
    ontitle: (v: string) => void;
    onsummary: (v: string) => void;
    onrights: (next: RightsFields) => void;
    onmetadata: (next: MetadataEntry[]) => void;
    removeWarning: string | null;
    onremove: (() => void) | undefined;
  } = $props();

  const at = $derived(ids.indexOf(item.id));
  let body: HTMLElement;
  let tab = $state<"details" | "metadata">("details");
  const title = () => body.querySelector<HTMLInputElement>("fieldset input");
  function to(field: HTMLInputElement | undefined | null) { field?.focus({ preventScroll: true }); field?.select(); }
  // The metadata fields of one item are not those of the next: a field is known by its name.
  const values = () => [...body.querySelectorAll<HTMLInputElement>("input.value")];
  const nameOf = (value: HTMLInputElement) => document.getElementById(value.getAttribute("aria-labelledby")!)?.textContent;
  /** How to find the field where the person types in the next item. Null: they type in none that has a next one. */
  function sameField(): (() => HTMLInputElement | undefined | null) | null {
    const now = document.activeElement;
    if (now === title()) return title;
    const value = values().find((v) => v === now), name = value && nameOf(value);
    return value ? () => values().find((v) => nameOf(v) === name) : null;
  }
  onMount(() => { if (!readonly && matchMedia("(hover: hover)").matches) to(title()); }); // by touch the keyboard would cover the drawer
  async function step(by: number) {
    const id = ids[at + by];
    if (id === undefined) return;
    const field = sameField();
    onitem(id);
    await tick();
    if (!field) return;
    const there = field();
    if (there) to(there); else body.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.target !== document.activeElement || !sameField()) return;
    e.preventDefault();
    void step(e.shiftKey ? -1 : 1);
  }
</script>

<PropsDrawer open={true} title="Item details" {onclose}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div bind:this={body} {onkeydown}>
    <div class="which">
      {#if thumb}{#key thumb}<img src={thumb} alt="" onerror={(e) => ((e.currentTarget as HTMLImageElement).hidden = true)} />{/key}{/if}
      {#if ids.length > 1 && at >= 0}
        <div class="steps">
          <button type="button" onclick={() => void step(-1)} aria-disabled={at === 0} aria-label="Previous item" title="Previous item"><Icon of={icon.chevronLeft} /></button>
          <span role="status">{at + 1} of {ids.length}</span>
          <button type="button" onclick={() => void step(1)} aria-disabled={at === ids.length - 1} aria-label="Next item" title="Next item (Enter in the title or in a metadata field)"><Icon of={icon.chevronRight} /></button>
        </div>
      {/if}
    </div>
    {#if exhibit && !readonly && canTurn(item)}<p class="turn">To turn the picture, <a class="text-link" href={serializePlace({ kind: "editor", slug: exhibit.slug, objectId: item.id })} onclick={onclose}>open the item</a>.</p>{/if}
    {#key item.id}
      <DetailsEditor title={item.label} summary={item.summary ?? ""} rights={rightsOf(item)} scope="object" file={item} {readonly} {...rest} bind:tab>
        <CoverChoice {exhibit} id={item.id} {oncover} />
      </DetailsEditor>
    {/key}
  </div>
</PropsDrawer>

<style>
  .which { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--space-3); min-height: 2rem; margin-bottom: var(--space-4); }
  img { max-width: 60%; max-height: 9rem; border-radius: var(--radius-sm); }
  .turn { margin: 0 0 var(--space-4); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  .steps { margin-left: auto; display: flex; align-items: center; gap: var(--space-1); font-family: var(--font-ui); font-size: var(--text-ui-sm); font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--ink-paper-secondary); }
  button { width: 2.25rem; height: 2.25rem; padding: 0; cursor: pointer; font-size: 1.25rem; line-height: 1; color: var(--ink-paper-primary); background: none; border: 1px solid var(--border-canvas); border-radius: var(--radius-sm); }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.5; cursor: default; } /* it keeps the focus of who came to the last item with it */
</style>
