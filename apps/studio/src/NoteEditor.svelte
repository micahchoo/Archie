<script lang="ts">
 /**
  * @surface {inline inspector form}
  * @composes {WADM note form}
  * @variants {on a place, on all of the item; with a time on a recording}
  * @constraint {NOT a modal — expands in place under the selected note; closes on Done}
  */
 // The WADM note-edit form (ADR-0006). App expands it in place under the selected note in the
 // inspector's notes list; this owns the FORM only.
 // The text comes first and has the room; the rest is one quiet row each, named in words. Edits autosave live via the
 // injected `applyForm`/`applyTime`; "Done" commits any uncommitted comment then closes (`closeNote`).
 //
 // The textarea element is exposed via `bind:commentEl` so App's ⌘K cite-splice (citeIntoComment) and
 // its commit-on-close can read the live value / caret. The reader helpers (commentOf/tagsOf/timeOf)
 // and the mutating actions arrive as props — this component is presentation, the logic stays in App.
 import { MediaQuery } from "svelte/reactivity";
 import { tick, type ComponentProps } from "svelte";
 import { formatClock, shownKeys } from "@render/core";
 import type {
  AnnotationRecord,
  Reading,
  Emphasis,
  TimeRange,
 } from "@render/core";
 import { matches } from "./shortcuts.js";
 import { undone } from "./undo-line.svelte.js";
 import { parseClock } from "./typed-time.js";
 import TextSigns from "./TextSigns.svelte";
 import NoteLinks from "./NoteLinks.svelte";

 interface Props {
  /** This tab can only read. The fields show what they hold and take nothing. */
  readonly?: boolean;
  /** The person typed all the same. */
  onrefused?: () => void;
  /** The selected record being edited (the WADM form is keyed to it). */
  sel: AnnotationRecord;
  /** The editing logicalId (for the Delete action — non-null while this form shows). */
  editing: string;
  /** What the note is on. On a recording its place is a time, which the fields change, and there is nothing to draw. */
  medium: "image" | "map" | "recording";
  /** Where on the item, in words, when there are better ones than "a place": the coordinates on a map. */
  place: string | null;
  /** The exhibit's readings (the Reading <select> options). */
  currentReadings: Reading[];
  /** The comment textarea element — bound out so App's cite-splice + commit-on-close reach it. */
  commentEl?: HTMLTextAreaElement | null;
  // Reader helpers (pure projections off the record) — injected so logic stays in App / core.
  commentOf: (r: AnnotationRecord) => string;
  tagsOf: (r: AnnotationRecord) => string[];
  timeOf: (r: AnnotationRecord) => TimeRange | null;
  /** The length of the recording in seconds. 0 when it is not known. */
  recordingLength: () => number;
  // Mutating actions (all route through the live session in App).
  applyForm: (comment: string, tagsCsv: string) => void;
  applyTime: (time: TimeRange) => void;
  setNoteReading: (reading: string | null) => void;
  setNoteEmphasis: (emphasis: Emphasis) => void;
  /** Change this note's scope (ADR-0018): "whole" drops its region → whole-object; "region" arms a draw,
   *  or on a recording gives it a time. */
  /** `byKey`: the person pressed the button without a pointer, and gets a place to move instead of a tool to draw with. */
  setNoteScope: (scope: "whole" | "region", byKey?: boolean) => void;
  /** Put the drawing tool away, so that the outline can be moved. Only while one is in the hand. */
  onreshape: (() => void) | undefined;
  /** Make a reading, and put this note in it. */
  newReading: () => void;
  /** The open exhibit, and what the links in the text can go to (NoteLinks). */
  openSlug: string;
  linkTargets: ComponentProps<typeof NoteLinks>["targets"];
  requestCite: (insert: (md: string) => void) => void;
  citeIntoComment: (md: string) => void;
  closeNote: () => void;
  ondelete: (id: string) => void;
  /** Undo the last note change. */
  undo: () => void;
 }
 let {
  readonly = false,
  onrefused,
  sel,
  editing,
  medium,
  place,
  currentReadings,
  commentEl = $bindable(null),
  commentOf,
  tagsOf,
  timeOf,
  recordingLength,
  applyForm,
  applyTime,
  setNoteReading,
  setNoteEmphasis,
  setNoteScope,
  onreshape,
  openSlug,
  linkTargets,
  requestCite,
  citeIntoComment,
  closeNote,
  ondelete,
  undo,
  newReading,
 }: Props = $props();

 // The cursor is in the text as soon as the note opens. Until the author types, the browser has nothing to undo there:
 // ⌘Z is then for the note.
 let typed = false;
 function onCommentKey(e: KeyboardEvent) {
  if (readonly) return;
  if (typed || !matches(e, "⌘Z")) return;
  e.preventDefault();
  undo();
  void tick().then(() => commentEl?.focus()); // it is a new field
 }

 // The text as it is typed, for the lines about its links. The note itself gets it when the field gives it up.
 let draft = $state<string | null>(null);
 $effect(() => { void comment; void undone.turn; draft = null; });
 async function takeText(text: string, at: number) {
  applyForm(text, tags);
  await tick();
  commentEl?.focus(); // the button that was pressed is gone
  commentEl?.setSelectionRange(at, at);
 }

 // Scope (ADR-0018): a note is a "region" if its target carries a selector, else it's whole-object.
 const isRegion = $derived(
  typeof sel.target !== "string" &&
   !!(sel.target as { selector?: unknown }).selector,
 );

 const recording = $derived(medium === "recording");
 const comment = $derived(commentOf(sel));
 const tags = $derived(tagsOf(sel).join(", "));
 const emphasis = $derived<Emphasis>(sel.emphasis ?? "normal");
 const trange = $derived(timeOf(sel));

 let startEl = $state<HTMLInputElement | null>(null);
 let endEl = $state<HTMLInputElement | null>(null);
 let timeError = $state("");
 /** Take the time typed in one field. A wrong one is refused: the note and the field keep the old time. */
 function takeTime(edge: "start" | "end", field: HTMLInputElement | null): boolean {
  if (!trange || !field) return true;
  const shown = formatClock(trange[edge] ?? trange.start);
  if (field.value === shown) return true; // also protects the part of a second that the field does not show
  const seconds = parseClock(field.value);
  const length = recordingLength();
  const next = { ...trange, [edge]: seconds ?? 0 };
  const fault =
   seconds === null
    ? "Type minutes and seconds, like 1:30."
    : length > 0 && seconds > length
      ? `The recording ends at ${formatClock(length)}.`
      : next.end === undefined || next.start < next.end
        ? ""
        : edge === "end"
          ? "The end must be after the start."
          : "To start after the end, change the end first.";
  timeError = fault && `${fault} The ${edge} is still ${shown}.`;
  if (!fault) applyTime(next);
  field.value = fault ? shown : formatClock(seconds!);
  return !fault;
 }
 // Done takes a time that is still being typed. When it is refused, the form stays, or nobody would read why.
 function done() {
  if (takeTime("start", startEl) && takeTime("end", endEl)) closeNote();
 }
 /** The note is in a sheet under the picture (App's own breakpoint). A box that a finger drew is often rough, and Done covers
  *  what is further down. With a keyboard, Tab goes from the words to the reading and the tags, so there it stays below. */
 const sheet = new MediaQuery("(max-width: 559.98px), (max-width: 767.98px) and (orientation: portrait)", false);
 const NEW = "+new"; // no reading has this id: a slug has no plus
 function takeReading(field: HTMLSelectElement) {
  if (field.value !== NEW) return setNoteReading(field.value || null);
  field.value = sel.reading ?? ""; // until there is one
  newReading();
 }
 async function giveTime() {
  timeError = "";
  setNoteScope("region");
  await tick();
  startEl?.select();
 }
