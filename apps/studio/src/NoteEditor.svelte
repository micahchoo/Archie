<script lang="ts">
 /**
  * @surface {inline inspector form}
  * @composes {WADM note form}
  * @variants {region scope, whole-object scope; AV time fieldset visible/hidden; stacked notes co-location stepper}
  * @constraint {NOT a modal — expands in place under the selected note; closes on Done}
  */
 // The WADM note-edit form (ADR-0006). App expands it in place under the selected note in the
 // inspector's notes list; this owns the FORM only.
 // Comment + tags + reading + emphasis + (for AV) a mm:ss time fieldset. Edits autosave live via the
 // injected `applyForm`/`applyTime`; "Done" commits any uncommitted comment then closes (`closeNote`).
 //
 // The textarea element is exposed via `bind:commentEl` so App's ⌘K cite-splice (citeIntoComment) and
 // its commit-on-close can read the live value / caret. The reader helpers (commentOf/tagsOf/timeOf)
 // and the mutating actions arrive as props — this component is presentation, the logic stays in App.
 import { tick } from "svelte";
 import { formatClock } from "@render/core";
 import type {
  AnnotationRecord,
  Reading,
  Emphasis,
  TimeRange,
 } from "@render/core";
 import { readingBadge } from "./reading-index.js";
 import { matches } from "./shortcuts.js";
 import { parseClock } from "./typed-time.js";

 interface Props {
  /** The selected record being edited (the WADM form is keyed to it). */
  sel: AnnotationRecord;
  /** The editing logicalId (for the Delete action — non-null while this form shows). */
  editing: string;
  /** The note is on audio or video: its place is a time, which the fields change, and there is nothing to draw. */
  recording: boolean;
  /** The exhibit's readings (the Reading <select> options). */
  currentReadings: Reading[];
  /** The comment textarea element — bound out so App's cite-splice + commit-on-close reach it. */
  commentEl?: HTMLTextAreaElement | null;
  // Reader helpers (pure projections off the record) — injected so logic stays in App / core.
  commentOf: (r: AnnotationRecord) => string;
  tagsOf: (r: AnnotationRecord) => string[];
  timeOf: (r: AnnotationRecord) => TimeRange | null;
  // Mutating actions (all route through the live session in App).
  applyForm: (comment: string, tagsCsv: string) => void;
  applyTime: (time: TimeRange) => void;
  setNoteReading: (reading: string | null) => void;
  setNoteEmphasis: (emphasis: Emphasis) => void;
  /** Change this note's scope (ADR-0018): "whole" drops its region → whole-object; "region" arms a draw,
   *  or on a recording gives it a time. */
  setNoteScope: (scope: "whole" | "region") => void;
  /** Co-located note stack (overlapping hitboxes): 0-based index of the open note + total count at this
   *  spot + a cycler — so stacked notes (e.g. the cipher/hoax/abjad reading notes on one region) are reachable. */
  coLocatedIndex: number;
  coLocatedCount: number;
  cycleCoLocated: (dir: 1 | -1) => void;
  requestCite: (insert: (md: string) => void) => void;
  citeIntoComment: (md: string) => void;
  closeNote: () => void;
  ondelete: (id: string) => void;
  /** Undo the last note change. */
  undo: () => void;
 }
 let {
  sel,
  editing,
  recording,
  currentReadings,
  commentEl = $bindable(null),
  commentOf,
  tagsOf,
  timeOf,
  applyForm,
  applyTime,
  setNoteReading,
  setNoteEmphasis,
  setNoteScope,
  requestCite,
  citeIntoComment,
  closeNote,
  ondelete,
  undo,
  coLocatedIndex,
  coLocatedCount,
  cycleCoLocated,
 }: Props = $props();

 // After a bad draw the cursor is in an empty box, where the browser has no text to undo: ⌘Z is then for the note.
 let typed = false;
 function onCommentKey(e: KeyboardEvent) {
  if (typed || comment || !matches(e, "⌘Z")) return;
  e.preventDefault();
  undo();
 }

 // Scope (ADR-0018): a note is a "region" if its target carries a selector, else it's whole-object.
 const isRegion = $derived(
  typeof sel.target !== "string" &&
   !!(sel.target as { selector?: unknown }).selector,
 );

 // The reading number (Archie-f260 §3) — base is ①, then registry order — prefixes the picker options so
 // the same colour-independent number identifies a reading here, in the readings panel, and on the layer chip.
 const readingIds = $derived(currentReadings.map((r) => r.id));
 const comment = $derived(commentOf(sel));
 const tags = $derived(tagsOf(sel).join(", "));
 const reading = $derived(sel.reading ?? null);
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
  const next = { ...trange, [edge]: seconds ?? 0 };
  const fault =
   seconds === null
    ? "Type minutes and seconds, like 1:30."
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
 async function giveTime() {
  timeError = "";
  setNoteScope("region");
  await tick();
  startEl?.select();
 }
