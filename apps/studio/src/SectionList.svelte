<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface canvas
 * @composes overview-move-mode, overview-selection (moveBlock)
 * @variants reading, dragging, lifted with the keyboard; read-only (no grips)
 * @constraint one short row per section, so that 25 of them can be scanned
 */
  // The sections in order: where you are, where to go, and the place to change the order. The same grammar as the
  // media list: drag the ⠿ grip, or press Enter on it and use the arrows.
  import { tick } from "svelte";
  import type { Section } from "@render/core";
  import { serializePlace } from "./place.js";
  import { END, moveBlock } from "./overview-selection.js";
  import {
    type MoveState,
    liftRow, moveRow, moveRowTo, indexOfMoving,
    liftAnnouncement, moveAnnouncement, boundaryAnnouncement, dropAnnouncement, cancelAnnouncement,
  } from "./overview-move-mode.js";

  let { slug, sections, currentId, canReorder, lockedIds, hiddenIds, ongo, onreorder }: {
    slug: string;
    sections: readonly Section[];
    currentId: string | undefined;
    canReorder: boolean;
    /** Sections that two people changed at once. They do not move. */
    lockedIds: ReadonlySet<string>;
    /** Sections about an item that visitors do not get. */
    hiddenIds: ReadonlySet<string>;
    ongo: (sectionId: string) => void;
    onreorder: (ids: string[], movedId: string) => void;
  } = $props();

  const ids = $derived(sections.map((s) => s.id));
  let list = $state<HTMLOListElement>();
  let announce = $state("");
  const nameOf = (id: string) => { const i = ids.indexOf(id); return sections[i]?.title || `Section ${i + 1}`; };
  const row = (id: string) => list?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`);

  // The row of the section at work stays in view. Not scrollIntoView, which would scroll the page too.
  $effect(() => {
    const el = currentId === undefined ? undefined : row(currentId);
    if (!el || !list) return;
    const box = list.getBoundingClientRect(), r = el.getBoundingClientRect();
    if (r.top < box.top) list.scrollTop -= box.top - r.top;
    else if (r.bottom > box.bottom) list.scrollTop += r.bottom - box.bottom;
  });

  // --- By pointer. Pointer events and not the browser's own drag and drop, which does not work by touch.
  let drag = $state<{ id: string; before: string } | null>(null);
  function onGripDown(e: PointerEvent, id: string) {
    if (e.button !== 0 || lifted) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag = { id, before: id };
  }
  function onGripMove(e: PointerEvent) {
    if (!drag || !list) return;
    const box = list.getBoundingClientRect();
    if (e.clientY < box.top + 24) list.scrollTop -= 8;
    else if (e.clientY > box.bottom - 24) list.scrollTop += 8;
    const under = [...list.children].find((li) => { const r = li.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    drag.before = (under as HTMLElement | undefined)?.dataset.row ?? END;
  }
  function onGripUp() {
    if (drag) onreorder(moveBlock(ids, new Set([drag.id]), drag.before), drag.id);
    drag = null;
  }

  // --- By keyboard. While a row is lifted the list shows the working order. Only a drop writes it.
  let lifted = $state<MoveState | null>(null);
  const rows = $derived(lifted ? lifted.order.flatMap((id) => sections.find((s) => s.id === id) ?? []) : sections);
  async function keepOnGrip(id: string) {
    await tick();
    const grip = row(id)?.querySelector<HTMLElement>(".grip");
    grip?.focus();
    grip?.scrollIntoView({ block: "nearest" });
  }
  function onGripKeyDown(e: KeyboardEvent, id: string) {
    const press = e.key === " " || e.key === "Enter";
    if (!lifted) {
      if (!press) return;
      lifted = liftRow(ids, id);
      announce = liftAnnouncement(nameOf(id), lifted!);
    } else if (press) {
      announce = dropAnnouncement(nameOf(id), lifted);
      onreorder(lifted.order, id);
      lifted = null;
    } else if (e.key === "Escape") {
      cancelLift();
    } else {
      const next = e.key === "ArrowUp" ? moveRow(lifted, -1)
        : e.key === "ArrowDown" ? moveRow(lifted, 1)
        : e.key === "Home" ? moveRowTo(lifted, 0)
        : e.key === "End" ? moveRowTo(lifted, ids.length - 1)
        : null;
      if (!next) return;
      announce = indexOfMoving(next) === indexOfMoving(lifted) ? boundaryAnnouncement(next) : moveAnnouncement(next);
      lifted = next;
    }
    e.preventDefault();
    e.stopPropagation(); // Escape must not also reach the page's own Escape
    void keepOnGrip(id);
  }
  // A row that moves in the page loses the focus for a moment and gets it back. When it does not come back, the
  // author has left, and the lift is given up.
  function onGripBlur(e: FocusEvent) {
    const grip = e.currentTarget;
    setTimeout(() => { if (document.activeElement !== grip) cancelLift(); });
  }
  function cancelLift() {
    if (!lifted) return;
    announce = cancelAnnouncement(nameOf(lifted.movingId), lifted);
    lifted = null;
  }
</script>

<p class="sr-only" role="status">{announce}</p>
<ol bind:this={list}>
  {#each rows as s, i (s.id)}
    {@const name = s.title || `Section ${i + 1}`}
    {@const moving = lifted?.movingId === s.id}
    <li data-row={s.id} class:moving class:dragging={drag?.id === s.id}
      class:drop-before={drag && drag.before === s.id && drag.id !== s.id} class:drop-after={drag?.before === END && i === rows.length - 1}>
      {#if canReorder && sections.length > 1}
        <button type="button" class="grip" disabled={lockedIds.has(s.id)} aria-pressed={moving}
          onpointerdown={(e) => onGripDown(e, s.id)} onpointermove={onGripMove} onpointerup={onGripUp} onpointercancel={() => (drag = null)}
          onkeydown={(e) => onGripKeyDown(e, s.id)} onblur={onGripBlur}
          title="Drag, or press Enter to move with the keyboard"
          aria-label={moving ? `Moving ${name} — arrow keys to move, Enter to drop, Escape to cancel` : `Reorder ${name}`}><Icon of={icon.grip} /></button>
      {/if}
      <!-- A link, so that it can be copied. Followed here it stays on the page and adds no step to Back. -->
      <a href={serializePlace({ kind: "narrative", slug, sectionId: s.id })} aria-current={s.id === currentId ? "true" : undefined} title={name}
        onclick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); ongo(s.id); }}>
        <span class="n">{i + 1}</span> <span class="t" dir="auto">{name}{#if hiddenIds.has(s.id)}{" "}<small>Item hidden</small>{/if}</span></a>
    </li>
  {/each}
</ol>

<style>
  ol { list-style: none; margin: 0; padding: 0; min-height: 0; overflow-y: auto; }
  li { position: relative; display: flex; align-items: center; border-radius: var(--radius-sm); }
  li.dragging { opacity: 0.4; }
  li.moving { outline: 2px solid var(--accent); outline-offset: -2px; }
  li.drop-before { box-shadow: 0 -2px 0 var(--accent); }
  li.drop-after { box-shadow: 0 2px 0 var(--accent); }
  .grip { flex: none; width: 24px; align-self: stretch; min-height: 34px; padding: 0; cursor: grab; touch-action: none; user-select: none; font-size: 1rem; line-height: 1; background: none; border: none; color: var(--ink-canvas-secondary); }
  .grip:hover { color: var(--ink-canvas-primary); }
  .grip:active { cursor: grabbing; }
  .grip[aria-pressed="true"] { color: var(--accent); }
  a { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: var(--space-2); padding: var(--space-2); text-decoration: none; font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.3; color: var(--ink-canvas-secondary); border-left: 3px solid transparent; border-radius: var(--radius-sm); }
  a:hover { color: var(--ink-canvas-primary); background: var(--surface-canvas-raised); }
  a[aria-current] { color: var(--ink-canvas-primary); background: var(--surface-canvas-raised); border-left-color: var(--accent); }
  .n { flex: none; min-width: 1.2em; font-variant-numeric: tabular-nums; font-size: var(--text-ui-sm); }
  .t { min-width: 0; overflow-wrap: anywhere; } /* whole: the end is often what tells two apart */
  small { display: block; font-size: var(--text-ui-xs); }
  @media (pointer: coarse) { .grip { width: 44px; min-height: 44px; } a { min-height: 44px; box-sizing: border-box; align-items: center; } }
</style>