</script>

<!-- Where the note is (ADR-0018): on a place, or on all of the item. -->
{#snippet whereItIs()}
 <div class="row" role="group" aria-label="Place">
  <span>Place</span>
  <span class="place">
   <span title={isRegion && !recording ? "Drag the outline to move it, or a corner to correct it" : undefined}
    >{isRegion ? (place ?? (recording ? "A part of the recording" : "A part of the " + medium)) : "The whole " + medium}</span
   >
   {#if isRegion && !readonly && onreshape}
    <button type="button" class="text-link" onclick={onreshape} title="Puts the tool away, and shows the corners">Move or resize it</button>
   {/if}
   {#if readonly}<!-- nothing to change -->
   {:else if recording && !isRegion}
    <button type="button" class="text-link" onclick={giveTime} title="It starts where the recording is now">Give it a time</button>
   {:else if !recording}
    <button type="button" class="text-link" onclick={(e) => setNoteScope("region", e.detail === 0)} title="Draw it with Box or Outline. With the keyboard, a box comes in the middle">{isRegion ? "Draw it again" : "Draw a place"}</button>
   {/if}
   {#if isRegion && !readonly}
    <button type="button" class="text-link" onclick={() => setNoteScope("whole")}>Use the whole {medium}</button>
   {/if}
  </span>
 </div>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (a field that takes nothing says why) -->
<form
 class="wadm"
 class:readonly
 onkeydown={(e) => { if (readonly && (e.key.length === 1 || e.key === "Backspace") && !e.ctrlKey && !e.metaKey && !e.altKey) onrefused?.(); }}
 onsubmit={(e) => {
  e.preventDefault();
 }}
>
 <!-- Above the words: Tab goes from them to the reading. -->
 {#if !readonly && !sheet.current}<TextSigns />{/if}
 {#key undone.turn}
 <textarea
  bind:this={commentEl}
  id="note-comment-{editing}"
  aria-label="Comment"
  placeholder="What do you want to say about this {isRegion ? (recording ? "moment" : "place") : medium}?"
  {readonly}
  data-draft="note {editing} comment"
  value={comment}
  oninput={(e) => { typed = true; draft = e.currentTarget.value; }}
  onkeydown={onCommentKey}
  onchange={(e) =>
   applyForm((e.currentTarget as HTMLTextAreaElement).value, tags)}
 ></textarea>
 {/key}
 <NoteLinks text={draft ?? comment} {openSlug} {readonly} targets={linkTargets} onremove={(text, at) => void takeText(text, at)} />
 {#if trange}
  <fieldset class="time">
   <legend class="unseen">Time (m:ss)</legend>
   <label
    >Start<input
     bind:this={startEl}
     type="text"
     placeholder="m:ss"
     {readonly}
     value={formatClock(trange.start)}
     aria-describedby={timeError ? "note-time-error" : undefined}
     onchange={(e) => takeTime("start", e.currentTarget)}
    /></label
   >
   <label
    >End<input
     bind:this={endEl}
     type="text"
     placeholder="m:ss"
     {readonly}
     value={formatClock(trange.end ?? trange.start)}
     aria-describedby={timeError ? "note-time-error" : undefined}
     onchange={(e) => takeTime("end", e.currentTarget)}
    /></label
   >
   {#if timeError}<p id="note-time-error" role="alert">{timeError}</p>{/if}
  </fieldset>
 {/if}
 {#if sheet.current}{@render whereItIs()}{/if}
 <label class="row"
  ><span>Reading</span>
  <select disabled={readonly} value={sel.reading ?? ""} onchange={(e) => takeReading(e.currentTarget)}>
   <option value="">General notes</option>
   {#each currentReadings as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
   <option value={NEW}>New reading…</option>
  </select>
 </label>
 <label class="row"
  ><span>Tags</span>{#key undone.turn}<input
   aria-label="Tags (comma-separated)"
   placeholder={readonly ? "None" : "with commas between them"}
   {readonly}
   data-draft="note {editing} tags"
   value={tags}
   onchange={(e) =>
    applyForm(comment, (e.currentTarget as HTMLInputElement).value)}
  />{/key}</label
 >
 <label class="row"
  ><span>Emphasis</span>
  <select
   disabled={readonly}
   value={emphasis}
   onchange={(e) =>
    setNoteEmphasis((e.currentTarget as HTMLSelectElement).value as Emphasis)}
   title="How much the mark stands out: its weight, not its colour."
  >
   <option value="muted">Muted (recede)</option>
   <option value="normal">Normal</option>
   <option value="strong">Strong (stand out)</option>
  </select>
 </label>
 {#if !sheet.current}{@render whereItIs()}{/if}
 {#if !readonly}
 {#if sheet.current}<div class="row"><span>Text</span><span class="place"><TextSigns short /></span></div>{/if}
 <div class="row">
  <span>Link</span>
  <!-- It puts a link in the text where the cursor is. -->
  <span class="place"><button type="button" class="text-link" onclick={() => void requestCite(citeIntoComment)}>Cite a note, item or exhibit <kbd>{shownKeys("⌘K")}</kbd></button></span>
 </div>
 <div class="wadm-actions">
  <!-- The press leaves the focus in the field. Otherwise the field gives its text on the press, a
         message can appear above, and Done moves away before the release: no click. closeNote takes the text. Not for
         Delete: the text would then arrive after its note is gone. -->
  <button
   type="button"
   class="save"
   onmousedown={(e) => e.preventDefault()}
   onclick={done}>Done</button
  >
  <button type="button" class="del" data-one-press onclick={() => ondelete(editing)}
   >Delete note</button
  >
 </div>
 {/if}
</form>

<style>
 .wadm { display: flex; flex-direction: column; gap: 2px; font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-paper-primary); }
 textarea, select, input {
  box-sizing: border-box; font: inherit; color: inherit; background: var(--surface-paper-card);
  border: 1px solid var(--border-paper-emphasis); border-radius: var(--radius-sm);
 }
 /* The text is what the author came for: it has the size of a visitor's note, and grows with its words up to 40vh. */
 textarea { width: 100%; field-sizing: content; min-height: 6.5rem; max-height: 40vh; margin-bottom: var(--space-2); padding: var(--space-2) var(--space-3); resize: vertical; font-family: var(--font-reading); font-size: var(--text-note); line-height: 1.5; }
 /* One quiet row each: what it is, then what it says now. The edge says that it can be changed. */
 .row { display: grid; grid-template-columns: 5rem minmax(0, 1fr); align-items: center; min-height: 36px; }
 .row > span:first-child { font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
 .row > :is(select, input) { width: 100%; min-height: 32px; padding: 0 var(--space-2); }
 .readonly :is(textarea, select, input) { background: none; border-color: transparent; opacity: 1; color: inherit; resize: none; appearance: none; }
 .readonly textarea { min-height: 0; }
 .place { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-3); padding: 0 var(--space-2); }
 .place .text-link { min-height: 28px; font-size: inherit; text-align: start; }
 kbd { font-family: var(--font-mono); font-size: 0.7rem; color: var(--ink-paper-secondary); }
 .time { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin: 0 0 var(--space-1); padding: 0; border: 0; }
 .time label { display: flex; align-items: center; gap: var(--space-2); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
 .time input { width: 5rem; min-height: 32px; padding: 0 var(--space-2); font-size: var(--text-ui-xs); font-variant-numeric: tabular-nums; color: var(--ink-paper-primary); }
 .time p { flex-basis: 100%; margin: 0; font-size: var(--text-ui-sm); color: var(--semantic-error); }
 .unseen { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
 /* Done and Delete stay at the bottom edge while the form is longer than the panel. */
 .wadm-actions { position: sticky; bottom: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding-block: var(--space-2); background: var(--surface-paper-hover); }
 :global(.low) .wadm-actions { position: static; } /* above-keyboard.ts */
 .save { min-height: 32px; padding: 0 var(--space-4); cursor: pointer; font: inherit; font-size: var(--text-ui-sm); font-weight: 500; background: var(--accent); color: var(--ink-on-accent); border: none; border-radius: var(--radius-sm); }
 .save:hover { background: var(--accent-hover); }
 .del { min-height: 32px; padding: 0 var(--space-2); cursor: pointer; font: inherit; font-size: var(--text-ui-sm); background: none; color: var(--semantic-error); border: 1px solid transparent; border-radius: var(--radius-sm); }
 .del:hover { border-color: var(--semantic-error); }
 @media (max-height: 560px) { textarea { min-height: 4.5rem; } }
</style>
