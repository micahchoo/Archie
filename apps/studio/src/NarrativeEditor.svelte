<script lang="ts">
/**
 * @surface {paper}
 * @composes {Narrative spine editor}
 * @variants {empty, populated (one section open, the rest rows), framing, conflicted (plural rev-log heads)}
 * @constraint {paper surface: warm tokens (--surface-paper, --ink-paper-*); a section shows one object, and only the author changes which}
 */
  // The narrative SPINE, authored in the EDITOR sidebar beside the object-local notes — NOT a separate
  // overview screen (placement correction 2026-05-25: a section's camera must be framed on the object's
  // canvas, and the rail already gives multi-object movement, so the spine belongs where the canvas is).
  // A Section is a self-contained reading beat (ADR-0005 / archie-narrative Q-1): { objectId, start, prose },
  // independent of Notes; note cross-refs are ⌘K links in the prose, not a structural ref. Its camera
  // (`start`) is FRAMED on the canvas (a drawn box → xywh / AV in-out → t=), the same gesture as a note's
  // geometry — so this panel asks App to enter "framing" mode (onframe) rather than taking a typed fragment.
  //
  // This is the EXHIBIT-level spine: it PERSISTS as you switch objects on the rail. One section is OPEN with its
  // fields; every other one is a single row that names its title and its item, so 25 of them can be scanned.
  // A row is ALSO the navigation control (onnavigate): it opens the section, jumps the rail to its object and
  // focuses its framed region on the canvas — the editor counterpart of the viewer's
  // focus={activeSection.start} (NarrativeReader.svelte). Walking the spine never changes which object a section
  // shows: only "Change" does, in the open section.
  //
  // The list has no scroll of its own. The sidebar is the one scroll area, so the wheel does one thing.
  import { tick, untrack } from "svelte";
  import { formatClock, parseTimeFragment } from "@render/core";
  import type { Section } from "@render/core";
  import type { ObjectMeta } from "./store.js";
  import GalleryThumb from "./GalleryThumb.svelte";
  import ItemChooser from "./ItemChooser.svelte";
  import { sectionUse } from "./section-use.js";
  import { matches } from "./shortcuts.js";
  import { END, moveBlock } from "./overview-selection.js";
  import {
    type MoveState,
    liftRow, moveRow, moveRowTo, indexOfMoving,
    liftAnnouncement, moveAnnouncement, boundaryAnnouncement, dropAnnouncement, cancelAnnouncement,
  } from "./overview-move-mode.js";

  let {
    slug,
    sections,
    objects,
    currentObjectId,
    conflictedIds = new Set<string>(),
    activeSectionId = null,
    activeIsNew = false,
    framingId = null,
    cleared = false,
    onchange,
    onframe,
    oncancelframe,
    onnavigate,
    onshow,
    onrequestcite,
  }: {
    /** The exhibit that holds the objects, for their thumbnails. */
    slug: string;
    sections: Section[];
    objects: ReadonlyArray<ObjectMeta>;
    /** The object the editor canvas is currently showing. */
    currentObjectId: string;
    /** Section ids with UNRESOLVED concurrent edits (plural rev-log heads; archie.structureRevlog ON —
     *  Archie-42f3). Their cards gate every edit affordance until resolved (merge contract C4); the
     *  resolve flow itself is Studio-UX territory (Archie-d71c/90f1), not built here. Default empty
     *  (flag off / no conflicts) ⇒ nothing changes. */
    conflictedIds?: ReadonlySet<string>;
    /** The section whose framed region is CURRENTLY shown on the canvas (App's focusSectionId). It opens. */
    activeSectionId?: string | null;
    /** The active section was just added, so its title takes the focus, ready to be typed over. */
    activeIsNew?: boolean;
    /** The section whose camera is being framed right now (null = not framing). */
    framingId?: string | null;
    /** True when the narrative was JUST cleared (last beat removed) — swaps the empty-state copy to the
     *  reverse-cue "Narrative cleared…" message (staging spec §7), distinct from the never-started copy. */
    cleared?: boolean;
    onchange: (sections: Section[]) => void;
    /** Ask App to frame this section's camera: rail-jumps to its object, then arms the canvas draw. */
    onframe: (sectionId: string) => void;
    /** Exit framing without capturing (the visible counterpart to Esc). */
    oncancelframe: () => void;
    /** Navigate to a section: jump the rail to its object and focus its framed region on the canvas
     *  (mirrors the viewer's NarrativeReader.activate — the card is how you move between the exhibit's objects). */
    onnavigate: (sectionId: string) => void;
    /** The same, and bring the canvas into view: "Go to" asks for it. */
    onshow: (sectionId: string) => void;
    /** Open App's cite palette (⌘K) with an insert closure that splices the chosen link into a prose field
     *  — the SAME palette notes use; a Section's only structural link to a Note is this prose link (ADR-0005). */
    onrequestcite: (insert: (md: string) => void) => void;
  } = $props();

  // Per-section prose <textarea> refs, so the ⌘K palette / ¶Cite button can splice a link at the caret of
  // the right card's prose (the spine→note bridge — a Section references a Note via a prose link, never a
  // structural ref; ADR-0005).
  let proseEls = $state<Record<string, HTMLTextAreaElement | null>>({});
  // The open section. It stays open when the rail moves to another object, because the author may only be
  // looking something up. An only section is always open: a list of one row hides the one thing to do.
  let lastActiveId = $state<string | null>(null);
  const openId = $derived(sections.length === 1 ? sections[0]!.id : lastActiveId);
  let cardEls = $state<Record<string, HTMLLIElement | null>>({});
  const prefersReducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Arrival (Archie-696d) — from the overview spine, from a row, or from "Add a section": the section opens,
  // comes into view and takes the focus, so a screen reader announces where it landed. "nearest" leaves a
  // section that is in view where it is.
  $effect(() => {
    const id = activeSectionId;
    const isNew = untrack(() => activeIsNew); // only an arrival moves the focus, not this flag going down
    if (!id) return;
    lastActiveId = id;
    void tick().then(() => {
      const card = cardEls[id];
      if (!card) return;
      const title = isNew ? card.querySelector<HTMLInputElement>(".title") : null;
      // A control of this section that has the focus keeps it: the author is at work there, not arriving.
      if (title || !card.contains(document.activeElement)) (title ?? card).focus({ preventScroll: true });
      title?.select();
      card.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion ? "auto" : "smooth" });
    });
  });
  function citeInto(id: string) {
    const el = proseEls[id];
    if (!el) return;
    onrequestcite((md) => {
      const full = el.value;
      const start = el.selectionStart ?? full.length;
      const end = el.selectionEnd ?? full.length;
      update(id, { prose: full.slice(0, start) + md + full.slice(end) });
      requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start + md.length, start + md.length); });
    });
  }

  const objectLabel = (id: string) => objects.find((o) => o.id === id)?.label ?? "Media item removed";
  const sectionName = (s: Section) => s.title || "Untitled section";
  // AV-bound section → its camera is a MOMENT (`t=`), not a spatial region (`xywh=`).
  const avBound = (id: string) => { const m = objects.find((o) => o.id === id)?.mediaType; return m === "sound" || m === "video"; };
  // A human label for a section's framed camera. Empty string = not yet framed.
  function cameraLabel(s: Section): string {
    if (!s.start) return "";
    if (avBound(s.objectId)) { const t = parseTimeFragment(s.start); return t ? `${formatClock(t.start)}–${formatClock(t.end ?? t.start)}` : "moment"; }
    return "area set";
  }

  // By id, not by place: while a row is lifted, its place in the list is not its place in `sections`.
  function update(id: string, patch: Partial<Section>) { onchange(sections.map((s) => (s.id === id ? { ...s, ...patch } : s))); }
  async function remove(id: string) {
    const i = sections.findIndex((s) => s.id === id);
    const next = sections[i + 1] ?? sections[i - 1];
    onchange(sections.filter((s) => s.id !== id));
    await tick();
    if (next) cardEls[next.id]?.focus(); // the button that had the focus is gone with its section
  }

  // --- Change the item (ADR-0005, amended 2026-12-27). A framed area belongs to the item it was drawn on, so the
  // new item is shown whole. The old item and its area are kept here until an area is set anew.
  let choosingId = $state<string | null>(null);
  const choosing = $derived(sections.find((s) => s.id === choosingId));
  let kept = $state<Pick<Section, "id" | "objectId" | "start"> | null>(null);
  function show(id: string, objectId: string) {
    choosingId = null;
    const { start, ...rest } = sections.find((s) => s.id === id)!;
    if (objectId !== rest.objectId) {
      const back = kept?.id === id && kept.objectId === objectId ? kept.start : undefined;
      if (start) kept = { id, objectId: rest.objectId, start };
      onchange(sections.map((s) => (s.id === id ? { ...rest, objectId, ...(back ? { start: back } : {}) } : s)));
    }
    onnavigate(id);
  }
  /** "Go back" goes away with its press, so the focus moves to the button that says which item is shown now. */
  async function goBack(id: string, objectId: string) {
    show(id, objectId);
    await tick();
    cardEls[id]?.querySelector<HTMLElement>(".change")?.focus();
  }

  // --- Reorder: the media list's grammar (ExhibitOverview), with the same reducer and announcements. Drag the
  // ⠿ grip, or press Enter on it and use the arrows. The open section also has two step buttons, for a
  // pointer that cannot drag (WCAG 2.5.7). ---
  const ids = $derived(sections.map((s) => s.id));
  const canReorder = $derived(sections.length >= 2);
  let announce = $state("");
  function commitOrder(order: readonly string[]) {
    if (order.every((id, i) => id === ids[i])) return;
    onchange(order.map((id) => sections.find((s) => s.id === id)!));
  }
  /** Step button: a move of one place that is announced, and keeps the focus on a button that still works. */
  async function step(id: string, delta: -1 | 1, button: HTMLButtonElement) {
    const moved = moveRow(liftRow(ids, id)!, delta);
    commitOrder(moved.order);
    announce = moveAnnouncement(moved);
    await tick();
    const other = (delta < 0 ? button.nextElementSibling : button.previousElementSibling) as HTMLButtonElement;
    (button.disabled ? other : button).focus();
  }

  let dragId = $state<string | null>(null);
  let dropBefore = $state<string | null>(null); // a section id, or END
  function onDragOver(e: DragEvent, i: number) {
    if (!dragId) return;
    e.preventDefault();
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    dropBefore = e.clientY < box.top + box.height / 2 ? ids[i]! : (ids[i + 1] ?? END);
  }
  function onDrop(e: DragEvent) {
    if (!dragId || !dropBefore) return;
    e.preventDefault();
    commitOrder(moveBlock(ids, new Set([dragId]), dropBefore));
    endDrag();
  }
  function endDrag() { dragId = null; dropBefore = null; }

  // While a row is lifted the list shows the working order. Only a drop writes it, so Escape has nothing to undo.
  let lifted = $state<MoveState | null>(null);
  const rows = $derived(
    lifted ? lifted.order.map((id) => sections.find((s) => s.id === id)).filter((s): s is Section => !!s) : sections,
  );
  const nameOf = (id: string) => { const s = sections.find((x) => x.id === id); return s ? sectionName(s) : ""; };
  async function keepOnGrip(id: string) {
    await tick();
    const grip = cardEls[id]?.querySelector<HTMLElement>(".grip");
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
      commitOrder(lifted.order);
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
    e.stopPropagation(); // Escape must not also reach App's own Escape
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

<section class="spine">
  {#if sections.length === 0}
    {#if objects.length === 0}
      <p class="empty">Add a media item to the exhibit first — every section is shown with one.</p>
    {:else if cleared}
      <p class="empty">Narrative cleared — visitors see the media grid again. Add a section to lead with your writing.</p>
    {:else}
      <p class="empty">A section is one passage in this exhibit's narrative, shown with one media item.</p>
    {/if}
  {:else}
  <!-- Once the narrative is started the definition has been read, so it folds (usability pass 2026-07-18). -->
  <details class="about">
    <summary>What's a section?</summary>
    <p class="lede">A section is one passage in this exhibit's narrative, shown with one media item. Visitors read the sections in this order.</p>
  </details>
  <p class="sr-only" role="status">{announce}</p>

  <ol class="cards" ondrop={onDrop}>
    {#each rows as s, i (s.id)}
      {@const open = openId === s.id}
      {@const here = s.objectId === currentObjectId}
      {@const object = objects.find((o) => o.id === s.objectId)}
      {@const keptObject = kept?.id === s.id ? objects.find((o) => o.id === kept!.objectId) : undefined}
      {@const conflicted = conflictedIds.has(s.id)}
      {@const cam = cameraLabel(s)}
      {@const goLabel = here ? `Center the canvas on this section's framed view of ${objectLabel(s.objectId)}` : `Go to ${objectLabel(s.objectId)} and show this section's framed view`}
      <!-- tabindex="-1" + bind:this: a one-shot focus TARGET for an arrival (Archie-696d) — not normally
           tabbable. aria-label carries the name, since the <li> has no other accessible name. -->
      <li class="card" class:open class:dragging={dragId === s.id} class:moving={lifted?.movingId === s.id}
        class:drop-before={dropBefore === s.id} class:drop-after={dropBefore === END && i === rows.length - 1}
        bind:this={cardEls[s.id]} tabindex="-1" aria-label={`Section ${i + 1}: ${sectionName(s)}`}
        ondragover={(e) => onDragOver(e, i)}>
        <div class="head">
          {#if canReorder}
            <button type="button" class="grip" disabled={conflicted}
              draggable={!lifted} ondragstart={(e) => { dragId = s.id; e.dataTransfer?.setData("text/plain", s.id); e.dataTransfer?.setDragImage(cardEls[s.id]!, 12, 12); }} ondragend={endDrag}
              onkeydown={(e) => onGripKeyDown(e, s.id)} onblur={onGripBlur}
              aria-pressed={lifted?.movingId === s.id}
              title="Drag, or press Enter to move with the keyboard"
              aria-label={lifted?.movingId === s.id
                ? `Moving ${sectionName(s)} — arrow keys to move, Enter to drop, Escape to cancel`
                : `Reorder ${sectionName(s)}`}>⠿</button>
          {/if}
          {#if open}
            <span class="n">{i + 1}</span>
            <input class="title" value={s.title} placeholder="Section title" aria-label="Section title" disabled={conflicted}
              onchange={(e) => update(s.id, { title: (e.currentTarget as HTMLInputElement).value })} />
            <button type="button" class="del" onclick={() => remove(s.id)} disabled={conflicted} aria-label="Remove section" title="Remove section">✕</button>
          {:else}
            <button type="button" class="row" aria-expanded="false" onclick={() => onnavigate(s.id)} title={`${sectionName(s)} · ${objectLabel(s.objectId)}`}>
              <span class="n">{i + 1}</span>
              <span class="row-title">{sectionName(s)}</span>
              <span class="row-obj">{objectLabel(s.objectId)}</span>
            </button>
          {/if}
        </div>
        {#if open}
          {#if conflicted}
            <!-- Plural-head gate (Archie-42f3): this section was edited in two places at once — every edit
                 affordance below is disabled until the versions are reconciled (the resolve flow is the
                 Studio-UX map's Archie-d71c/90f1; this is data-honesty only, not conflict UI). -->
            <p class="conflict-note" role="status">Edited in two places at once — editing is paused until the versions are reconciled.</p>
          {/if}
          <!-- What the visitor sees with this section: the item, and the part of it. -->
          <div class="shown" class:gone={!object}>
            {#if object}
              <span class="thumb" aria-hidden="true">
                {#key object.source}<GalleryThumb {slug} source={object.source} mediaType={object.mediaType} tileSource={object.tileSource} />{/key}
              </span>
            {/if}
            <div class="line">
              {#if object}
                <!-- aria-current marks the section whose frame is currently shown; the action verb lives in the
                     accessible name (aria-label), not just the title (which screen readers announce unreliably). -->
                <button type="button" class="go-to" onclick={() => onshow(s.id)}
                  aria-current={activeSectionId === s.id ? "true" : undefined}
                  title={goLabel} aria-label={goLabel}>{here ? "" : "Go to "}{object.label}</button>
              {:else}
                <span class="removed">Media item removed</span>
              {/if}
              {#if objects.length > (object ? 1 : 0)}
                <button type="button" class="act change" onclick={() => (choosingId = s.id)} disabled={conflicted}
                  aria-label={object ? `Change the item, now ${object.label}` : undefined}>{object ? "Change" : "Choose an item"}</button>
              {/if}
            </div>
            {#if object}
              <div class="line">
                {#if framingId === s.id}
                  <span class="framing-now">{avBound(s.objectId) ? "Set the moment on the recording" : "Set the area on the image"}</span>
                  <button type="button" class="act cancel" onclick={oncancelframe}>Cancel</button>
                {:else}
                  <span class="cam" class:set={!!cam}>{cam ? (avBound(s.objectId) ? `⏱ ${cam}` : `▭ ${cam}`) : "Whole item"}</span>
                  <button type="button" class="act" onclick={() => onframe(s.id)} disabled={conflicted}>{cam ? "Change view" : avBound(s.objectId) ? "Set moment" : "Set area"}</button>
                {/if}
              </div>
            {/if}
          </div>
          {#if keptObject && !s.start && !conflicted}
            <p class="kept">{avBound(keptObject.id) ? "The moment" : "The area"} is still on {keptObject.label}. <button type="button" class="text-link" aria-label={`Go back to ${keptObject.label}`} onclick={() => goBack(s.id, keptObject.id)}>Go back</button></p>
          {/if}
          <!-- The box is as tall as its text: a hidden copy of the text (data-text) shares its grid cell.
               field-sizing: content would do it alone, but Firefox and the desktop webview do not have it. -->
          <div class="prose-wrap" data-text={s.prose ?? ""}>
            <textarea class="prose" rows="4" bind:this={proseEls[s.id]} value={s.prose ?? ""} placeholder="Write this section…" aria-label="Section prose" disabled={conflicted}
              oninput={(e) => { e.currentTarget.parentElement!.dataset.text = e.currentTarget.value; }}
              onkeydown={(e) => { if (matches(e, "⌘K")) { e.preventDefault(); citeInto(s.id); } }}
              onchange={(e) => update(s.id, { prose: (e.currentTarget as HTMLTextAreaElement).value })}></textarea>
          </div>
          <div class="line">
            <button type="button" class="cite" onclick={() => citeInto(s.id)} disabled={conflicted} title="Cite a note or exhibit (⌘K)"><span aria-hidden="true">¶</span> Cite <kbd>⌘K</kbd></button>
            {#if canReorder}
              <span class="mv">
                <button type="button" onclick={(e) => step(s.id, -1, e.currentTarget)} disabled={i === 0 || conflicted} aria-label="Move up" title="Move up">▲</button>
                <button type="button" onclick={(e) => step(s.id, 1, e.currentTarget)} disabled={i === sections.length - 1 || conflicted} aria-label="Move down" title="Move down">▼</button>
              </span>
            {/if}
          </div>
        {/if}
      </li>
    {/each}
  </ol>
  {/if}
</section>

{#if choosing}
  <ItemChooser {slug} title={`Item for “${sectionName(choosing)}”`} {objects} currentId={choosing.objectId} use={sectionUse(sections)}
    onpick={(objectId) => show(choosing.id, objectId)} onclose={() => (choosingId = null)} />
{/if}

<style>
  .spine { display: flex; flex-direction: column; gap: var(--space-2); }
  .empty { margin: 0; font-family: var(--font-body); font-size: 0.9rem; line-height: 1.6; color: var(--ink-paper-secondary); }
  .about > summary { cursor: pointer; list-style: none; font-family: var(--font-ui); font-size: var(--text-ui-xs, 0.7rem); letter-spacing: 0.06em; color: var(--ink-paper-muted); transition: color 120ms ease; }
  .about > summary:hover { color: var(--accent-2); }
  .about > summary::-webkit-details-marker { display: none; }
  .about > summary::before { content: "▸ "; font-size: 0.7rem; }
  .about[open] > summary::before { content: "▾ "; }
  .about .lede { margin: var(--space-1) 0 0; font-family: var(--font-body); font-size: 0.85rem; line-height: 1.6; color: var(--ink-paper-secondary); }

  .cards { list-style: none; margin: 0; padding: 0; }
  /* A folded section is a row in a list. Only the open one is a card, with the one stripe. */
  .card { position: relative; border-left: 2px solid transparent; border-radius: var(--radius-md); }
  .card:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 1px; }
  .card.open { display: flex; flex-direction: column; gap: var(--space-2); margin: var(--space-1) 0; padding: var(--space-2); background: var(--surface-paper-card); border-left-color: var(--accent-2); }
  .card.dragging { opacity: 0.4; }
  .card.moving { outline: 2px solid var(--accent); }
  .card.drop-before { box-shadow: 0 -3px 0 var(--accent); }
  .card.drop-after { box-shadow: 0 3px 0 var(--accent); }

  .head { display: flex; align-items: center; }
  .open .n { margin-right: var(--space-2); }
  .grip { flex: none; width: 24px; height: 28px; padding: 0; cursor: grab; user-select: none; font-size: 1rem; line-height: 1; background: none; border: none; color: var(--ink-paper-muted); }
  .grip:hover { color: var(--ink-paper-primary); }
  .grip:active { cursor: grabbing; }
  .grip[aria-pressed="true"] { color: var(--accent); }
  .n { flex: none; min-width: 1.2rem; text-align: right; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-variant-numeric: tabular-nums; color: var(--ink-paper-secondary); }

  .row { flex: 1; min-width: 0; display: flex; align-items: center; gap: var(--space-2); min-height: 34px; padding: 0 var(--space-1) 0 0; cursor: pointer; text-align: left; background: none; border: none; border-radius: var(--radius-sm); color: var(--ink-paper-primary); transition: background 120ms ease; }
  .row:hover { background: var(--surface-paper-hover); }
  .row-title, .row-obj { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .row-title { flex: 0 1 auto; font-family: var(--font-body); font-size: 0.9rem; }
  .row-obj { flex: 0 1000 auto; min-width: 4rem; margin-left: auto; font-family: var(--font-ui); font-size: var(--text-ui-xs, 0.7rem); color: var(--ink-paper-muted); }

  .title { flex: 1; min-width: 0; font-family: var(--font-display); font-size: 1.1rem; font-weight: 400; line-height: 1.3; padding: var(--space-1) var(--space-2); }
  .title, .prose { box-sizing: border-box; background: var(--surface-paper); color: var(--ink-paper-primary); border: 1px solid var(--border-paper-emphasis); border-radius: var(--radius-sm); }
  .title:focus, .prose:focus { outline: none; border-color: var(--accent-2); box-shadow: 0 0 0 3px var(--accent-2-muted); }
  .prose-wrap { display: grid; }
  .prose, .prose-wrap::after { grid-area: 1 / 1; min-width: 0; font-family: var(--font-body); font-size: 0.9rem; line-height: 1.6; padding: var(--space-2); }
  .prose { resize: none; overflow: hidden; }
  /* The space keeps a last empty line, which a line break at the very end would not show. */
  .prose-wrap::after { content: attr(data-text) " "; visibility: hidden; white-space: pre-wrap; overflow-wrap: break-word; border: 1px solid transparent; }

  .line { display: flex; align-items: center; gap: var(--space-2); }
  .shown { display: grid; grid-template-columns: 4rem 1fr; align-items: center; gap: var(--space-1) var(--space-2); }
  .shown.gone { grid-template-columns: 1fr; }
  .shown .thumb { grid-row: span 2; }
  .go-to, .removed { font-family: var(--font-body); font-size: 0.9rem; line-height: 1.3; }
  .go-to { min-width: 0; min-height: 24px; padding: 0; cursor: pointer; text-align: left; background: none; border: none; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; color: var(--ink-paper-primary); transition: color 120ms ease; }
  .go-to:hover { color: var(--accent-2); }
  .removed { color: var(--ink-paper-secondary); }
  .kept { margin: 0; font-family: var(--font-body); font-size: 0.8rem; line-height: 1.5; color: var(--ink-paper-secondary); overflow-wrap: anywhere; }
  /* ¶ Cite — the SAME affordance the note Comment has; cites a note/exhibit into the prose (ADR-0005 bridge). */
  .cite { flex: none; min-height: 24px; display: inline-flex; align-items: center; gap: var(--space-1); cursor: pointer; background: none; border: none; padding: 0; font-family: var(--font-ui); font-size: var(--text-ui-xs, 0.7rem); font-weight: 500; letter-spacing: 0.12em; text-transform: uppercase; color: var(--accent-2); }
  .cite:hover { color: var(--accent-2-hover); }
  .cite kbd { font-family: var(--font-mono); font-size: 0.6rem; color: var(--ink-paper-muted); background: var(--surface-paper-hover); border: 1px solid var(--border-paper); border-radius: var(--radius-sm); padding: 0 var(--space-1); }

  .cam { font-family: var(--font-mono); font-size: 0.7rem; letter-spacing: 0.04em; color: var(--ink-paper-muted); }
  .cam.set { color: var(--ink-paper-secondary); }
  .framing-now { font-family: var(--font-ui); font-size: 0.78rem; font-weight: 500; color: var(--accent-2); }
  /* Change / Frame / Cancel — quiet secondary controls (the rationed emerald is reserved for Add). */
  .act { flex: none; margin-left: auto; cursor: pointer; min-height: 24px; font-family: var(--font-ui); font-size: 0.7rem; letter-spacing: 0.1em; text-transform: uppercase; padding: 3px var(--space-2); background: var(--surface-paper); border: 1px solid var(--border-paper-emphasis); border-radius: var(--radius-sm); color: var(--accent-2); transition: border-color 120ms ease; }
  .act.cancel { color: var(--ink-paper-secondary); }
  .act:hover { border-color: currentColor; }

  .mv { flex: none; margin-left: auto; display: flex; gap: var(--space-1); }
  .mv button, .del { flex: none; width: 24px; height: 24px; padding: 0; cursor: pointer; font-size: 0.7rem; line-height: 1; background: none; border: none; border-radius: var(--radius-sm); color: var(--ink-paper-secondary); transition: color 120ms ease, background 120ms ease; }
  .mv button:hover:not(:disabled) { color: var(--accent-2); background: var(--surface-paper-hover); }
  .del { font-size: 0.8rem; }
  .del:hover:not(:disabled) { color: var(--semantic-error); }
  .mv button:disabled, .del:disabled, .grip:disabled { opacity: 0.3; cursor: default; }

  /* Plural-head gate (Archie-42f3): a quiet warning line above the disabled fields — reads as a
     pause, not an error (the semantic-error red is reserved for destructive/failed states). */
  .conflict-note { margin: 0; padding: var(--space-1) var(--space-2); font-family: var(--font-body); font-size: 0.8rem; line-height: 1.5; color: var(--ink-paper-secondary); background: var(--surface-paper-hover); border-radius: var(--radius-sm); }
</style>