</script>

<form
 class="wadm"
 onsubmit={(e) => {
  e.preventDefault();
 }}
>
 {#if coLocatedCount > 1}
  <!-- Stacked notes: several notes share this spot (overlapping hitboxes — e.g. rival reading notes on one
         region) and can't be separated by clicking the canvas, so step between them here. -->
  <div class="stack-nav" role="group" aria-label="Stacked notes at this spot">
   <button
    type="button"
    onclick={() => cycleCoLocated(-1)}
    title="Previous note at this spot"
    aria-label="Previous note here">‹</button
   >
   <span>{coLocatedIndex + 1} of {coLocatedCount} here</span>
   <button
    type="button"
    onclick={() => cycleCoLocated(1)}
    title="Next note at this spot"
    aria-label="Next note here">›</button
   >
  </div>
 {/if}
 <div class="comment-field">
  <span class="field-head"
   ><label for="note-comment-{editing}">Comment</label><button
    type="button"
    class="cite"
    onclick={() => void requestCite(citeIntoComment)}
    title="Cite a note, object, or exhibit (⌘K) — search by text or browse by image"
    ><span aria-hidden="true">¶</span> Cite <kbd>⌘K</kbd></button
   ></span
  >
  <textarea
   bind:this={commentEl}
   id="note-comment-{editing}"
   value={comment}
   oninput={() => (typed = true)}
   onkeydown={onCommentKey}
   onchange={(e) =>
    applyForm((e.currentTarget as HTMLTextAreaElement).value, tags)}
  ></textarea>
 </div>
 <label
  >Tags (comma-separated)<input
   value={tags}
   onchange={(e) =>
    applyForm(comment, (e.currentTarget as HTMLInputElement).value)}
  /></label
 >
 {#if trange}
  <fieldset class="time">
   <legend>Time (m:ss)</legend>
   <label
    >Start<input
     bind:this={startEl}
     type="text"
     placeholder="m:ss"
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
     value={formatClock(trange.end ?? trange.start)}
     aria-describedby={timeError ? "note-time-error" : undefined}
     onchange={(e) => takeTime("end", e.currentTarget)}
    /></label
   >
   {#if timeError}<p id="note-time-error" role="alert">{timeError}</p>{/if}
  </fieldset>
 {/if}
 <!-- Scope (ADR-0018): the explicit region↔whole-object conversion, on the note it acts on. Eyebrow label
       (like the other fields) over a read-out + contextual action buttons — no overloaded create button. -->
 <div class="scope-field">
  <span class="field-head">Scope</span>
  <div class="scope-row">
   <span class="scope-now"
    >{recording
     ? isRegion
       ? "A part of the recording"
       : "The whole recording"
     : isRegion
       ? "A region of this object"
       : "The whole object (no region)"}</span
   >
   {#if isRegion}
    <button
     type="button"
     class="cite"
     onclick={() => setNoteScope("whole")}
     title={recording
      ? "Drop the time — make this note apply to the whole recording"
      : "Drop the region — make this note apply to the whole object"}
     ><span aria-hidden="true">▣</span>
     {recording ? "Use the whole recording" : "Make whole-object"}</button
    >
   {/if}
   {#if recording && !isRegion}
    <button
     type="button"
     class="cite"
     onclick={giveTime}
     title="Give this note a time — it starts where the recording is now"
     ><span aria-hidden="true">◷</span> Give it a time</button
    >
   {:else if !recording}
    <button
     type="button"
     class="cite"
     onclick={() => setNoteScope("region")}
     title={isRegion
      ? "Re-draw this note's region — draw a new box or outline on the object"
      : "Give this note a region — draw a box or outline on the object"}
     ><span aria-hidden="true">▭</span>
     {isRegion ? "Redraw bounds" : "Draw a region"}</button
    >
   {/if}
  </div>
 </div>
 <label
  >Reading
  <select
   value={reading ?? ""}
   onchange={(e) =>
    setNoteReading((e.currentTarget as HTMLSelectElement).value || null)}
  >
   <option value="">{readingBadge("base", readingIds)} — General notes —</option
   >
   {#each currentReadings as r (r.id)}<option value={r.id}
     >{readingBadge(r.id, readingIds)} {r.name}</option
    >{/each}
  </select>
 </label>
 <label
  >Emphasis
  <select
   value={emphasis}
   onchange={(e) =>
    setNoteEmphasis((e.currentTarget as HTMLSelectElement).value as Emphasis)}
   title="How much a mark stands out — its weight, not its colour."
  >
   <option value="muted">Muted (recede)</option>
   <option value="normal">Normal</option>
   <option value="strong">Strong (stand out)</option>
  </select>
 </label>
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
  <button type="button" class="del" onclick={() => ondelete(editing)}
   >Delete note</button
  >
 </div>
</form>

<style>
 /* WADM form — editing on paper. Labels are quiet mono eyebrows; the one focal action (Done) is the signal. */
 .wadm {
  margin-top: var(--space-5);
  border-top: 1px solid var(--border-paper);
  padding-top: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
 }
 /* Scope control — eyebrow label (matching the other fields) over a read-out + contextual actions (ADR-0018).
     The `.field-head` here is NOT inside a <label>, so it needs the eyebrow type explicitly. */
 .comment-field,
 .scope-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
 }
 .scope-field .field-head {
  font-family: var(--font-ui);
  font-size: 0.7rem;
  font-weight: 400;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--ink-paper-muted);
 }
 .scope-row {
  display: flex;
  align-items: baseline;
  gap: var(--space-3);
  flex-wrap: wrap;
 }
 .scope-row .scope-now {
  font-family: var(--font-body);
  font-size: 0.9rem;
  letter-spacing: 0;
  text-transform: none;
  color: var(--ink-paper-secondary);
 }
 /* Stacked-note stepper — reach notes whose hitboxes overlap (can't be separated by clicking the canvas). */
 .stack-nav {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: calc(-1 * var(--space-1));
  font-family: var(--font-ui), sans-serif;
  font-size: var(--text-ui-xs);
  letter-spacing: 0.04em;
  color: var(--ink-paper-secondary);
 }
 .stack-nav button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.4rem;
  height: 1.4rem;
  background: none;
  border: 1px solid var(--border-paper-emphasis);
  border-radius: var(--radius-sm);
  cursor: pointer;
  color: var(--accent-2);
  font-size: 1rem;
  line-height: 1;
 }
 .stack-nav button:hover {
  border-color: var(--accent);
  color: var(--accent);
 }
 .wadm label {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-family: var(--font-ui);
  font-size: 0.7rem;
  font-weight: 400;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--ink-paper-muted);
 }
 /* Comment field header: label + the ⌘K "Cite" link affordance (amber link tone). */
 .wadm .field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
 }
 .wadm .cite {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  cursor: pointer;
  background: none;
  border: none;
  padding: 0;
  font-family: var(--font-ui);
  font-size: var(--text-ui-xs);
  font-weight: 500;
  letter-spacing: 0.03em;
  text-transform: none;
  color: var(--accent-2);
 }
 .wadm .cite:hover {
  color: var(--accent-2-hover);
 }
 .wadm .cite kbd {
  font-family: var(--font-mono);
  font-size: 0.62rem;
  color: var(--ink-paper-muted);
  background: var(--surface-paper-hover);
  border: 1px solid var(--border-paper);
  border-radius: var(--radius-sm);
  padding: 0 var(--space-1);
 }
 .wadm textarea,
 .wadm select,
 .wadm input:not([type]) {
  font-family: var(--font-body);
  font-size: 1rem;
  padding: var(--space-2) var(--space-3);
  background: var(--surface-paper-card);
  color: var(--ink-paper-primary);
  border: 1px solid var(--border-paper-emphasis);
  border-radius: var(--radius-sm);
 }
 /* The comment is the primary authoring field: it grows with its text, or by its handle, up to 40vh. */
 .wadm textarea {
  field-sizing: content;
  line-height: 1.5;
  resize: vertical;
  min-height: 7rem;
  max-height: 40vh;
 }
 .wadm textarea:focus,
 .wadm select:focus,
 .wadm input:focus {
  outline: none;
  border-color: var(--accent-2);
 }
 .wadm fieldset {
  border: 1px solid var(--border-paper);
  border-radius: var(--radius-sm);
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  padding: var(--space-2) var(--space-3);
 }
 /* AV time fieldset — start/end mm:ss inputs (the time note's geometry) */
 .wadm .time input {
  width: 6rem;
  font-family: var(--font-mono);
  font-size: 0.9rem;
  padding: var(--space-1) var(--space-2);
  background: var(--surface-paper-card);
  color: var(--ink-paper-primary);
  border: 1px solid var(--border-paper-emphasis);
  border-radius: var(--radius-sm);
 }
 .wadm .time p {
  flex-basis: 100%;
  margin: 0;
  font-family: var(--font-ui);
  font-size: var(--text-ui-sm);
  color: var(--semantic-error);
 }
 .wadm .time input:focus {
  outline: none;
  border-color: var(--accent-2);
 }
 .wadm legend {
  font-family: var(--font-ui);
  font-size: 0.65rem;
  font-weight: 400;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--ink-paper-muted);
  padding: 0 var(--space-1);
 }
 /* Delete = a quiet destructive-toned soft button (not emerald — the signal is reserved for Done). */
 .del {
  align-self: flex-start;
  font-family: var(--font-ui);
  font-size: 0.8rem;
  letter-spacing: 0.04em;
  padding: var(--space-2) var(--space-3);
  background: var(--surface-paper-card);
  color: var(--semantic-error);
  border: 1px solid var(--border-paper-emphasis);
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background 160ms ease, border-color 160ms ease;
 }
 /* Hover was a lift and nothing else; Archie-1244 removed it and left this rule EMPTY, i.e. a
    destructive button with no hover feedback at all. Restored on the two channels a destructive
    control should use — a warmer fill and the error hue moving from the ink to the border. */
 .del:hover {
  background: var(--surface-paper-hover);
  border-color: var(--semantic-error);
 }
 /* Done and Delete stay at the bottom edge while the form is longer than the panel. The margin covers the
    padding of the card. */
 .wadm-actions {
  position: sticky;
  bottom: 0;
  margin-bottom: calc(-1 * var(--space-3));
  padding-block: var(--space-2) var(--space-3);
  background: var(--surface-paper-card);
  display: flex;
  align-items: center;
  gap: var(--space-3);
 }
 /* Done = the ONE focal action in this form → the emerald signal. */
 .save {
  cursor: pointer;
  font-family: var(--font-ui);
  font-size: 0.8rem;
  font-weight: 500;
  letter-spacing: 0.04em;
  padding: var(--space-2) var(--space-4);
  background: var(--accent);
  color: var(--ink-on-accent);
  border: none;
  border-radius: var(--radius-sm);
  box-shadow: var(--shadow-signal-glow);
  transition: background 160ms ease;
 }
 .save:hover {
  background: var(--accent-hover);
 }
</style>
