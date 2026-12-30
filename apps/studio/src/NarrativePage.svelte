<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface paper
 * @composes ExhibitHeader, SectionList, PassageField, SectionStage, ItemChooser, Menu
 * @variants empty (a first section to write in), sections; read-only; wide (list, text, item), middle (text, item), narrow (text, item on request)
 * @constraint one continuous text and one viewer, however many sections there are (ADR-0016)
 */
  // The exhibit's narrative, written where it is read: all sections as one text, and beside it the item that the
  // section at work shows. Which section that is follows the author's hands: the one with the cursor, or the one
  // that they scroll to. No section is opened or closed, so there is nothing to finish.
  import { tick, untrack, type Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { shownKeys, type Section } from "@render/core";
  import type { ObjectMeta } from "./store.js";
  import type { NarrativeNote } from "./narrative-note.js";
  import ExhibitHeader from "./ExhibitHeader.svelte";
  import SectionList from "./SectionList.svelte";
  import TextSigns from "./TextSigns.svelte";
  import PassageField from "./PassageField.svelte";
  import SectionStage, { type StageMedia } from "./SectionStage.svelte";
  import ItemChooser from "./ItemChooser.svelte";
  import Menu from "./Menu.svelte";
  import { namesOnly } from "./passage-text.js";
  import { sectionUse } from "./section-use.js";
  import { createSectionEdits, newSectionId, type SectionEditsDeps } from "./section-edits.js";
  import { liftRow, moveRow, moveAnnouncement } from "./overview-move-mode.js";
  import { covering, modality } from "./modality.svelte";
  import { serializePlace } from "./place.js";
  import { matches } from "./shortcuts.js";

  let { slug, title, sections, objects, noteCount, sectionId, onsection, store, media, thumbFor, canWrite, conflictedIds, onreview, hasNotes, onpicknote, onrequestcite, onback, safety, actions, banner, status }: {
    slug: string;
    title: string;
    sections: readonly Section[];
    objects: readonly ObjectMeta[];
    noteCount: number;
    /** The section that the address names, or null. */
    sectionId: string | null;
    onsection: (sectionId: string | null) => void;
    store: SectionEditsDeps;
    /** The item of the section at work, ready for the viewer. */
    media: StageMedia;
    thumbFor: (object: ObjectMeta) => string;
    canWrite: boolean;
    conflictedIds: ReadonlySet<string>;
    /** Show the versions of a section that was changed in two places, and let the author choose. */
    onreview: (sectionId: string) => void;
    hasNotes: boolean;
    /** Let the author choose a note of this exhibit. */
    onpicknote: (use: (note: NarrativeNote) => void) => void;
    onrequestcite: (insert: (markdown: string) => void) => void;
    onback: () => void;
    safety: Snippet;
    actions: Snippet;
    /** The example's "Keep a copy". */
    banner?: Snippet | undefined;
    /** What just happened, with its Undo. */
    status?: Snippet | undefined;
  } = $props();

  // The store is of this exhibit, and outlives the page: an Undo can be pressed after the author has left it. What
  // this page writes goes by the store too, and not by its props, which are of the next exhibit first.
  const own = untrack(() => store);
  const edits = createSectionEdits(own);

  const narrow = new MediaQuery("(max-width: 760px)", false);
  const listFolds = new MediaQuery("(max-width: 1180px)", false);
  const calm = new MediaQuery("(prefers-reduced-motion: reduce)", false);

  // An exhibit without a narrative shows a first section to write in. It is stored with the first thing written, and
  // not before: a first section changes what visitors see first (ADR-0016).
  const none = $derived(sections.length === 0);
  const isFirstVisit = untrack(() => sections.length === 0); // what a narrative is stays in view while the author writes, and does not move the text
  const firstId = $derived(none ? newSectionId() : "");
  const shown = $derived<readonly Section[]>(!none ? sections : canWrite && objects[0] ? [{ id: firstId, title: "", objectId: objects[0].id }] : []);
  // It is stored when the author leaves it. Before that there is the place for the next section already.
  let begunId = $state("");
  const begun = $derived(none && begunId === firstId);
  function noteBegun(article: Element | null) {
    if (!none) return;
    const was = begun;
    begunId = [...(article?.querySelectorAll<HTMLTextAreaElement>("[data-field]") ?? [])].some((field) => field.value.trim()) ? firstId : "";
    if (begun && !was) void tick().then(() => column?.querySelector(".end")?.scrollIntoView({ block: "nearest" })); // a long paste ends below the screen
  }
  function write(id: string, fields: Partial<Section>) {
    if (own.sections().some((s) => s.id === id)) edits.update(id, fields);
    else if (id === firstId && Object.values(fields).some(Boolean)) edits.add(0, { title: "", ...fields, id });
  }

  // --- The section at work ---
  // `at` moves at once. The address, and with it the item on the stage, follows when a scroll rests: an image that
  // the author only passes is not loaded.
  let at = $state<string | null>(untrack(() => sectionId));
  const current = $derived(shown.find((s) => s.id === at) ?? shown[0]);
  const staged = $derived(shown.find((s) => s.id === sectionId) ?? shown[0]);
  let rest: ReturnType<typeof setTimeout> | undefined;
  let told: string | null = null; // the section that this page itself put in the address
  function workOn(id: string | null, wait = 0) {
    at = id;
    clearTimeout(rest);
    const tell = () => { if (id !== firstId && id !== sectionId) { told = id; onsection(id); } };
    if (wait) rest = setTimeout(tell, wait); else tell();
  }
  $effect(() => () => {
    clearTimeout(rest);
    if (narrow.current) scrollTo(0, 0); // there the window scrolls, and the next page must not start where this one was
  });

  let column = $state<HTMLElement>();
  const articleOf = (id: string) => column?.querySelector<HTMLElement>(`[data-section-id="${CSS.escape(id)}"]`);
  const sectionOf = (el: Element | null) => el?.closest<HTMLElement>("[data-section-id]")?.dataset.sectionId;
  let byHand = false; // the scroll that is going on was made by the author, and not by the page or by typing
  async function goTo(id: string, focus: "section" | "title" | null = "section") {
    byHand = false;
    workOn(id);
    await tick();
    const article = articleOf(id);
    if (!article) return;
    const field = focus === "title" ? article.querySelector<HTMLTextAreaElement>("textarea") : null;
    if (focus) (field ?? article).focus({ preventScroll: true });
    field?.select();
    article.scrollIntoView({ block: field ? "center" : "start", behavior: calm.current ? "auto" : "smooth" });
  }
  // An address from outside: a link, Back, a section that Undo brought back.
  $effect(() => {
    const id = sectionId;
    untrack(() => {
      if (id !== null && id !== told) void goTo(id);
      told = null;
    });
  });
  // "Start the narrative" was the press that asked to write.
  $effect(() => { if (column) untrack(() => { if (none && canWrite && matchMedia("(pointer: fine)").matches) column!.querySelector("textarea")?.focus(); }); });

  // A turned phone or another width moves the text, or gives the scroll to the window. Nobody scrolled then, so the section
  // at work stays, and comes back to the screen. On a phone the height alone is the browser's bar, which goes while the
  // author scrolls.
  const sizeNow = () => (narrow.current ? `${innerWidth}` : `${column?.clientWidth} ${column?.clientHeight}`);
  let size = "";
  function resized(): boolean {
    const now = sizeNow();
    if (!column || now === size) return false;
    size = now;
    byHand = false;
    const field = document.activeElement?.closest<HTMLElement>("[data-field]");
    (field && column.contains(field) ? field : at === null ? null : articleOf(at))?.scrollIntoView({ block: "nearest" });
    return true;
  }
  $effect(() => {
    if (!column) return;
    size = untrack(sizeNow);
    const observer = new ResizeObserver(() => void resized());
    observer.observe(column);
    return () => observer.disconnect();
  });

  /** The reading line goes from the top of the text to its foot as the text scrolls from its start to its end, so
   *  that a short first or last section gets its turn too. */
  function onScroll() {
    if (resized() || !byHand || !column) return;
    const scroller = narrow.current ? document.scrollingElement! : column;
    const box = narrow.current ? { top: 0, height: innerHeight } : { top: column.getBoundingClientRect().top, height: column.clientHeight };
    const room = scroller.scrollHeight - scroller.clientHeight;
    if (room <= 0) return;
    const line = box.top + 1 + (scroller.scrollTop / room) * (box.height - 2);
    const articles = [...column.querySelectorAll<HTMLElement>("[data-section-id]")];
    const id = (articles.filter((a) => a.getBoundingClientRect().top <= line).at(-1) ?? articles[0])?.dataset.sectionId;
    if (id && id !== at) workOn(id, 150);
  }
  function onColumnKey(e: KeyboardEvent) {
    if (e.isComposing) return; // the arrows go through the suggestions of the input method
    const inText = (e.target as HTMLElement).matches("[data-field]");
    if (!inText && ["PageUp", "PageDown", "Home", "End", " ", "ArrowUp", "ArrowDown"].includes(e.key)) byHand = true;
    if (inText && (e.key === "ArrowUp" || e.key === "ArrowDown") && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) crossFields(e.target as HTMLElement, e.key === "ArrowUp" ? -1 : 1);
  }
  /** The text is one text: an arrow that finds no more lines in a field goes on in the next one. */
  function crossFields(field: HTMLElement, way: -1 | 1) {
    const caret = () => field instanceof HTMLTextAreaElement ? `${field.selectionStart}` : ((s) => `${s?.focusOffset}/${[...(s?.focusNode?.parentNode?.childNodes ?? [])].indexOf(s?.focusNode as ChildNode)}`)(getSelection());
    const before = caret();
    setTimeout(() => {
      // On its only line an arrow may take the caret to the end of that line. That is no line further.
      const oneLine = field instanceof HTMLTextAreaElement && field.clientHeight < 1.9 * parseFloat(getComputedStyle(field).lineHeight);
      if ((caret() !== before && !oneLine) || document.activeElement !== field) return;
      const fields = [...column!.querySelectorAll<HTMLElement>("[data-field]")];
      const next = fields[fields.indexOf(field) + way];
      if (!next) return;
      next.focus();
      if (next instanceof HTMLTextAreaElement) next.setSelectionRange(...(way < 0 ? [next.value.length, next.value.length] : [0, 0]) as [number, number]);
      else { getSelection()?.selectAllChildren(next); if (way < 0) getSelection()?.collapseToEnd(); else getSelection()?.collapseToStart(); }
    });
  }

  // --- What the author does ---
  function add(place: number, seed: Partial<Section> = {}) {
    const id = edits.add(place, seed);
    if (id) void goTo(id, "title");
  }
  function addFromNote(place: number) {
    onpicknote((note) => add(place, { objectId: note.objectId, ...(note.start ? { start: note.start } : {}), ...(note.prose ? { prose: note.prose } : {}) }));
  }
  function remove(id: string) {
    const place = sections.findIndex((s) => s.id === id);
    edits.remove(id);
    workOn((sections[place] ?? sections[place - 1])?.id ?? null); // the text that is now where the author looks
  }
  /** A passage goes to the clipboard as markdown, and a title has no links. */
  function pasteInTitle(e: ClipboardEvent) {
    const text = e.clipboardData?.getData("text/plain") ?? "", words = namesOnly(text);
    if (words === text) return;
    e.preventDefault();
    document.execCommand("insertText", false, words);
  }
  let announce = $state("");
  /** One place up or down, for a pointer that cannot drag (WCAG 2.5.7). */
  async function step(id: string, way: -1 | 1) {
    const moved = moveRow(liftRow(sections.map((s) => s.id), id)!, way);
    edits.reorder(moved.order, id);
    announce = moveAnnouncement(moved);
    await tick();
    const article = articleOf(id);
    article?.querySelector<HTMLElement>("[aria-haspopup]")?.focus({ preventScroll: true }); // a row that moves in the page loses the focus
    article?.scrollIntoView({ block: "nearest", behavior: calm.current ? "auto" : "smooth" });
  }
  const actsOn = (s: Section, i: number) => [
    ...(sections.length > 1 ? [
      { label: "Move up", run: () => void step(s.id, -1), disabled: i === 0 },
      { label: "Move down", run: () => void step(s.id, 1), disabled: i === sections.length - 1 },
    ] : []),
    { label: "Remove", run: () => remove(s.id) },
  ];

  // Which section the chooser and the stage change: the one that the stage shows.
  let choosingId = $state<string | null>(null);
  const choosing = $derived(shown.find((s) => s.id === choosingId));
  function chooseItem(objectId: string) {
    const s = choosing!;
    choosingId = null;
    if (none) edits.add(0, { ...s, objectId });
    else if (objectId !== s.objectId) edits.showWhole(s.id, objectId);
  }

  // --- Narrow: the item is one press away, over the whole screen ---
  let imageOpen = $state(false);
  const stageOver = $derived(narrow.current && imageOpen);
  let bar = $state<HTMLButtonElement>();
  let stage = $state<{ stopSetting: () => boolean }>();
  let closer = $state<HTMLButtonElement>();
  async function openImage() { imageOpen = true; await tick(); closer?.focus(); }
  async function closeImage() { imageOpen = false; await tick(); bar?.focus(); }
  const itemOf = (s: Section | undefined) => objects.find((o) => o.id === s?.objectId);
  const hiddenIds = $derived(new Set(shown.flatMap((s) => (itemOf(s)?.hidden ? s.id : []))));

  const passages: Record<string, PassageField | undefined> = $state({});
  function onKey(e: KeyboardEvent) {
    if (e.isComposing || e.defaultPrevented || modality.hasScrim || modality.hasFloater) return;
    if (matches(e, "⌘K") && current && canWrite && !stageOver) { e.preventDefault(); passages[sectionOf(document.activeElement) ?? current.id]?.cite(); } // the cursor stays where it is while the page scrolls
    if (!matches(e, "Esc")) return;
    // One step back, and never off the page: the author is in the middle of a sentence.
    if (stage?.stopSetting()) e.preventDefault();
    else if (stageOver) { e.preventDefault(); void closeImage(); }
    else if ((document.activeElement as HTMLElement | null)?.matches("[data-field]")) (document.activeElement as HTMLElement).blur();
  }
</script>

<svelte:window onkeydown={onKey} />
<svelte:document onscrollcapture={onScroll} />

{#snippet theStage()}
  {#if staged}
    <SectionStage bind:this={stage} {slug} section={staged} number={shown.indexOf(staged) + 1} item={itemOf(staged)} {media}
      canWrite={canWrite && !conflictedIds.has(staged.id)} canChange={objects.length > (itemOf(staged) ? 1 : 0)}
      onsetview={(start) => write(staged.id, { start })} onwhole={() => edits.showWhole(staged.id, staged.objectId)}
      onchangeitem={() => (choosingId = staged.id)} />
  {/if}
{/snippet}

<!-- One control. It asks only when there is a choice. -->
{#snippet addHere(place: number, label: string, look: string)}
  {#snippet face()}<Icon of={icon.plus} />{#if look === "add-last"}{" "}{label}{/if}{/snippet}
  {#if hasNotes}
    <Menu {label} from="left" class={look} acts={[{ label: "Empty section", run: () => add(place) }, { label: "From a note…", run: () => addFromNote(place) }]}>{@render face()}</Menu>
  {:else}
    <button type="button" class={look} aria-label={label} title={label} onclick={() => add(place)}>{@render face()}</button>
  {/if}
{/snippet}

<div class="page">
  <div class="behind" inert={stageOver}>
    <ExhibitHeader page="narrative" {slug} {title} itemCount={objects.length} {noteCount} sectionCount={sections.length} {onback} {safety} {actions} />
    {@render banner?.()}
  </div>
  {#if status}<div class="status" role="status">{@render status()}</div>{/if}
  <p class="sr-only" role="status">{announce}</p>

  <div class="columns" class:alone={shown.length === 0}>
    {#if shown.length > 0 && !listFolds.current}
      <nav class="list" aria-label="Sections">
        <SectionList {slug} sections={shown} currentId={current?.id} canReorder={canWrite} lockedIds={conflictedIds} {hiddenIds} ongo={(id) => void goTo(id)} onreorder={edits.reorder} />
      </nav>
    {/if}

    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <main class="text" bind:this={column} inert={stageOver} onkeydown={onColumnKey}
      onwheel={() => (byHand = true)} ontouchmove={() => (byHand = true)} onpointerdown={(e) => { if (e.target === column) byHand = true; }}
      onfocusin={(e) => { const id = sectionOf(e.target as HTMLElement); if (id) { byHand = false; workOn(id); } }}
      oninput={(e) => { const id = sectionOf(e.target as HTMLElement); if (id) { byHand = false; workOn(id); noteBegun(articleOf(id) ?? null); } }}>
      {#if sections.length > 1 && listFolds.current}
        <details class="contents">
          <summary>{sections.length} sections</summary>
          <nav aria-label="Sections">
            <SectionList {slug} {sections} currentId={current?.id} canReorder={canWrite} lockedIds={conflictedIds} {hiddenIds} ongo={(id) => void goTo(id)} onreorder={edits.reorder} />
          </nav>
        </details>
      {/if}

      {#if shown.length === 0}
        <div class="empty-page"><div>
          <h2>No narrative yet</h2>
          <p>A narrative guides visitors through the exhibit, one section at a time.</p>
          {#if canWrite}<a class="btn btn-primary" href={serializePlace({ kind: "overview", slug })}>Add media first</a>{/if}
        </div></div>
      {:else if none || isFirstVisit}
        <p class="lead">A narrative guides visitors through the exhibit, one section at a time. Each section is a passage of text with one item beside it. Visitors see your sections first, and the items after them.</p>
      {/if}

      {#each shown as s, i (s.id)}
        {@const conflicted = conflictedIds.has(s.id)}
        {@const locked = !canWrite || conflicted}
        {@const here = current?.id === s.id}
        {@const item = itemOf(s)}
        <article data-section-id={s.id} class:here tabindex="-1" aria-label={`Section ${i + 1}: ${s.title || "no title"}`}>
          {#if canWrite && i > 0}<div class="gap">{@render addHere(i, `Add a section before section ${i + 1}`, "add")}</div>{/if}
          <!-- Stays at the top of the screen while the section is written. -->
          <div class="n">
            <p><span>{i + 1}</span> <bdi>{item?.label ?? "Item removed"}</bdi></p>
            {#if !locked && !none}
              <TextSigns short />
              <button type="button" class="cite" onclick={() => passages[s.id]?.cite()} title={`Link to a note, an item or an exhibit (${shownKeys("⌘K")})`}>Cite <kbd>{shownKeys("⌘K")}</kbd></button>
              <Menu label={`Section ${i + 1}: move or remove`} class="section-menu" acts={actsOn(s, i)}><Icon of={icon.ellipsis} /></Menu>
            {/if}
          </div>
          {#if hiddenIds.has(s.id)}<p class="hidden">This item is hidden from visitors. They still read this title and text.</p>{/if}
          {#if conflicted}<p class="conflict"><span>This section was changed in two places at once. {canWrite ? "Choose which version to keep, then you can write in it again." : "It has more than one version."}</span> <button type="button" class="btn btn-ghost" data-review onclick={() => onreview(s.id)}>Review</button></p>{/if}
          <!-- As tall as its text: a hidden copy (data-text) shares its grid cell. field-sizing: content would do it
               alone, but Firefox and the desktop webview do not have it. -->
          <div class="title" data-text={s.title}>
            <textarea dir="auto" rows="1" data-field data-draft={`section ${s.id} title ${s.objectId}`} value={s.title} onpaste={pasteInTitle} placeholder="Section title" aria-label={`Title of section ${i + 1}`} disabled={locked}
              oninput={(e) => { e.currentTarget.parentElement!.dataset.text = e.currentTarget.value; }}
              onchange={(e) => write(s.id, { title: e.currentTarget.value.replace(/\s*\n\s*/g, " ") })}
              onkeydown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); articleOf(s.id)?.querySelector<HTMLElement>(".passage")?.focus(); } }}></textarea>
          </div>
          <PassageField bind:this={passages[s.id]} draft={`section ${s.id} prose ${s.objectId}`} value={s.prose ?? ""} label={`Text of section ${i + 1}`} placeholder="Write this section…" disabled={locked}
            onchange={(prose) => write(s.id, { prose })} {onrequestcite} />
        </article>
      {/each}

      {#if canWrite && objects.length > 0}
        <div class="end">
          {#if !none || begun}{@render addHere(sections.length, "Add a section", "add-last")}
          {:else if hasNotes}<button type="button" class="add-last" onclick={() => addFromNote(0)}>Start from a note…</button>{/if}
        </div>
      {/if}
    </main>

    {#if shown.length > 0 && !narrow.current}
      <div class="beside">{@render theStage()}</div>
    {/if}
  </div>

  {#if narrow.current && staged}
    {@const item = itemOf(staged)}
    {#if stageOver}
      <div class="over" use:covering={{ onClose: () => void closeImage() }} role="dialog" aria-label={`What section ${shown.indexOf(staged) + 1} shows`}>
        <button type="button" class="close" bind:this={closer} onclick={closeImage}><Icon of={icon.arrowLeft} /> Back to the text</button>
        {#if status}<div class="status" role="status">{@render status()}</div>{/if}
        <div class="over-stage">{@render theStage()}</div>
      </div>
    {:else}
      <button type="button" class="open-image" bind:this={bar} onclick={openImage}>
        {#if item}<span class="thumb" style:background-image={thumbFor(item) ? `url("${thumbFor(item)}")` : undefined} aria-hidden="true"></span>{/if}
        <span class="open-name" dir="auto">{item?.label ?? "Item removed"}</span>
        <span class="open-verb">{!item ? "Choose" : canWrite ? "Show or change" : "Show"}</span>
      </button>
    {/if}
  {/if}
</div>

{#if choosing}
  <ItemChooser {slug} title={`Item for “${choosing.title || `Section ${shown.indexOf(choosing) + 1}`}”`} {objects} currentId={choosing.objectId} use={sectionUse(sections)}
    onpick={chooseItem} onclose={() => (choosingId = null)} />
{/if}

<style>
  .page { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--surface-canvas); }
  .status { padding: var(--space-2) var(--space-6); background: var(--surface-canvas-raised); border-bottom: 1px solid var(--border-canvas); }
  .status:empty { display: none; }
  .columns { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(12rem, 15rem) minmax(26rem, 34rem) minmax(0, 1fr); }
  .columns:not(:has(> .list)) { grid-template-columns: minmax(24rem, 34rem) minmax(0, 1fr); }
  .columns.alone { grid-template-columns: minmax(0, 1fr); }
  .alone > .text { display: grid; padding: 0; }
  .list { min-height: 0; display: flex; flex-direction: column; padding: var(--space-5) var(--space-3); border-right: 1px solid var(--border-canvas); }

  .text { position: relative; min-width: 0; overflow-y: auto; background: var(--surface-paper); color: var(--ink-paper-primary); padding: var(--space-5) var(--space-6) 30vh; scroll-padding-block: 3rem 6rem; }
  .lead { margin: 0 0 var(--space-5); font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.6; color: var(--ink-paper-secondary); }
  article { position: relative; padding-bottom: var(--space-2); scroll-margin: var(--space-5); outline: none; }
  article:not(:has(> .gap)) + article { margin-top: var(--space-5); }
  /* The section whose item is on the stage. It also marks where the keyboard is when the section itself has the focus. */
  article::before { content: ""; position: absolute; left: calc(-1 * var(--space-4)); bottom: var(--space-2); top: 0; width: 3px; border-radius: var(--radius); background: transparent; transition: background 120ms ease; }
  article:has(> .gap)::before { top: 3.5rem; }
  article.here::before { background: var(--accent); }
  article:focus-visible { outline: none; }
  article:focus-visible::before { width: 6px; }
  .n { display: flex; align-items: center; gap: var(--space-2); min-height: 32px; background: var(--surface-paper); font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  .here .n { position: sticky; top: calc(-1 * var(--space-5)); z-index: 2; }
  .n p { flex: 1; min-width: 0; margin: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .n p span { margin-right: var(--space-1); font-weight: 600; color: var(--ink-paper-primary); font-variant-numeric: tabular-nums; }
  .title { display: grid; }
  .title textarea, .title::after { grid-area: 1 / 1; min-width: 0; padding: 0; font-family: var(--font-heading); word-spacing: 0.08em; font-size: 1.75rem; font-weight: 400; line-height: 1.2; overflow-wrap: anywhere; }
  .title textarea { resize: none; overflow: hidden; color: inherit; background: none; border: none; outline: none; box-shadow: none; } /* the caret and the mark of the section say where the keyboard is */
  .title textarea::placeholder { color: var(--ink-paper-secondary); opacity: 0.7; }
  .title textarea:disabled { opacity: 1; }
  .title::after { content: attr(data-text) " "; visibility: hidden; white-space: pre-wrap; }
  .title { margin-bottom: var(--space-2); }
  .hidden { margin: 0 0 var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.5; color: var(--ink-paper-secondary); }
  .conflict > span { flex: 1 1 14rem; }
  .conflict { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); margin: 0 0 var(--space-2); padding: var(--space-2) var(--space-3); font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.5; color: var(--ink-paper-secondary); background: var(--surface-paper-hover); border-radius: var(--radius-sm); }

  .cite, .n :global(.section-menu) { flex: none; min-height: 32px; padding: 0 var(--space-2); cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--accent-2); background: none; border: none; border-radius: var(--radius-sm); }
  .n :global(.section-menu) { min-width: 32px; margin-right: calc(-1 * var(--space-2)); font-size: 1.25rem; line-height: 1; color: var(--ink-paper-secondary); }
  .cite:hover, .n :global(.section-menu:hover), .n :global(.section-menu[aria-expanded="true"]) { background: var(--surface-paper-hover); color: var(--ink-paper-primary); }
  .cite, .n :global(.signs > button) { visibility: hidden; }
  .n :global(.signs b) { text-decoration: none; } /* as Cite beside it */
  .here .cite, .here .n :global(.signs > button) { visibility: visible; }
  kbd { margin-left: 2px; }

  .gap { display: flex; align-items: center; gap: var(--space-2); height: 3.5rem; margin-left: calc(-1 * var(--space-2)); }
  .gap::after { content: ""; flex: 1; height: 1px; background: var(--border-paper); }
  .gap :global(.add) { width: 32px; height: 32px; padding: 0; cursor: pointer; font-size: var(--text-lede); line-height: 1; color: var(--accent-2); background: none; border: none; border-radius: 50%; }
  .gap :global(.add:hover), .gap :global(.add[aria-expanded="true"]) { background: var(--surface-paper-hover); }
  .end { display: flex; margin-top: var(--space-5); }
  .end :global(.add-last) { min-height: 40px; padding: 0 var(--space-4); cursor: pointer; font-family: var(--font-ui); font-size: var(--text-note); color: var(--accent-2); background: none; border: 1px solid var(--border-paper-emphasis); border-radius: var(--radius-sm); }
  .end :global(.add-last:hover) { background: var(--surface-paper-hover); }

  .contents { margin-bottom: var(--space-5); padding: var(--space-2) var(--space-3); background: var(--surface-canvas); border-radius: var(--radius-md); }
  .contents summary { min-height: 28px; line-height: 28px; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-primary); }
  .contents nav { max-height: 50vh; display: flex; flex-direction: column; }
  .beside { min-width: 0; min-height: 0; border-left: 1px solid var(--border-canvas); }

  @media (max-width: 760px) {
    .page { flex: none; min-height: 100vh; }
    :global(html:has(.open-image)) { scroll-padding: 3rem 0 6rem; } /* here the page scrolls, under the two bars */
    .here .n { top: 0; }
    .n :global(.signs > button span) { display: none; }
    .status { padding-inline: var(--space-4); }
    .columns, .columns:not(:has(> .list)), .columns.alone { display: block; flex: 1 0 auto; }
    .text { overflow: visible; min-height: 60vh; padding: var(--space-2) var(--space-5) 8rem; }
    .contents { margin-bottom: var(--space-2); padding: 0; }
    .open-image { position: fixed; inset: auto 0 0 0; z-index: 20; display: flex; align-items: center; gap: var(--space-3); width: 100%; min-height: 64px; padding: var(--space-2) var(--space-4) calc(var(--space-2) + env(safe-area-inset-bottom)); cursor: pointer; text-align: left; color: var(--ink-canvas-primary); background: var(--surface-canvas-raised); border: none; border-top: 1px solid var(--border-canvas-emphasis); }
    .thumb { flex: none; width: 64px; height: 48px; border-radius: var(--radius-sm); background: var(--surface-canvas) center / cover no-repeat; }
    .open-name { flex: 1; min-width: 0; font-family: var(--font-ui); font-size: var(--text-note); line-height: 1.3; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; }
    .open-verb { flex: none; font-family: var(--font-ui); font-size: var(--text-note); color: var(--accent-2); text-decoration: underline; text-underline-offset: 0.2em; }
    .over { position: fixed; inset: 0; z-index: 30; display: flex; flex-direction: column; background: var(--surface-canvas); }
    .over-stage { flex: 1; min-height: 0; }
    .close { flex: none; min-height: 48px; padding: 0 var(--space-4); cursor: pointer; text-align: left; font-family: var(--font-ui); font-size: 1rem; color: var(--ink-canvas-primary); background: none; border: none; }
  }
  @media (pointer: coarse) {
    .contents summary { min-height: 44px; line-height: 44px; }
    .cite, .n :global(.section-menu), .end :global(.add-last) { min-height: 44px; }
    .n :global(.section-menu), .gap :global(.add) { width: 44px; height: 44px; }
    kbd { display: none; }
  }
</style>
